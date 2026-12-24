/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  Logger,
  SavedObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';

import {
  LOGSDB_COLUMNAR_INDEX_MODE,
  getLogsdbColumnarNotReadyDataStreams,
  getRegistryDataStreamAssetBaseName,
  isLogsdbDataStream,
} from '../../../../common/services';
import { PACKAGES_SAVED_OBJECT_TYPE } from '../../../constants';
import {
  FleetErrorWithStatusCode,
  PackageNotFoundError,
  PackageReinstallRequiredError,
} from '../../../errors';
import type { IndexTemplateEntry, Installation } from '../../../types';
import { ElasticsearchAssetType } from '../../../types';
import { auditLoggingService } from '../../audit_logging';
import { retryTransientEsErrors } from '../elasticsearch/retry';
import { updateCurrentWriteIndices } from '../elasticsearch/template/template';

import { getInstallationObject, getInstalledPackageInfoForRecovery, getPackageInfo } from './get';
import { isInstallationInProgress } from './install_state_machine/steps/step_create_restart_installation';
import { handleNamespaceTemplateRestoreAfterPackageInstall } from './namespace_datastream_templates';
import { fetchIndexTemplate, isOtelDataStream } from './namespace_template_utils';

const withIndexMode = (
  { templateName, indexTemplate }: IndexTemplateEntry,
  mode: string | undefined
): IndexTemplateEntry => {
  const { mode: _previousMode, ...index } = indexTemplate.template?.settings?.index ?? {};
  return {
    templateName,
    indexTemplate: {
      ...indexTemplate,
      template: {
        ...indexTemplate.template,
        settings: { ...indexTemplate.template?.settings, index: mode ? { ...index, mode } : index },
      },
    },
  };
};

const putIndexTemplate = (
  esClient: ElasticsearchClient,
  logger: Logger,
  { templateName, indexTemplate }: IndexTemplateEntry,
  signal?: AbortSignal
) =>
  retryTransientEsErrors(
    () => esClient.indices.putIndexTemplate({ name: templateName, ...indexTemplate }, { signal }),
    { logger }
  );

/**
 * Turns the `logsdb_columnar` index mode on or off for an installed integration, through the
 * update package API, and stores the choice on the installation.
 *
 * The mappings are the same in both modes, so this only sets or removes `index.mode` on the index
 * templates of the package's logs data streams and of the custom datasets based on them. Their
 * namespace-scoped copies are rebuilt from them, as after an install, and the write indices roll
 * over lazily, so the change applies to new data only. The choice is stored last. On failure,
 * restore the previous templates only when the previous choice is known to be current.
 */
