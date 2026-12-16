/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDataStreamsWithConflictOutcome } from '../../../../../common/services/namespace_customization';
import { sendGetPackageInfoByKey } from '../../../../hooks/use_request/epm';
import { updateNamespaceCustomization } from '../../../../services/namespace_customization';

import type { DeployGroup } from './deploy_groups';

/**
 * The packages whose policies deploy into the global namespace. A duplicate with a namespace of
 * its own is left out, so the switch never touches templates other policies may share.
 */
export const getGlobalNamespacePackages = (
  groups: DeployGroup[],
  globalNamespace: string
): string[] => {
  if (!globalNamespace) return [];
  const packageNames = groups
    .filter((group) => group.namespace === globalNamespace)
    .flatMap((group) => group.members.map(({ service }) => service.packageName));
  return [...new Set(packageNames)];
};

export interface ApplyDedicatedTemplatesResult {
  /** The packages that could not be updated. */
  failedPackages: string[];
  /**
   * The data streams whose dedicated template an existing index template overrides or blocks, so
   * the dedicated one has no effect. Fleet still opts the namespace in and reports these.
   */
  blockedDataStreams: string[];
  /**
   * The data streams where the dedicated template takes priority over an existing custom one, so
   * that template's settings stop applying.
   */
  overriddenDataStreams: string[];
}

interface PackageResult {
  packageName: string;
  failed: boolean;
  blocked?: string[];
  overridden?: string[];
}

/**
 * Opts the namespace in to dedicated index templates for each package, like Fleet's switch does
 * after a policy is saved. Only adds: a namespace that is already in the package's list is left
 * alone, and none is removed, since the list is shared with Fleet's own settings.
 */
export const applyDedicatedNamespaceTemplates = async (
  packageNames: string[],
  namespace: string
): Promise<ApplyDedicatedTemplatesResult> => {
  const results = await Promise.all(
    packageNames.map(async (packageName): Promise<PackageResult> => {
      const { data, error: infoError } = await sendGetPackageInfoByKey(packageName);
      // The installed version, which can differ from the latest one the info call describes.
      const installationInfo = data?.item?.installationInfo;
      if (infoError || !installationInfo?.version) return { packageName, failed: true };

      const result = await updateNamespaceCustomization({
        pkgName: packageName,
        pkgVersion: installationInfo.version,
        enabledFor: installationInfo.namespace_customization_enabled_for ?? [],
        namespace,
        enabled: true,
      });
      if (result.status !== 'updated') {
        return { packageName, failed: result.status === 'failed' };
      }
      return {
        packageName,
        failed: false,
        blocked: getDataStreamsWithConflictOutcome(result.warnings, 'blocked'),
        overridden: getDataStreamsWithConflictOutcome(result.warnings, 'overridden'),
      };
    })
  );
  return {
    failedPackages: results.filter(({ failed }) => failed).map(({ packageName }) => packageName),
    blockedDataStreams: [...new Set(results.flatMap(({ blocked }) => blocked ?? []))],
    overriddenDataStreams: [...new Set(results.flatMap(({ overridden }) => overridden ?? []))],
  };
};
