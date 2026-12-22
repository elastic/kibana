/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { TypeOf } from '@kbn/config-schema';

import type { ExperimentalIndexingFeature } from '../../../../common/types';

import { PACKAGES_SAVED_OBJECT_TYPE } from '../../../constants';
import type { Installation, UpdatePackageRequestSchema } from '../../../types';
import { FleetError, FleetErrorWithStatusCode, PackageNotFoundError } from '../../../errors';

import { auditLoggingService } from '../../audit_logging';

import { getInstallationObject, getPackageInfo } from './get';
import { isInstallationInProgress } from './install_state_machine/steps/step_create_restart_installation';
import { setLogsdbColumnarChoice } from './update_logsdb_columnar';

export interface NamespaceCustomizationDiff {
  addedNamespaces: string[];
  removedNamespaces: string[];
}

export interface IlmPolicyChange {
  namespace: string;
  ilmPolicy: string | undefined;
}

export async function updatePackage(
  options: {
    savedObjectsClient: SavedObjectsClientContract;
    pkgName: string;
    keepPoliciesUpToDate?: boolean;
    /** Required when `logsdb_columnar` is set: the change is applied to the index templates. */
    esClient?: ElasticsearchClient;
    logger?: Logger;
    beforeColumnarMutation?: (
      installation: Installation,
      context: { persistsChoice: boolean }
    ) => Promise<void>;
  } & TypeOf<typeof UpdatePackageRequestSchema.body>
): Promise<{
  packageInfo: Awaited<ReturnType<typeof getPackageInfo>>;
  namespaceCustomizationDiff: NamespaceCustomizationDiff;
  ilmPolicyChanges: IlmPolicyChange[];
}> {
  const {
    savedObjectsClient,
    esClient,
    logger,
    pkgName,
    keepPoliciesUpToDate,
    namespace_customization_enabled_for: newNamespaceCustomization,
    namespace_customization_settings: newNamespaceCustomizationSettings,
    logsdb_columnar: newLogsdbColumnar,
  } = options;
  const installedPackage = await getInstallationObject({ savedObjectsClient, pkgName });

  if (!installedPackage) {
    throw new PackageNotFoundError(`Error while updating package: ${pkgName} is not installed`);
  }

  auditLoggingService.writeCustomSoAuditLog({
    action: 'update',
    id: installedPackage.id,
    name: installedPackage.attributes.name,
    savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
  });

  const updateAttrs: Partial<Installation> = {};
  const namespaceCustomizationDiff: NamespaceCustomizationDiff = {
    addedNamespaces: [],
    removedNamespaces: [],
  };
  const ilmPolicyChanges: IlmPolicyChange[] = [];

  // The user's columnar choice is stored once per installation and goes through the same path
  // as the package policy editor. It runs before anything else is written so an unsupported
  // package is rejected without leaving the saved object and the Elasticsearch templates out of
  // sync.
  if (newLogsdbColumnar !== undefined) {
    if (!esClient || !logger) {
      throw new FleetError(
        `An Elasticsearch client and a logger are required to change logsdb_columnar for ${pkgName}`
      );
    }
    await setLogsdbColumnarChoice({
      savedObjectsClient,
      esClient,
      logger,
      pkgName,
      enabled: newLogsdbColumnar,
      installation: installedPackage,
      beforeMutation: async (attributes, context) => {
        await options.beforeColumnarMutation?.(attributes, context);
        // Installation and removal do not take the toggle lock. Check for a changed
        // saved object after template reads and scheduling, before writing any assets.
        const current = await getInstallationObject({
          savedObjectsClient,
          pkgName,
          failOnUnexpectedError: true,
        });
        if (
          !current ||
          current.version !== installedPackage.version ||
          isInstallationInProgress(current)
        ) {
          throw new FleetErrorWithStatusCode(
            `Installation changed while updating ${pkgName}. Retry the change.`,
            409
          );
        }
      },
    });
    // Namespace restore inside `setLogsdbColumnarChoice` (including its no-op reconciliation
    // branch) can update `installed_es`, and the full-document replacement below spreads
    // `installedPackage.attributes`: refresh before merging namespace changes.
    if (newNamespaceCustomization || newNamespaceCustomizationSettings) {
      const refreshed = await getInstallationObject({
        savedObjectsClient,
        pkgName,
        failOnUnexpectedError: true,
      });
      if (!refreshed) {
        throw new PackageNotFoundError(`Error while updating package: ${pkgName} is not installed`);
      }
      installedPackage.attributes = refreshed.attributes;
      installedPackage.version = refreshed.version;
    }
  }

  if (keepPoliciesUpToDate !== undefined) {
    updateAttrs.keep_policies_up_to_date = keepPoliciesUpToDate;
    if (keepPoliciesUpToDate === false) {
      updateAttrs.pending_upgrade_review = undefined;
    }
  }

  if (newNamespaceCustomization) {
    const oldList = installedPackage.attributes.namespace_customization_enabled_for ?? [];
    const newList = [...new Set(newNamespaceCustomization)];
    namespaceCustomizationDiff.addedNamespaces = newList.filter((ns) => !oldList.includes(ns));
    namespaceCustomizationDiff.removedNamespaces = oldList.filter((ns) => !newList.includes(ns));
    updateAttrs.namespace_customization_enabled_for = newList;

    // When a namespace is opted out, automatically clear its ILM policy setting.
    if (namespaceCustomizationDiff.removedNamespaces.length > 0) {
      const currentSettings = installedPackage.attributes.namespace_customization_settings ?? {};
      const patchedSettings = { ...currentSettings };
      for (const ns of namespaceCustomizationDiff.removedNamespaces) {
        if (patchedSettings[ns]?.ilm_policy) {
          ilmPolicyChanges.push({ namespace: ns, ilmPolicy: undefined });
          const { ilm_policy: _removed, ...rest } = patchedSettings[ns];
          if (Object.keys(rest).length > 0) {
            patchedSettings[ns] = rest;
          } else {
            delete patchedSettings[ns];
          }
        }
      }
      if (ilmPolicyChanges.length > 0) {
        updateAttrs.namespace_customization_settings = patchedSettings;
      }
    }
  }

  if (newNamespaceCustomizationSettings) {
    const oldSettings = installedPackage.attributes.namespace_customization_settings ?? {};

    // Namespaces already scheduled for ILM clearing (e.g. from the opt-out path above).
    const alreadyScheduled = new Set(ilmPolicyChanges.map((c) => c.namespace));

    // Per-namespace merge: the client sends only the namespace(s) that changed. Namespaces
    // absent from the payload are preserved unchanged, preventing a stale client snapshot
    // from silently overwriting concurrent changes made by another user or tab.
    // An empty settings object ({}) for a namespace clears all managed settings for it.
    const baseSettings =
      updateAttrs.namespace_customization_settings ??
      installedPackage.attributes.namespace_customization_settings ??
      {};
    const mergedSettings: NonNullable<Installation['namespace_customization_settings']> = {
      ...baseSettings,
    };
    for (const [namespace, nsSettings] of Object.entries(newNamespaceCustomizationSettings)) {
      if (alreadyScheduled.has(namespace)) {
        continue;
      }
      const oldIlmPolicy = oldSettings[namespace]?.ilm_policy;
      const newIlmPolicy = nsSettings?.ilm_policy;
      if (oldIlmPolicy !== newIlmPolicy) {
        ilmPolicyChanges.push({ namespace, ilmPolicy: newIlmPolicy });
      }
      if (nsSettings && Object.keys(nsSettings).length > 0) {
        mergedSettings[namespace] = nsSettings;
      } else {
        delete mergedSettings[namespace];
      }
    }
    updateAttrs.namespace_customization_settings = mergedSettings;
  }

  if (updateAttrs.namespace_customization_settings !== undefined) {
    // ES's partial-update merges nested objects rather than replacing them, so saving
    // { production: {...} } would keep a pre-existing staging key intact. Using
    // mergeAttributes: false makes Kibana do a full document replacement instead.
    // We spread the current attributes first so no other fields are lost.
    await savedObjectsClient.update<Installation>(
      PACKAGES_SAVED_OBJECT_TYPE,
      installedPackage.id,
      { ...installedPackage.attributes, ...updateAttrs },
      { mergeAttributes: false, version: installedPackage.version }
    );
  } else {
    await savedObjectsClient.update<Installation>(
      PACKAGES_SAVED_OBJECT_TYPE,
      installedPackage.id,
      updateAttrs
    );
  }

  const packageInfo = await getPackageInfo({
    savedObjectsClient,
    pkgName,
    pkgVersion: installedPackage.attributes.version,
  });

  return { packageInfo, namespaceCustomizationDiff, ilmPolicyChanges };
}

