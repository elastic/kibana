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

const TEMPLATE_ASSET_TYPES: ReadonlySet<string> = new Set([
  ElasticsearchAssetType.indexTemplate,
  ElasticsearchAssetType.componentTemplate,
]);

interface AssetInfo {
  /** The package named in the asset's `_meta`, if any. */
  metaPackageName?: string;
  /** For a template, the ingest pipelines its index settings point to. */
  pipelines: string[];
}

interface OtherInstallations {
  /** The other packages that list an asset in their `installed_es`, by asset key. */
  owners: Map<string, string[]>;
  /** The names of all the other installed packages. */
  packageNames: Set<string>;
}

type IndexSettings = Record<string, unknown> & { index?: Record<string, unknown> };

const assetKey = ({ type, id }: Pick<EsAssetReference, 'type' | 'id'>): string => `${type}:${id}`;

const isNotFoundError = (error: unknown): boolean =>
  (error as { meta?: { statusCode?: number } } | undefined)?.meta?.statusCode === 404;

const getOtherInstallations = async (
  savedObjectsClient: SavedObjectsClientContract,
  pkgName: string
): Promise<OtherInstallations> => {
  const { saved_objects: installations } = await savedObjectsClient.find<
    Pick<Installation, 'name' | 'installed_es'>
  >({
    type: PACKAGES_SAVED_OBJECT_TYPE,
    fields: ['name', 'installed_es'],
    perPage: SO_SEARCH_LIMIT,
  });

  const owners = new Map<string, string[]>();
  const packageNames = new Set<string>();
  for (const { attributes } of installations) {
    const { name, installed_es: installedEs = [] } = attributes;
    if (name === pkgName) {
      continue;
    }
    packageNames.add(name);
    for (const asset of installedEs) {
      if (!SHAREABLE_ASSET_TYPES.has(asset.type)) {
        continue;
      }
      const key = assetKey(asset);
      owners.set(key, [...(owners.get(key) ?? []), name]);
    }
  }
  return { owners, packageNames };
};

const getPipelinesOfSettings = (settings: IndexSettings | undefined): string[] => {
  const { index = {} } = settings ?? {};
  return [
    index.default_pipeline,
    index.final_pipeline,
    settings?.['index.default_pipeline'],
    settings?.['index.final_pipeline'],
  ].filter((pipeline): pipeline is string => typeof pipeline === 'string' && pipeline !== '');
};

const toAssetInfo = (
  meta: { package?: { name?: string } } | undefined,
  settings?: IndexSettings
): AssetInfo => ({
  metaPackageName: meta?.package?.name,
  pipelines: getPipelinesOfSettings(settings),
});

