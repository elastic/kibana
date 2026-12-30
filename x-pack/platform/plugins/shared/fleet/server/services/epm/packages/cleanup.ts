/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import { removeArchiveEntries } from '../archive/storage';

import {
  ASSETS_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGES_SAVED_OBJECT_TYPE,
} from '../../../../common';
import { ALL_SPACES_ID } from '../../../../common/constants';
import type { PackageAssetReference } from '../../../../common/types';
import { packagePolicyService } from '../../package_policy';
import { auditLoggingService } from '../../audit_logging';
import { appContextService } from '../..';

export async function removeOldAssets(options: {
  soClient: SavedObjectsClientContract;
  pkgName: string;
  currentVersion: string;
}) {
  const { pkgName, currentVersion } = options;
  // This only deletes assets that nothing references, so it does not depend on the caller's
  // privileges. Callers such as the agent policy copy route reach it through the request-scoped
  // client, which does not grant write on the package assets type, so it runs on an internal client
  // for the same space instead.
  const soClient = appContextService.getInternalUserSOClientForSpaceId(
    options.soClient.getCurrentNamespace() ?? DEFAULT_SPACE_ID
  );

  // find all assets of older versions
  const aggs = {
    versions: {
      terms: {
        field: `${ASSETS_SAVED_OBJECT_TYPE}.attributes.package_version`,
        size: 1000,
      },
    },
  };
  const versionsAgg = await soClient.find<any, any>({
    type: ASSETS_SAVED_OBJECT_TYPE,
    filter: `${ASSETS_SAVED_OBJECT_TYPE}.attributes.package_name:${pkgName}`,
    aggs,
    page: 0,
    perPage: 0,
  });

  // package_version is a keyword, so a range filter on it compares strings and never selects a
  // version such as 2.8.2 when 2.12.0 is installed. Compare the versions themselves.
  const installedVersion = semver.valid(currentVersion);
  const oldVersions = versionsAgg.aggregations.versions.buckets
    .map((obj: { key: string }) => obj.key)
    .filter((version: string) => isOlderVersion(version, installedVersion));

  const packageAssetRefsRes = await soClient.find({
    type: PACKAGES_SAVED_OBJECT_TYPE,
    filter: `${PACKAGES_SAVED_OBJECT_TYPE}.attributes.name:${pkgName}`,
    fields: [`${PACKAGES_SAVED_OBJECT_TYPE}.package_assets`],
  });

  const packageAssetRefs = (
    (packageAssetRefsRes.saved_objects?.[0]?.attributes as any)?.package_assets ?? []
  ).map((ref: any) => ref.id);

  for (const oldVersion of oldVersions) {
    await removeAssetsFromVersion(soClient, pkgName, oldVersion, packageAssetRefs);
  }
}

async function removeAssetsFromVersion(
  soClient: SavedObjectsClientContract,
  pkgName: string,
  oldVersion: string,
  packageAssetRefs: string[]
) {
  // Check if any policies are using this package version. The assets are shared by every space, so
  // the policies of all spaces count, not only those of the space the cleanup runs in.
  const { total } = await packagePolicyService.listIds(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    {
      kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:${pkgName} AND ${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.version:${oldVersion}`,
      page: 1,
      perPage: 1,
      spaceIds: [ALL_SPACES_ID],
    }
  );
  // don't delete if still being used
  if (total > 0) {
    appContextService
      .getLogger()
      .debug(`Package "${pkgName}-${oldVersion}" still being used by policies`);
    return;
  }

  // check if old version has assets
  const finder = await soClient.createPointInTimeFinder({
    type: ASSETS_SAVED_OBJECT_TYPE,
    filter: `${ASSETS_SAVED_OBJECT_TYPE}.attributes.package_name:${pkgName} AND ${ASSETS_SAVED_OBJECT_TYPE}.attributes.package_version:${oldVersion}`,
    perPage: 1000,
    fields: ['id'],
  });

  for await (const assets of finder.find()) {
    const refs = assets.saved_objects.map(
      (obj) => ({ id: obj.id, type: ASSETS_SAVED_OBJECT_TYPE }) as PackageAssetReference
    );
    // only delete epm-packages-assets that are not referenced by epm-packages
    const unusedRefs = refs.filter((ref) => !packageAssetRefs.includes(ref.id));

    // The internal client skips the saved objects audit events, so record the deletions explicitly.
    for (const ref of unusedRefs) {
      auditLoggingService.writeCustomSoAuditLog({
        action: 'delete',
        id: ref.id,
        savedObjectType: ASSETS_SAVED_OBJECT_TYPE,
      });
    }
    await removeArchiveEntries({ savedObjectsClient: soClient, refs: unusedRefs });
  }
  await finder.close();
}

function isOlderVersion(version: string, installedVersion: string | null) {
  if (installedVersion === null) {
    return false;
  }
  const parsed = semver.valid(version);
  return parsed !== null && semver.lt(parsed, installedVersion);
}
