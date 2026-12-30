/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger, SavedObjectsClientContract } from '@kbn/core/server';

import pMap from 'p-map';

import {
  MAX_CONCURRENT_ES_ASSETS_OPERATIONS,
  PACKAGES_SAVED_OBJECT_TYPE,
  SO_SEARCH_LIMIT,
} from '../../../constants';
import { ElasticsearchAssetType } from '../../../types';
import type { EsAssetReference, Installation } from '../../../../common/types';
import { retryTransientEsErrors } from '../elasticsearch/retry';

// Asset types that several packages can install under the same name, for example when an
// input package and an integration package write the same `metrics-<dataset>` templates.
const SHAREABLE_ASSET_TYPES: ReadonlySet<string> = new Set([
  ElasticsearchAssetType.indexTemplate,
  ElasticsearchAssetType.componentTemplate,
  ElasticsearchAssetType.ingestPipeline,
]);

type AssetMeta = { package?: { name?: string } } | undefined;

const assetKey = ({ type, id }: Pick<EsAssetReference, 'type' | 'id'>): string => `${type}:${id}`;

const isNotFoundError = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } } | undefined)?.meta?.statusCode === 404;

const getOtherOwners = async (
  savedObjectsClient: SavedObjectsClientContract,
  pkgName: string
): Promise<Map<string, string[]>> => {
  const { saved_objects: installations } = await savedObjectsClient.find<
    Pick<Installation, 'name' | 'installed_es'>
  >({
    type: PACKAGES_SAVED_OBJECT_TYPE,
    fields: ['name', 'installed_es'],
    perPage: SO_SEARCH_LIMIT,
  });

  const owners = new Map<string, string[]>();
  for (const { attributes } of installations) {
    const { name, installed_es: installedEs = [] } = attributes;
    if (name === pkgName) {
      continue;
    }
    for (const asset of installedEs) {
      if (!SHAREABLE_ASSET_TYPES.has(asset.type)) {
        continue;
      }
      const key = assetKey(asset);
      owners.set(key, [...(owners.get(key) ?? []), name]);
    }
  }
  return owners;
};

const fetchMeta = async (
  esClient: ElasticsearchClient,
  { type, id }: EsAssetReference
): Promise<AssetMeta> => {
  try {
    if (type === ElasticsearchAssetType.indexTemplate) {
      const { index_templates: templates } = await esClient.indices.getIndexTemplate({ name: id });
      return templates.find(({ name }) => name === id)?.index_template._meta as AssetMeta;
    }
    if (type === ElasticsearchAssetType.componentTemplate) {
      const { component_templates: templates } = await esClient.cluster.getComponentTemplate({
        name: id,
      });
      return templates.find(({ name }) => name === id)?.component_template._meta as AssetMeta;
    }
    if (type === ElasticsearchAssetType.ingestPipeline) {
      const pipelines = await esClient.ingest.getPipeline({ id });
      return pipelines[id]?._meta as AssetMeta;
    }
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
  return undefined;
};

const getAssetMetas = async (
  esClient: ElasticsearchClient,
  assets: EsAssetReference[],
  logger: Logger
): Promise<Map<string, AssetMeta> | undefined> => {
  const metas = new Map<string, AssetMeta>();
  try {
    await pMap(
      assets,
      async (asset) => {
        const meta = await retryTransientEsErrors(() => fetchMeta(esClient, asset), { logger });
        metas.set(assetKey(asset), meta);
      },
      { concurrency: MAX_CONCURRENT_ES_ASSETS_OPERATIONS }
    );
    return metas;
  } catch (error) {
    logger.warn(
      `Could not read the _meta of the assets of the package, deciding on the other installed packages only: ${
        (error as Error)?.message ?? error
      }`
    );
    return undefined;
  }
};

/**
 * Removes from the list the index templates, component templates and ingest pipelines that
 * belong to another package, so that removing one package's assets does not delete the ones
 * another installed package still uses. An asset belongs to another package when another
 * installation lists it in its `installed_es`, or when its `_meta.package.name` names another
 * package. Assets of other types are returned unchanged.
 *
 * When the owners cannot be looked up, none of these assets are returned: keeping an asset
 * that is no longer needed is the safe way to fail.
 */
export const filterEsAssetsOwnedByOtherPackages = async ({
  assets,
  pkgName,
  savedObjectsClient,
  esClient,
  logger,
}: {
  assets: EsAssetReference[];
  pkgName: string;
  savedObjectsClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<EsAssetReference[]> => {
  const shareableAssets = assets.filter(({ type }) => SHAREABLE_ASSET_TYPES.has(type));
  if (!shareableAssets.length) {
    return assets;
  }

  let otherOwners: Map<string, string[]>;
  try {
    otherOwners = await getOtherOwners(savedObjectsClient, pkgName);
  } catch (error) {
    logger.warn(
      `Not deleting index templates, component templates and ingest pipelines of package ${pkgName}: could not check which other packages use them: ${
        (error as Error)?.message ?? error
      }`
    );
    return assets.filter(({ type }) => !SHAREABLE_ASSET_TYPES.has(type));
  }

  const metas = await getAssetMetas(esClient, shareableAssets, logger);

  return assets.filter((asset) => {
    if (!SHAREABLE_ASSET_TYPES.has(asset.type)) {
      return true;
    }
    const key = assetKey(asset);
    const owners = otherOwners.get(key);
    const metaPackageName = metas?.get(key)?.package?.name;

    if (owners?.length) {
      const reinstallHint =
        metaPackageName === pkgName
          ? ` It was last written by ${pkgName}; reinstall ${owners.join(
              ', '
            )} to restore its own version.`
          : '';
      logger.warn(
        `Not deleting ${asset.type} ${asset.id} of package ${pkgName}: it is also installed by ${owners.join(
          ', '
        )}.${reinstallHint}`
      );
      return false;
    }

    if (metaPackageName && metaPackageName !== pkgName) {
      logger.warn(
        `Not deleting ${asset.type} ${asset.id} of package ${pkgName}: it was created by package ${metaPackageName}`
      );
      return false;
    }

    return true;
  });
};
