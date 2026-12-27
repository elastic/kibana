/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { isResponseError } from '@kbn/es-errors';

import type { IndexTemplate, IndexTemplateEntry, RegistryDataStream } from '../../../types';
import { ElasticsearchAssetType } from '../../../../common/types';
import { appContextService } from '../../app_context';
import {
  updateCurrentWriteIndices,
  generateNamespaceTemplateName,
  generateTemplateName,
  generateNamespaceTemplateIndexPattern,
  getNamespaceTemplatePriority,
} from '../elasticsearch/template/template';
import { isUserSettingsTemplate } from '../elasticsearch/template/utils';
import { deleteComponentTemplates } from '../elasticsearch/template/remove';
import {
  getRegistryDataStreamAssetBaseName,
  isLogsdbDataStream,
} from '../../../../common/services';
import { MAX_CONCURRENT_COMPONENT_TEMPLATES } from '../../../constants';
import { throwIfAborted } from '../../../tasks/utils';
import type { PackageInfo } from '../../../../common/types';

import { updateEsAssetReferences } from './es_assets_reference';
import { getInstalledPackageWithAssets, getInstallation } from './get';
import { handleIlmSettingsRestoreAfterPackageInstall } from './namespace_ilm_settings';
import {
  isOtelDataStream,
  fetchIndexTemplate,
  checkNamespaceConflict,
  type NamespaceConflictWarning,
} from './namespace_template_utils';

/**
 * Returns true if namespace-level customization is opted in for `namespace` on
 * the installed `packageName`. Reads the Installation saved object's
 * `namespace_customization_enabled_for` list.
 */
export async function isNamespaceCustomizationEnabledForPackage(
  soClient: SavedObjectsClientContract,
  packageName: string,
  namespace: string
): Promise<boolean> {
  const installation = await getInstallation({
    savedObjectsClient: soClient,
    pkgName: packageName,
  });
  return !!installation?.namespace_customization_enabled_for?.includes(namespace);
}

/**
 * Inserts `<namespace>@custom` into a `composed_of` array at the correct position:
 *   - after the last package-level `@custom` (e.g. `system@custom`, no hyphen before `@custom`)
 *   - before the dataset-level `@custom` (e.g. `logs-system.application@custom`)
 *
 * If `<namespace>@custom` is already present, the array is returned unchanged.
 * This includes the case where a namespace name matches a package name (e.g.
 * namespace "nginx" for package "nginx") — the existing `nginx@custom` entry
 * already serves both the package-level and namespace-level roles, so no
 * duplicate is inserted.
 *
 * Used when building the `composed_of` for a namespace-scoped index template.
 */
export function insertNamespaceCustomTemplate(
  composedOf: string[],
  namespace: string,
  templateName: string
): string[] {
  const namespaceEntry = `${namespace}@custom`;
  if (composedOf.includes(namespaceEntry)) {
    return composedOf;
  }

  const datasetEntry = `${templateName}@custom`;
  // Package-level @custom: name contains no hyphen before `@custom`
  // e.g. "system@custom" matches, "logs@custom" matches
  // but "logs-system.application@custom" does NOT
  const isPackageLevelCustom = (name: string): boolean =>
    name.endsWith('@custom') && !name.slice(0, -7).includes('-');

  let insertAt: number;
  const datasetIdx = composedOf.indexOf(datasetEntry);

  if (datasetIdx !== -1) {
    // Insert immediately before the dataset-level entry
    insertAt = datasetIdx;
  } else {
    // Find the last package-level @custom entry and insert after it
    let lastPkgCustomIdx = -1;
    for (let i = 0; i < composedOf.length; i++) {
      if (isPackageLevelCustom(composedOf[i])) {
        lastPkgCustomIdx = i;
      }
    }
    insertAt = lastPkgCustomIdx !== -1 ? lastPkgCustomIdx + 1 : composedOf.length;
  }

  const result = [...composedOf];
  result.splice(insertAt, 0, namespaceEntry);
  return result;
}

/**
 * Builds a namespace-scoped index template from a base template.
 * The namespace template has a more specific index pattern, higher priority,
 * and includes `<namespace>@custom` in its `composed_of`.
 */
