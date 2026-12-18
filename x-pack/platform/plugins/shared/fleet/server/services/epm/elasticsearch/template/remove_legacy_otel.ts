/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, sortBy } from 'lodash';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import {
  PACKAGE_TEMPLATE_SUFFIX,
  USER_SETTINGS_TEMPLATE_SUFFIX,
} from '../../../../../common/constants';
import { ElasticsearchAssetType } from '../../../../types';
import type { EsAssetReference, IndexTemplateEntry } from '../../../../types';

import { retryTransientEsErrors } from '../retry';

const samePatterns = (a: string[] = [], b: string[] = []) => isEqual(sortBy(a), sortBy(b));

/**
 * Before the `.otel` suffix was added to template names, an OTel data stream installed its index
 * template as `{type}-{dataset}` and its component templates as `{type}-{dataset}@package` and
 * `@custom`, the same names as an ECS data stream with the same dataset.
 *
 * Installing the suffixed template next to the old one fails: Elasticsearch rejects two index
 * templates with the same pattern and priority. So when a package upgrades, remove the old index
 * template and `@package` component template that it installed itself:
 *
 * - The index template is deleted only if it belongs to this package and has the same index
 *   patterns as the one about to be installed. A template with other patterns can't conflict, and
 *   one owned by another package (typically the ECS package) is not ours to delete.
 * - `@package` is deleted only if its own `_meta.package.name` is this package. It is checked
 *   separately, because a partial install or a failure can leave the two with different owners.
 * - `@custom` is never deleted: it holds user customizations.
 *
 * Failures are logged and don't fail the install. If a conflicting template is left behind, the
 * index template install that follows reports the real error.
 *
 * @returns the old asset references that no longer belong to this package, so the caller can
 *          drop them from `installed_es`. Keeping them would let a later uninstall delete a
 *          template that now belongs to another package.
 */
export async function removeLegacyOtelTemplates({
  esClient,
  logger,
  packageName,
  templates,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  packageName: string;
  templates: IndexTemplateEntry[];
}): Promise<EsAssetReference[]> {
  const refsToDrop: EsAssetReference[] = [];

  for (const { templateName, legacyTemplateName, indexTemplate } of templates) {
    if (!legacyTemplateName || legacyTemplateName === templateName) continue;

    const legacyPackageName = `${legacyTemplateName}${PACKAGE_TEMPLATE_SUFFIX}`;
    const legacyCustomName = `${legacyTemplateName}${USER_SETTINGS_TEMPLATE_SUFFIX}`;

    try {
      const indexTemplateGone = await removeLegacyIndexTemplate({
        esClient,
        logger,
        packageName,
        legacyTemplateName,
        newIndexPatterns: indexTemplate.index_patterns,
      });
      // The index template goes first: Elasticsearch refuses to delete a component template that
      // an index template still composes.
      const packageTemplateGone = await removeLegacyPackageComponentTemplate({
        esClient,
        logger,
        packageName,
        name: legacyPackageName,
      });

      if (indexTemplateGone) {
        refsToDrop.push({ id: legacyTemplateName, type: ElasticsearchAssetType.indexTemplate });
      }
      if (packageTemplateGone) {
        refsToDrop.push({ id: legacyPackageName, type: ElasticsearchAssetType.componentTemplate });
      }
      if (indexTemplateGone && packageTemplateGone) {
        // Not deleted, but nothing uses it once the others are gone, and uninstall never deletes it
        refsToDrop.push({ id: legacyCustomName, type: ElasticsearchAssetType.componentTemplate });
      }
    } catch (error) {
      logger.warn(
        `Failed to clean up legacy OTel templates "${legacyTemplateName}" for ${packageName}: ${error.message}`
      );
    }
  }

  return refsToDrop;
}

/**
 * @returns true if the old index template no longer belongs to this package: it was deleted, it
 *          never existed, or another package owns it. false if it is still ours.
 */
async function removeLegacyIndexTemplate({
  esClient,
  logger,
  packageName,
  legacyTemplateName,
  newIndexPatterns,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  packageName: string;
  legacyTemplateName: string;
  newIndexPatterns: string[];
}): Promise<boolean> {
  const res = await retryTransientEsErrors(
    () => esClient.indices.getIndexTemplate({ name: legacyTemplateName }, { ignore: [404] }),
    { logger }
  );
  const existing = res?.index_templates?.[0]?.index_template;
  if (!existing) return true;

  const owner = existing._meta?.package?.name;
  if (owner !== packageName) {
    logger.debug(
      `Index template "${legacyTemplateName}" belongs to ${owner ?? 'no package'}, not deleting it while installing ${packageName}`
    );
    return true;
  }

  if (!samePatterns(existing.index_patterns as string[], newIndexPatterns)) {
    logger.warn(
      `Index template "${legacyTemplateName}" of ${packageName} has index patterns ${JSON.stringify(
        existing.index_patterns
      )} that differ from the new ones ${JSON.stringify(newIndexPatterns)}, not deleting it`
    );
    return false;
  }

  await retryTransientEsErrors(
    () => esClient.indices.deleteIndexTemplate({ name: legacyTemplateName }, { ignore: [404] }),
    { logger }
  );
  logger.info(
    `Deleted index template "${legacyTemplateName}", it is replaced by the .otel suffixed template`
  );
  return true;
}

/**
 * @returns true if the old component template no longer belongs to this package: it was
 *          deleted, it never existed, or another package owns it. false if it is still ours.
 */
async function removeLegacyPackageComponentTemplate({
  esClient,
  logger,
  packageName,
  name,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  packageName: string;
  name: string;
}): Promise<boolean> {
  const res = await retryTransientEsErrors(
    () => esClient.cluster.getComponentTemplate({ name }, { ignore: [404] }),
    { logger }
  );
  const existing = res?.component_templates?.[0]?.component_template;
  if (!existing) return true;

  const owner = existing._meta?.package?.name;
  if (owner !== packageName) {
    logger.debug(
      `Component template "${name}" belongs to ${owner ?? 'no package'}, not deleting it while installing ${packageName}`
    );
    return true;
  }

  try {
    await retryTransientEsErrors(
      () => esClient.cluster.deleteComponentTemplate({ name }, { ignore: [404] }),
      { logger }
    );
  } catch (error) {
    // Typically still used by an index template of another package
    logger.warn(`Could not delete component template "${name}": ${error.message}`);
    return false;
  }
  logger.info(
    `Deleted component template "${name}", it is replaced by the .otel suffixed template`
  );
  return true;
}
