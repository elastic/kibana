/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import {
  SIEM_RULE_MIGRATION_RESOURCES_PATH,
  SIEM_RULE_MIGRATION_RULES_ENHANCE_PATH,
} from '../../../../../../common/siem_migrations/constants';
import type { SiemMigrationResourceData } from '../../../../../../common/siem_migrations/model/common.gen';
import { convertSentinelWatchlistToResource } from '../../../../../../common/siem_migrations/parsers/sentinel/watchlist';
import { convertQradarReferenceSetToLookup } from '../../../../../../common/siem_migrations/parsers/qradar/reference_set';
import type { SelfClient, SelfClientResponse } from '../../../../../common/self_client/self_client';
import type { ResourceFileKind } from '../../common/chat_create';
import { INVALID_JSON_ERROR_MESSAGE } from '../../common/file_errors';
import { routeErrorMessage } from '../../common/tool_results';
import { withMigrationId } from './read_missing_resources';

// Same batch size as the UI's CREATE_MIGRATION_BODY_BATCH_SIZE, which lives in public code; keep
// the two in sync.
const RESOURCES_BATCH_SIZE = 50;

export interface ResourceFileInput {
  attachmentId: string;
  fileName: string;
  kind: ResourceFileKind;
  content: string;
}

export type ResourceFileResult =
  | {
      status: 'added';
      kind: ResourceFileKind;
      resource_name?: string;
      matched_missing?: boolean;
      empty?: boolean;
    }
  | { status: 'failed'; kind: ResourceFileKind; error: string };

const resourcesRouteError = (response: SelfClientResponse & { ok: false }): string =>
  `${routeErrorMessage(response)}${
    response.status === 413
      ? ' These files together exceed the 25 MB the resources endpoint accepts per request; upload them in smaller groups.'
      : ''
  }`;

const enhanceRouteError = (response: SelfClientResponse & { ok: false }): string =>
  `${routeErrorMessage(response)}${
    response.status === 413
      ? ' The MITRE mappings file is larger than the request size the enhance endpoint accepts (server.maxPayload).'
      : ''
  }`;

/**
 * Replays the UI's resource upload (rule_migrations_service.ts): converts every file first, then
 * sends all converted watchlists and reference sets to POST /resources as one array, in batches
 * of RESOURCES_BATCH_SIZE. Each MITRE mappings file is its own POST /enhance.
 *
 * Returns one result per input file, in input order.
 */
export const addRuleMigrationResources = async ({
  callSelfClient,
  request,
  migrationId,
  files,
  missingNames,
}: {
  callSelfClient: SelfClient;
  request: KibanaRequest;
  migrationId: string;
  files: readonly ResourceFileInput[];
  missingNames: ReadonlySet<string> | undefined;
}): Promise<ResourceFileResult[]> => {
  const results: ResourceFileResult[] = new Array(files.length);
  const pending: Array<{ index: number; resource: SiemMigrationResourceData }> = [];
  const seenNames = new Set<string>();

  // 1. Convert (pre-route failures are per file, like the UI's per-file parse errors).
  for (const [index, { kind, fileName, content }] of files.entries()) {
    if (kind !== 'mitre_mappings') {
      // Like the UI upload, fall back to the file name without its extension.
      const fallbackName = fileName.replace(/\.[^/.]+$/, '').trim();
      try {
        const resource =
          kind === 'watchlist'
            ? convertSentinelWatchlistToResource({ fileContent: content, fallbackName })
            : convertQradarReferenceSetToLookup({ fileContent: content, fallbackName });
        if (seenNames.has(resource.name)) {
          // A migration stores one resource per type and name (lookups keep the first upload,
          // watchlists the last), so a second file with this name would be lost. Report it as
          // failed instead of "added".
          results[index] = {
            status: 'failed',
            kind,
            error: `Another file in this upload is also named "${resource.name}"; only the first is used.`,
          };
        } else {
          seenNames.add(resource.name);
          pending.push({ index, resource });
        }
      } catch (e) {
        results[index] = {
          status: 'failed',
          kind,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }
  }

  // 2. One array to POST /resources, batched like the UI. A failed batch fails all its files.
  for (let i = 0; i < pending.length; i += RESOURCES_BATCH_SIZE) {
    const batch = pending.slice(i, i + RESOURCES_BATCH_SIZE);
    const res = await callSelfClient(
      request,
      withMigrationId(SIEM_RULE_MIGRATION_RESOURCES_PATH, migrationId),
      { method: 'POST', body: batch.map(({ resource }) => resource) }
    );
    for (const { index, resource } of batch) {
      const { kind } = files[index];
      results[index] = res.ok
        ? {
            status: 'added',
            kind,
            resource_name: resource.name,
            matched_missing: missingNames ? missingNames.has(resource.name) : undefined,
            empty: kind === 'reference_set' ? resource.content === '' : undefined,
          }
        : { status: 'failed', kind, error: resourcesRouteError(res) };
    }
  }

  // 3. MITRE mappings: one POST /enhance per file (different route).
  for (const [index, { kind, content }] of files.entries()) {
    if (kind === 'mitre_mappings') {
      results[index] = await addMitreMappings({ callSelfClient, request, migrationId, content });
    }
  }
  return results;
};

const addMitreMappings = async ({
  callSelfClient,
  request,
  migrationId,
  content,
}: {
  callSelfClient: SelfClient;
  request: KibanaRequest;
  migrationId: string;
  content: string;
}): Promise<ResourceFileResult> => {
  const kind = 'mitre_mappings';
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return { status: 'failed', kind, error: INVALID_JSON_ERROR_MESSAGE };
  }
  const res = await callSelfClient(
    request,
    withMigrationId(SIEM_RULE_MIGRATION_RULES_ENHANCE_PATH, migrationId),
    { method: 'POST', body: { vendor: 'qradar', type: 'mitre', data } }
  );
  return res.ok
    ? { status: 'added', kind }
    : { status: 'failed', kind, error: enhanceRouteError(res) };
};