function buildNamespaceTemplate({
  baseTemplate,
  dataStream,
  namespace,
  templateName,
  isOtelInputType,
}: {
  baseTemplate: IndexTemplate;
  dataStream: RegistryDataStream;
  namespace: string;
  templateName: string;
  isOtelInputType?: boolean;
}): { name: string; template: IndexTemplate } {
  const nsTemplateName = generateNamespaceTemplateName(templateName, namespace);
  const nsIndexPattern = generateNamespaceTemplateIndexPattern(
    dataStream,
    namespace,
    isOtelInputType
  );
  const nsPriority = getNamespaceTemplatePriority(dataStream);

  const composedOf = insertNamespaceCustomTemplate(
    [...(baseTemplate.composed_of ?? [])],
    namespace,
    generateTemplateName(dataStream)
  );

  const ignoreMissing = composedOf.filter(isUserSettingsTemplate);

  const nsTemplate: IndexTemplate = {
    ...baseTemplate,
    index_patterns: [nsIndexPattern],
    priority: nsPriority,
    composed_of: composedOf,
    ignore_missing_component_templates: ignoreMissing,
  };

  return { name: nsTemplateName, template: nsTemplate };
}

/**
 * Creates namespace-scoped index templates for every `(dataStream, namespace)` pair
 * and tracks them in `installed_es`. Returns the created template names.
 *
 * Strict restores propagate rejected logs templates unless a same-priority template
 * prevents creation and there is no existing namespace template to leave stale.
 */
async function createNamespaceTemplatesForPackage({
  soClient,
  esClient,
  packageName,
  packageInfo,
  dataStreams,
  namespaces,
  logContext,
  signal,
  strict = false,
  columnarChange = false,
  skipDataStreamRollover,
}: {
  soClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  packageName: string;
  packageInfo: Pick<PackageInfo, 'policy_templates'>;
  dataStreams: RegistryDataStream[];
  namespaces: string[];
  logContext: string;
  signal?: AbortSignal;
  strict?: boolean;
  columnarChange?: boolean;
  skipDataStreamRollover?: boolean;
}): Promise<string[]> {
  if (dataStreams.length === 0 || namespaces.length === 0) {
    return [];
  }
  const logger = appContextService.getLogger();
  const updatedIndexTemplates: IndexTemplateEntry[] = [];
  // With `strict`, the first error is held until every data stream has stopped writing. pMap
  // rejects at once while the other data streams keep running, so a template built from a base
  // read before the caller's rollback could otherwise be written after it.
  let strictFailure: { error: unknown } | undefined;

  const createForDataStream = async (dataStream: RegistryDataStream) => {
    if (signal) throwIfAborted(signal);
    const isOtelInputType = isOtelDataStream(dataStream, packageInfo);
    const templateName = getRegistryDataStreamAssetBaseName(dataStream, isOtelInputType);
    // OTel patterns and namespace assets have a suffix. The base template uses the dataset ID.
    const baseTemplateName = generateTemplateName(dataStream);
    const baseTemplate = await fetchIndexTemplate(esClient, baseTemplateName, logContext, signal);
    if (!baseTemplate) {
      if (strict && isLogsdbDataStream(dataStream)) {
        throw new Error(`Missing base index template ${baseTemplateName} during namespace restore`);
      }
      return;
    }

    for (const namespace of namespaces) {
      if (strictFailure) return;
      const { name: nsName, template: nsTemplate } = buildNamespaceTemplate({
        baseTemplate,
        dataStream,
        namespace,
        templateName,
        isOtelInputType,
      });

      try {
        await esClient.indices.putIndexTemplate({ name: nsName, ...nsTemplate }, { signal });
        updatedIndexTemplates.push({ templateName: nsName, indexTemplate: nsTemplate });
      } catch (err) {
        if (
          !isResponseError(err) ||
          err.statusCode !== 400 ||
          err.body?.error?.type !== 'illegal_argument_exception'
        ) {
          throw err;
        }

        const reason = err.body.error.reason;
        if (strict && isLogsdbDataStream(dataStream)) {
          // Elasticsearch uses the same error type for invalid mappings and priority
          // conflicts. Only a blocked creation is safe to skip. A failed replacement
          // can leave a higher-priority namespace template on the previous index mode.
          const blockedBySamePriority =
            typeof reason === 'string' &&
            reason.startsWith(`index template [${nsName}] has index patterns `) &&
            reason.includes(`that have the same priority [${nsTemplate.priority}]`);
          if (
            !blockedBySamePriority ||
            (await fetchIndexTemplate(esClient, nsName, logContext, signal))
          ) {
            throw err;
          }
        }

        logger.warn(
          `[${logContext}] Skipping namespace template "${nsName}": ${
            reason ?? 'illegal_argument_exception'
          }. Check the pre-flight conflict warning for this namespace.`
        );
      }
    }
  };

  await pMap(
    dataStreams,
    async (dataStream) => {
      if (!strict) return createForDataStream(dataStream);
      if (strictFailure) return;
      try {
        await createForDataStream(dataStream);
      } catch (error) {
        strictFailure ??= { error };
      }
    },
    { concurrency: MAX_CONCURRENT_COMPONENT_TEMPLATES }
  );
  if (strictFailure) {
    throw strictFailure.error;
  }

  if (updatedIndexTemplates.length === 0) {
    return [];
  }

  if (signal) throwIfAborted(signal);
  // The old namespace template can mask a mode reset during the base update.
  // Reconcile after Elasticsearch has installed the new winning template.
  // A columnar change reconciles the winning templates after restoring their ILM components.
  if (!columnarChange) {
    await updateCurrentWriteIndices(esClient, logger, updatedIndexTemplates, {
      signal,
      rolloverOnIndexModeReset: true,
      skipDataStreamRollover,
    });
  }

  const freshInstallation = await getInstallation({
    savedObjectsClient: soClient,
    pkgName: packageName,
    ...((columnarChange || strict) && { failOnUnexpectedError: true }),
  });
  const assetsToAdd = updatedIndexTemplates.map(({ templateName }) => ({
    id: templateName,
    type: ElasticsearchAssetType.indexTemplate,
  }));
  await updateEsAssetReferences(soClient, packageName, freshInstallation?.installed_es ?? [], {
    assetsToAdd,
  });

  return updatedIndexTemplates.map(({ templateName }) => templateName);
}