export async function setLogsdbColumnarChoice({
  savedObjectsClient,
  esClient,
  logger,
  pkgName,
  enabled,
  installation,
  beforeMutation,
  reconcileOnly = false,
  signal,
}: {
  savedObjectsClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  logger: Logger;
  pkgName: string;
  enabled: boolean;
  /** The installation saved object when the caller already holds it; fetched otherwise. */
  installation?: SavedObject<Installation>;
  /**
   * Queue recovery or recheck the worker's snapshot before modifying assets. `persistsChoice` is
   * false on the no-op path, which only re-applies the current state and never saves the choice.
   */
  beforeMutation?: (
    installation: Installation,
    context: { persistsChoice: boolean }
  ) => Promise<void>;
  /** Repair the effective mode without saving a preference. */
  reconcileOnly?: boolean;
  signal?: AbortSignal;
}): Promise<{ changed: boolean }> {
  const installedPackage =
    installation ?? (await getInstallationObject({ savedObjectsClient, pkgName }));
  if (!installedPackage) {
    throw new PackageNotFoundError(`Error while updating package: ${pkgName} is not installed`);
  }

  if (isInstallationInProgress(installedPackage)) {
    throw new FleetErrorWithStatusCode(
      `Could not change the ${LOGSDB_COLUMNAR_INDEX_MODE} index mode of ${pkgName}: an installation or upgrade is currently in progress.`,
      409
    );
  }

  const packageInfo = reconcileOnly
    ? await getInstalledPackageInfoForRecovery(
        savedObjectsClient,
        installedPackage.attributes,
        signal
      )
    : await getPackageInfo({
        savedObjectsClient,
        pkgName,
        pkgVersion: installedPackage.attributes.version,
      });
  const logsDataStreams = (packageInfo.data_streams ?? []).filter(isLogsdbDataStream);
  const notReady = getLogsdbColumnarNotReadyDataStreams(packageInfo, logsDataStreams);
  const ready = logsDataStreams.length > 0 && notReady.length === 0;
  if (enabled && !ready && !reconcileOnly) {
    throw new FleetErrorWithStatusCode(
      `${pkgName} can only use the ${LOGSDB_COLUMNAR_INDEX_MODE} index mode when all its logs data streams are ready for it${
        notReady.length > 0
          ? `; not ready: ${notReady.map(({ dataset }) => dataset).join(', ')}`
          : ''
      }`,
      400
    );
  }

  const datasets = new Set(logsDataStreams.map(({ dataset }) => dataset));
  const templateNames = [
    ...logsDataStreams.map((dataStream) =>
      getRegistryDataStreamAssetBaseName(dataStream, isOtelDataStream(dataStream, packageInfo))
    ),
    ...(installedPackage.attributes.installed_es ?? [])
      .filter(
        (ref) =>
          ref.type === ElasticsearchAssetType.indexTemplate &&
          ref.customDataStreamOriginType === 'logs' &&
          datasets.has(ref.customDataStreamOriginDataset ?? '')
      )
      .map(({ id }) => id),
  ];
  const templates: IndexTemplateEntry[] = [];
  const missing: string[] = [];
  for (const templateName of templateNames) {
    signal?.throwIfAborted();
    const indexTemplate = await fetchIndexTemplate(
      esClient,
      templateName,
      'logsdb_columnar',
      signal
    );
    if (indexTemplate) {
      templates.push({ templateName, indexTemplate });
    } else {
      missing.push(templateName);
    }
  }
  // Storing the choice with a template missing would leave its data stream on the other mode.
  if (missing.length > 0) {
    throw new PackageReinstallRequiredError(
      `Could not change the ${LOGSDB_COLUMNAR_INDEX_MODE} index mode of ${pkgName}: missing index templates ${missing.join(
        ', '
      )}. Reinstall the package to restore them, then try again.`,
      409
    );
  }

  // An upgrade can retain an opt-in while an unsupported sibling requires fallback.
  const targetMode = enabled && ready ? LOGSDB_COLUMNAR_INDEX_MODE : undefined;
  const templatesAlreadyMatch = templates.every(
    ({ indexTemplate }) => indexTemplate.template?.settings?.index?.mode === targetMode
  );
  const switched = templates.map((template) => withIndexMode(template, targetMode));
  // Strict on the way forward: a namespace template Elasticsearch rejects must fail the change,
  // or that namespace would silently stay on the other mode while the choice is stored.
  const restoreNamespaceTemplates = (strict: boolean) =>
    handleNamespaceTemplateRestoreAfterPackageInstall({
      soClient: savedObjectsClient,
      esClient,
      packageName: pkgName,
      packageInfo,
      dataStreams: logsDataStreams,
      signal,
      columnarChange: true,
      strict,
    });

  const reconcileWriters = () =>
    updateCurrentWriteIndices(esClient, logger, templates, { reconcileColumnarOnly: true, signal });

  // A missing choice means off, as everywhere else in Fleet.
  const savedEnabled = installedPackage.attributes.logsdb_columnar_enabled === true;
  const noop = (reconcileOnly || savedEnabled === enabled) && templatesAlreadyMatch;
  await beforeMutation?.(installedPackage.attributes, {
    persistsChoice: !noop && !reconcileOnly,
  });
  if (noop) {
    // A lazy rollover may have completed while a previous save was failing.
    // Keep interactive no-op package updates best-effort on pre-existing namespace conflicts,
    // while retaining strict failure propagation for background reconciliation retries.
    if (installedPackage.attributes.namespace_customization_enabled_for?.length) {
      await restoreNamespaceTemplates(reconcileOnly);
    }
    await reconcileWriters();
    return { changed: false };
  }

  let attempted = 0;
  let saveAttempted = false;
  try {
    for (const template of switched) {
      signal?.throwIfAborted();
      attempted++;
      await putIndexTemplate(esClient, logger, template, signal);
    }
    await restoreNamespaceTemplates(true);
    await updateCurrentWriteIndices(esClient, logger, switched, {
      reconcileColumnarOnly: true,
      signal,
    });
    if (reconcileOnly) return { changed: false };
    let saveVersion = installedPackage.version;
    if (saveVersion && installedPackage.attributes.namespace_customization_enabled_for?.length) {
      const current = await getInstallationObject({
        savedObjectsClient,
        pkgName,
        failOnUnexpectedError: true,
      });
      if (
        !current ||
        isInstallationInProgress(current) ||
        current.attributes.version !== installedPackage.attributes.version ||
        current.attributes.install_started_at !== installedPackage.attributes.install_started_at
      ) {
        saveAttempted = true;
        throw new FleetErrorWithStatusCode(
          `Installation changed while updating ${pkgName}. Retry the change.`,
          409
        );
      }
      saveVersion = current.version;
    }
    auditLoggingService.writeCustomSoAuditLog({
      action: 'update',
      id: installedPackage.id,
      name: installedPackage.attributes.name,
      savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
    });
    saveAttempted = true;
    await savedObjectsClient.update<Installation>(
      PACKAGES_SAVED_OBJECT_TYPE,
      installedPackage.id,
      { logsdb_columnar_enabled: enabled },
      ...(saveVersion ? [{ version: saveVersion }] : [])
    );
  } catch (err) {
    logger.error(`Could not change ${LOGSDB_COLUMNAR_INDEX_MODE} for ${pkgName}: ${err}`);
    // Retry a partial repair from current state instead of restoring stale templates.
    if (reconcileOnly) throw err;
    if (saveAttempted) {
      // A timeout can mean the response was lost after the write committed.
      // Reversing the templates then would contradict the persisted choice.
      const persisted = await getInstallationObject({
        savedObjectsClient,
        pkgName,
        failOnUnexpectedError: true,
      }).catch((readError) => {
        logger.error(`Could not verify the saved choice for ${pkgName}: ${readError}`);
        return undefined;
      });
      if (
        !persisted ||
        persisted.attributes.version !== installedPackage.attributes.version ||
        persisted.attributes.install_started_at !==
          installedPackage.attributes.install_started_at ||
        persisted.attributes.install_status !== installedPackage.attributes.install_status
      ) {
        logger.warn(
          `Skipping template rollback for ${pkgName} because the installation state could not be confirmed`
        );
        throw err;
      }
      if (persisted.attributes.logsdb_columnar_enabled === enabled) {
        logger.warn(
          `Keeping templates for ${pkgName} because the saved choice matches the request`
        );
        throw err;
      }
    }
    for (const template of templates.slice(0, attempted)) {
      await putIndexTemplate(esClient, logger, template).catch((restoreErr) =>
        logger.error(`Could not put ${template.templateName} back: ${restoreErr}`)
      );
    }
    await restoreNamespaceTemplates(false).catch((restoreErr) =>
      logger.error(`Could not put the namespace templates of ${pkgName} back: ${restoreErr}`)
    );
    // A write can already have consumed the forward rollover. Repair from the
    // restored winning templates, retaining the original failure for the caller.
    await reconcileWriters().catch((restoreErr) =>
      logger.error(`Could not reconcile write indices of ${pkgName} during rollback: ${restoreErr}`)
    );
    throw err;
  }

  return { changed: true };
}