const fetchAssetInfo = async (
  esClient: ElasticsearchClient,
  { type, id }: EsAssetReference
): Promise<AssetInfo | undefined> => {
  try {
    if (type === ElasticsearchAssetType.indexTemplate) {
      const { index_templates: templates } = await esClient.indices.getIndexTemplate({ name: id });
      const template = templates.find(({ name }) => name === id)?.index_template;
      return template && toAssetInfo(template._meta, template.template?.settings as IndexSettings);
    }
    if (type === ElasticsearchAssetType.componentTemplate) {
      const { component_templates: templates } = await esClient.cluster.getComponentTemplate({
        name: id,
      });
      const template = templates.find(({ name }) => name === id)?.component_template;
      return template && toAssetInfo(template._meta, template.template.settings as IndexSettings);
    }
    if (type === ElasticsearchAssetType.ingestPipeline) {
      const pipelines = await esClient.ingest.getPipeline({ id });
      return pipelines[id] && toAssetInfo(pipelines[id]._meta);
    }
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
  return undefined;
};

const getAssetInfos = async (
  esClient: ElasticsearchClient,
  assets: EsAssetReference[],
  logger: Logger
): Promise<Map<string, AssetInfo | undefined> | undefined> => {
  const infos = new Map<string, AssetInfo | undefined>();
  try {
    await pMap(
      assets,
      async (asset) => {
        const info = await retryTransientEsErrors(() => fetchAssetInfo(esClient, asset), {
          logger,
        });
        infos.set(assetKey(asset), info);
      },
      { concurrency: MAX_CONCURRENT_ES_ASSETS_OPERATIONS }
    );
    return infos;
  } catch (error) {
    logger.warn(
      `Could not read the index templates, component templates and ingest pipelines of the package, deciding on the other installed packages only: ${
        (error as Error)?.message ?? error
      }`
    );
    return undefined;
  }
};

// Whether a pipeline is one of the pipelines, or one of the sub-pipelines Fleet names after it.
const isPipelineOrSubPipelineOf = (pipelineId: string, pipelines: Set<string>): boolean =>
  [...pipelines].some(
    (pipeline) => pipelineId === pipeline || pipelineId.startsWith(`${pipeline}-`)
  );

/**
 * Removes from the list the index templates, component templates and ingest pipelines that
 * belong to another installed package, so that removing one package's assets does not delete
 * the ones another installed package still uses. An asset belongs to another installed package
 * when that installation lists it in its `installed_es`, or when its `_meta.package.name` names
 * that package. The ingest pipelines the kept templates point to are kept as well, so that the
 * data streams those templates create do not refer to a pipeline that no longer exists. Assets
 * of other types are returned unchanged.
 *
 * Pass all the assets that are being removed in one call: the pipelines are kept based on the
 * templates kept in the same call.
 *
 * When the other installations cannot be looked up, none of these assets are returned: keeping
 * an asset that is no longer needed is the safe way to fail.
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

  let otherInstallations: OtherInstallations;
  try {
    otherInstallations = await getOtherInstallations(savedObjectsClient, pkgName);
  } catch (error) {
    logger.warn(
      `Not deleting index templates, component templates and ingest pipelines of package ${pkgName}: could not check which other packages use them: ${
        (error as Error)?.message ?? error
      }`
    );
    return assets.filter(({ type }) => !SHAREABLE_ASSET_TYPES.has(type));
  }
  const { owners, packageNames } = otherInstallations;

  const infos = await getAssetInfos(esClient, shareableAssets, logger);

  const keptKeys = new Set<string>();
  for (const asset of shareableAssets) {
    const key = assetKey(asset);
    const assetOwners = owners.get(key);
    const metaPackageName = infos?.get(key)?.metaPackageName;

    if (assetOwners?.length) {
      const reinstallHint =
        metaPackageName === pkgName
          ? ` It was last written by ${pkgName}; reinstall ${assetOwners.join(
              ', '
            )} to restore its own version.`
          : '';
      logger.warn(
        `Not deleting ${asset.type} ${asset.id} of package ${pkgName}: it is also installed by ${assetOwners.join(
          ', '
        )}.${reinstallHint}`
      );
      keptKeys.add(key);
    } else if (
      metaPackageName &&
      metaPackageName !== pkgName &&
      packageNames.has(metaPackageName)
    ) {
      // A package that is no longer installed does not own anything, so the asset is only kept
      // when the package that created it is still installed.
      logger.warn(
        `Not deleting ${asset.type} ${asset.id} of package ${pkgName}: it was created by package ${metaPackageName}`
      );
      keptKeys.add(key);
    }
  }

  const keptTemplates = shareableAssets.filter(
    (asset) => TEMPLATE_ASSET_TYPES.has(asset.type) && keptKeys.has(assetKey(asset))
  );
  if (keptTemplates.length) {
    if (!infos) {
      // Without the template settings the pipelines they use are unknown, so all are kept.
      for (const asset of shareableAssets) {
        if (asset.type === ElasticsearchAssetType.ingestPipeline) {
          keptKeys.add(assetKey(asset));
        }
      }
    } else {
      const pipelinesOfKeptTemplates = new Set(
        keptTemplates.flatMap((template) => infos.get(assetKey(template))?.pipelines ?? [])
      );
      for (const asset of shareableAssets) {
        const key = assetKey(asset);
        if (
          asset.type === ElasticsearchAssetType.ingestPipeline &&
          !keptKeys.has(key) &&
          isPipelineOrSubPipelineOf(asset.id, pipelinesOfKeptTemplates)
        ) {
          logger.warn(
            `Not deleting ${asset.type} ${asset.id} of package ${pkgName}: a template another package uses points to it`
          );
          keptKeys.add(key);
        }
      }
    }
  }

  return assets.filter((asset) => !keptKeys.has(assetKey(asset)));
};