export async function reviewUpgrade(options: {
  savedObjectsClient: SavedObjectsClientContract;
  pkgName: string;
  action: 'accept' | 'decline' | 'pending';
  targetVersion: string;
}) {
  const { savedObjectsClient, pkgName, action: userAction, targetVersion } = options;
  const installedPackage = await getInstallationObject({ savedObjectsClient, pkgName });

  if (!installedPackage) {
    throw new PackageNotFoundError(`Error while reviewing upgrade: ${pkgName} is not installed`);
  }

  const review = installedPackage.attributes.pending_upgrade_review;
  if (!review || review.target_version !== targetVersion) {
    throw new PackageNotFoundError(`No pending upgrade review for ${pkgName}@${targetVersion}`);
  }

  auditLoggingService.writeCustomSoAuditLog({
    action: 'update',
    id: installedPackage.id,
    name: installedPackage.attributes.name,
    savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
  });

  await savedObjectsClient.update<Installation>(PACKAGES_SAVED_OBJECT_TYPE, installedPackage.id, {
    pending_upgrade_review: {
      ...review,
      action: { accept: 'accepted', decline: 'declined', pending: 'pending' }[userAction] as
        | 'accepted'
        | 'declined'
        | 'pending',
    },
  });
}

export async function updateDatastreamExperimentalFeatures(
  savedObjectsClient: SavedObjectsClientContract,
  pkgName: string,
  dataStreamFeatureMapping: Array<{
    data_stream: string;
    features: Partial<Record<ExperimentalIndexingFeature, boolean>>;
  }>
) {
  auditLoggingService.writeCustomSoAuditLog({
    action: 'update',
    id: pkgName,
    name: pkgName,
    savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
  });

  await savedObjectsClient.update<Installation>(
    PACKAGES_SAVED_OBJECT_TYPE,
    pkgName,
    {
      experimental_data_stream_features: dataStreamFeatureMapping,
    },
    { refresh: 'wait_for' }
  );
}