/**
 * Deletes namespace-scoped index templates for the given `(dataStream, namespace)`
 * pairs and removes them from `installed_es`. Returns the deleted template names.
 */
async function deleteNamespaceTemplatesForPackage({
  soClient,
  esClient,
  packageName,
  packageInfo,
  dataStreams,
  namespaces,
  logContext,
  signal,
}: {
  soClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  packageName: string;
  packageInfo: Pick<PackageInfo, 'policy_templates'>;
  dataStreams: RegistryDataStream[];
  namespaces: string[];
  logContext: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (dataStreams.length === 0 || namespaces.length === 0) {
    return [];
  }
  const logger = appContextService.getLogger();
  const deleted: string[] = [];

  await pMap(
    dataStreams,
    async (dataStream) => {
      if (signal) throwIfAborted(signal);
      const templateName = getRegistryDataStreamAssetBaseName(
        dataStream,
        isOtelDataStream(dataStream, packageInfo)
      );
      for (const namespace of namespaces) {
        const nsName = generateNamespaceTemplateName(templateName, namespace);
        try {
          await esClient.indices.deleteIndexTemplate({ name: nsName }, { ignore: [404], signal });
          deleted.push(nsName);
        } catch (err: unknown) {
          logger.warn(
            `[${logContext}] Failed to delete namespace template ${nsName}: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }
    },
    { concurrency: MAX_CONCURRENT_COMPONENT_TEMPLATES }
  );

  if (deleted.length === 0) {
    return [];
  }

  const freshInstallation = await getInstallation({
    savedObjectsClient: soClient,
    pkgName: packageName,
  });

  // Also delete the Fleet-managed ILM component templates that share these names, but only the
  // ones Fleet actually tracks in installed_es. The ILM component template shares its name with
  // the namespace index template, and a component template of the same name could have been
  // created by a user or another system — deleting purely by derived name would remove those too.
  const trackedComponentTemplates = new Set(
    (freshInstallation?.installed_es ?? [])
      .filter((asset) => asset.type === ElasticsearchAssetType.componentTemplate)
      .map((asset) => asset.id)
  );
  const componentTemplatesToDelete = deleted.filter((name) => trackedComponentTemplates.has(name));
  if (componentTemplatesToDelete.length > 0) {
    await deleteComponentTemplates(esClient, componentTemplatesToDelete);
  }

  const assetsToRemove = [
    ...deleted.map((id) => ({ id, type: ElasticsearchAssetType.indexTemplate })),
    ...componentTemplatesToDelete.map((id) => ({
      id,
      type: ElasticsearchAssetType.componentTemplate,
    })),
  ];
  await updateEsAssetReferences(soClient, packageName, freshInstallation?.installed_es ?? [], {
    assetsToRemove,
  });

  return deleted;
}

// ---------------------------------------------------------------------------
// Package reinstall/upgrade hook
// ---------------------------------------------------------------------------

/**
 * After a package is (re)installed, rebuild the namespace-scoped index templates for
 * every namespace currently opted-in on the package (via
 * `Installation.namespace_customization_enabled_for`). Called from the state machine's
 * final step so namespace templates survive reinstalls and upgrades.
 *
 * On first install the opt-in list is empty, so this is a no-op.
 *
 * Strict restores fail if an existing logs namespace template cannot be updated.
 */
export async function handleNamespaceTemplateRestoreAfterPackageInstall({
  soClient,
  esClient,
  packageName,
  packageInfo,
  dataStreams,
  signal,
  strict = false,
  columnarChange = false,
  skipDataStreamRollover,
}: {
  soClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  packageName: string;
  packageInfo: Pick<PackageInfo, 'policy_templates'>;
  dataStreams: RegistryDataStream[];
  signal?: AbortSignal;
  strict?: boolean;
  columnarChange?: boolean;
  skipDataStreamRollover?: boolean;
}) {
  if (dataStreams.length === 0) {
    return;
  }

  const installation = await getInstallation({
    savedObjectsClient: soClient,
    pkgName: packageName,
    ...((columnarChange || strict) && { failOnUnexpectedError: true }),
  });
  const namespaces = installation?.namespace_customization_enabled_for ?? [];
  if (namespaces.length === 0) {
    return;
  }

  await createNamespaceTemplatesForPackage({
    soClient,
    esClient,
    packageName,
    packageInfo,
    dataStreams,
    namespaces,
    logContext: 'handleNamespaceTemplateRestoreAfterPackageInstall',
    strict,
    signal,
    columnarChange,
    skipDataStreamRollover,
  });

  await handleIlmSettingsRestoreAfterPackageInstall({
    soClient,
    esClient,
    packageName,
    signal,
    columnarStreams: columnarChange ? dataStreams : undefined,
    strict,
  });
}

// ---------------------------------------------------------------------------
// syncNamespaceTemplates — opt-in driven, per-package
// ---------------------------------------------------------------------------

export interface SyncNamespaceTemplatesSummary {
  packageName: string;
  created: string[]; // namespace names for which templates were created
  removed: string[]; // namespace names for which templates were deleted
  skipped: boolean;
}

/**
 * Creates or deletes namespace-scoped index templates for a single package, driven
 * by additions to and removals from `Installation.namespace_customization_enabled_for`.
 *
 * Called from the `fleet:sync_namespace_templates` task after the Installation SO's
 * opt-in list has been updated by the API handler.
 */
export async function syncNamespaceTemplates({
  soClient,
  esClient,
  packageName,
  addedNamespaces,
  removedNamespaces,
  signal,
}: {
  soClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  packageName: string;
  addedNamespaces: string[];
  removedNamespaces: string[];
  signal?: AbortSignal;
}): Promise<SyncNamespaceTemplatesSummary> {
  const summary: SyncNamespaceTemplatesSummary = {
    packageName,
    created: [],
    removed: [],
    skipped: false,
  };
  if (addedNamespaces.length === 0 && removedNamespaces.length === 0) {
    return summary;
  }

  const installedPkg = await getInstalledPackageWithAssets({
    savedObjectsClient: soClient,
    pkgName: packageName,
  });
  if (!installedPkg) {
    appContextService
      .getLogger()
      .debug(`[syncNamespaceTemplates] Package ${packageName} not installed, skipping`);
    summary.skipped = true;
    return summary;
  }

  const { packageInfo } = installedPkg;
  const dataStreams = packageInfo.data_streams ?? [];
  if (dataStreams.length === 0) {
    return summary;
  }

  if (addedNamespaces.length > 0) {
    if (signal) throwIfAborted(signal);
    const createdTemplates = await createNamespaceTemplatesForPackage({
      soClient,
      esClient,
      packageName,
      packageInfo,
      dataStreams,
      namespaces: addedNamespaces,
      logContext: 'syncNamespaceTemplates',
      signal,
    });
    if (createdTemplates.length > 0) {
      summary.created = addedNamespaces;
    }
  }

  if (removedNamespaces.length > 0) {
    if (signal) throwIfAborted(signal);
    const deletedTemplates = await deleteNamespaceTemplatesForPackage({
      soClient,
      esClient,
      packageName,
      packageInfo,
      dataStreams,
      namespaces: removedNamespaces,
      logContext: 'syncNamespaceTemplates',
      signal,
    });
    if (deletedTemplates.length > 0) {
      summary.removed = removedNamespaces;
    }
  }

  return summary;
}

// ---------------------------------------------------------------------------
// runNamespacePreflightCheck — synchronous pre-flight conflict detection
// ---------------------------------------------------------------------------

export type { NamespaceConflictWarning };

/**
 * Logs one `warn`-level line per detected namespace conflict. Shared by the single-package
 * and bulk-update handlers to avoid duplicating the formatting logic.
 */
export function logNamespaceConflictWarnings(
  logger: ReturnType<typeof appContextService.getLogger>,
  handlerName: string,
  warnings: NamespaceConflictWarning[]
): void {
  for (const w of warnings) {
    logger.warn(
      `[${handlerName}] Pre-existing index template conflict for data stream ` +
        `"${w.dataStreamName}" (namespace "${w.namespace}"): base template ` +
        `"${w.baseTemplateName}" is overridden. Conflicting templates: [${w.conflictingTemplates
          .map((t) => `${t.name} (priority ${t.priority}, ${t.conflictType})`)
          .join(', ')}]. Remove or adjust the priority of the conflicting template, ` +
        `then opt the namespace out and back in to retry.`
    );
  }
}

/**
 * Checks all data streams of a package against the given namespaces for pre-existing
 * index template conflicts. Returns one `NamespaceConflictWarning` per conflicting
 * (dataStream, namespace) pair. Non-fatal: any error during an individual check is
 * debug-logged and that pair is skipped. Returns an empty array if the package is not
 * installed or has no data streams.
 *
 * Called synchronously in the opt-in API handler before the sync task is enqueued, so
 * conflicts can be returned in the API response and logged as warnings at request time.
 */
export async function runNamespacePreflightCheck({
  esClient,
  soClient,
  packageName,
  namespaces,
}: {
  esClient: ElasticsearchClient;
  soClient: SavedObjectsClientContract;
  packageName: string;
  namespaces: string[];
}): Promise<NamespaceConflictWarning[]> {
  if (namespaces.length === 0) return [];

  const installedPkg = await getInstalledPackageWithAssets({
    savedObjectsClient: soClient,
    pkgName: packageName,
  });
  if (!installedPkg) return [];

  const { packageInfo } = installedPkg;
  const dataStreams = packageInfo.data_streams ?? [];
  if (dataStreams.length === 0) return [];

  const logger = appContextService.getLogger();

  // Fetch the full index template list once so each (dataStream × namespace) pair
  // can filter it locally instead of issuing a separate GET /_index_template per pair.
  let allTemplates: Awaited<
    ReturnType<typeof esClient.indices.getIndexTemplate>
  >['index_templates'] = [];
  try {
    const { index_templates } = await esClient.indices.getIndexTemplate({});
    allTemplates = index_templates;
  } catch {
    logger.debug(
      '[runNamespacePreflightCheck] could not fetch index template list for conflict check'
    );
  }

  const conflicts: NamespaceConflictWarning[] = [];

  await pMap(
    dataStreams,
    async (dataStream) => {
      const isOtelInputType = isOtelDataStream(dataStream, packageInfo);
      const templateName = getRegistryDataStreamAssetBaseName(dataStream, isOtelInputType);

      for (const namespace of namespaces) {
        const nsTemplateName = generateNamespaceTemplateName(templateName, namespace);
        const indexName = generateNamespaceTemplateIndexPattern(
          dataStream,
          namespace,
          isOtelInputType
        );

        const conflict = await checkNamespaceConflict({
          esClient,
          dataStream,
          indexName,
          baseTemplateName: generateTemplateName(dataStream),
          nsTemplateName,
          namespace,
          logger,
          logContext: 'runNamespacePreflightCheck',
          allTemplates,
        });

        if (conflict) {
          conflicts.push(conflict);
        }
      }
    },
    { concurrency: MAX_CONCURRENT_COMPONENT_TEMPLATES }
  );

  return conflicts;
}

/**
 * Convenience wrapper: runs the namespace pre-flight check, logs any detected warnings,
 * and returns them. Errors are caught and debug-logged so callers are never blocked
 * (fail-open). Returns an empty array when there are no conflicts or the check fails.
 */
export async function runAndLogNamespacePreflightCheck({
  esClient,
  soClient,
  packageName,
  namespaces,
  handlerName,
}: {
  esClient: ElasticsearchClient;
  soClient: SavedObjectsClientContract;
  packageName: string;
  namespaces: string[];
  handlerName: string;
}): Promise<NamespaceConflictWarning[]> {
  try {
    const detected = await runNamespacePreflightCheck({
      esClient,
      soClient,
      packageName,
      namespaces,
    });
    if (detected.length > 0) {
      logNamespaceConflictWarnings(appContextService.getLogger(), handlerName, detected);
    }
    return detected;
  } catch (err) {
    appContextService
      .getLogger()
      .debug(
        `[${handlerName}] Pre-flight check failed for ${packageName}: ${(err as Error).message}`
      );
    return [];
  }
}
