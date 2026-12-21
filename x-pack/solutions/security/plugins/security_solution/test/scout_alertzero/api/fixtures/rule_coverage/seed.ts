/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import { pollFor, spaceUrl } from '../helpers';
import { expectStatus, type SpaceArgs } from '../review_harness';
import { GAP_INDICATOR_INDEX } from './common';

export const GAP_PROCESS_NAME = 'ncat';
const GAP_EVENT_COUNT = 2;
/** Errors ELSER returns until it can embed: while it downloads, then while its deployment starts. */
const ELSER_NOT_READY = [
  'Model download task is currently running',
  'not allocated to any nodes',
  'timed out',
  // On a fresh stack the model's own index can still be starting.
  'no_shard_available_action_exception',
];
export const ELSER_DOWNLOAD_TIMEOUT_MS = 300_000;

export const gapIndicatorId = (name: string): string => `${name}-gap`;

/** Matches `logs-*-*`, so it gets ECS mappings and the worker can read it for the backtest. */
export const gapEventsIndex = (name: string): string => `logs-${name}-events`;

/** The review marks the gap processed through Context Engine, which is off by default. */
export const enableContextEngineInSpace = async ({
  apiClient,
  headers,
  spaceId,
}: SpaceArgs): Promise<void> => {
  const response = await apiClient.post(spaceUrl('internal/kibana/settings', spaceId), {
    headers: { ...headers, 'kbn-xsrf': 'true' },
    responseType: 'json',
    body: { changes: { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true } },
  });
  expectStatus('Turn on Context Engine in the space', response);
};

export interface CoveringRule {
  ruleId: string;
  ruleName: string;
}

/** The rule seeded under `name` that covers its gap. Known before seeding, so a verdict can name it. */
export const coveringRule = (name: string): CoveringRule => ({
  ruleId: `${name}-covering-rule`,
  ruleName: `${name}-covering-rule`,
});

/** Installs a query rule that detects the gap seeded under `name`, enabled or not. */
export const seedCoveringRule = async ({
  apiClient,
  headers,
  spaceId,
  name,
  enabled,
}: SpaceArgs & { name: string; enabled: boolean }): Promise<void> => {
  const { ruleId, ruleName } = coveringRule(name);
  const created = await createDetectionsApi(apiClient).createRule(
    {
      body: {
        rule_id: ruleId,
        name: ruleName,
        description: `Detects ${GAP_PROCESS_NAME} processes.`,
        type: 'query',
        language: 'kuery',
        query: `process.name: "${GAP_PROCESS_NAME}"`,
        index: [gapEventsIndex(name)],
        severity: 'medium',
        risk_score: 47,
        interval: '5m',
        from: 'now-6m',
        enabled,
      },
    },
    { headers, kibanaSpace: spaceId }
  );
  expectStatus(`Create rule ${ruleName}`, created);
};

/** Edits the covering rule, so a proposal made for its earlier revision is stale. */
export const editCoveringRule = async (
  { apiClient, headers, spaceId }: SpaceArgs,
  { ruleId }: CoveringRule
): Promise<void> => {
  const patched = await createDetectionsApi(apiClient).patchRule(
    { body: { rule_id: ruleId, description: 'Edited while the proposal waits.' } },
    { headers, kibanaSpace: spaceId }
  );
  expectStatus(`Edit rule ${ruleId}`, patched);
};

/** Deletes the covering rule. */
export const deleteCoveringRule = async (
  { apiClient, headers, spaceId }: SpaceArgs,
  { ruleId }: CoveringRule
): Promise<void> => {
  const deleted = await createDetectionsApi(apiClient).deleteRule(
    { query: { rule_id: ruleId } },
    { headers, kibanaSpace: spaceId }
  );
  expectStatus(`Delete rule ${ruleId}`, deleted);
};

/** Writes a pending coverage gap for the space, as Hunt Watch does, and the events behind it. */
export const seedCoverageGap = async ({
  esClient,
  spaceId,
  name,
}: {
  esClient: EsClient;
  spaceId: string;
  name: string;
}): Promise<{ indicatorId: string; eventsIndex: string }> => {
  const indicatorId = gapIndicatorId(name);
  const eventsIndex = gapEventsIndex(name);

  const eventsBulk = await esClient.bulk({
    index: eventsIndex,
    refresh: 'wait_for',
    operations: Array.from({ length: GAP_EVENT_COUNT }, (_, i) => [
      { create: {} },
      {
        '@timestamp': new Date(Date.now() - (i + 1) * 60_000).toISOString(),
        'event.kind': 'event',
        'event.category': ['process'],
        'event.type': ['start'],
        'host.name': `db-${i}`,
        'user.name': `svc_${i}`,
        'process.name': GAP_PROCESS_NAME,
      },
    ]).flat(),
  });
  if (eventsBulk.errors) {
    const failed = eventsBulk.items.filter((item) => item.create?.error).slice(0, 3);
    throw new Error(`Seeding the gap events failed: ${JSON.stringify(failed)}`);
  }

  // The fields the coverage sweep and review read, in the shape `write_coverage_kis.ts` writes.
  const now = new Date().toISOString();
  const writeIndicator = () =>
    esClient.index({
      index: GAP_INDICATOR_INDEX,
      id: indicatorId,
      refresh: 'wait_for',
      document: {
        '@timestamp': now,
        id: indicatorId,
        updated_at: now,
        type: 'security.coverage',
        title: `No rule detects ${GAP_PROCESS_NAME} reverse shells`,
        description: `Scout rule coverage review gap ${name}.`,
        content: `Hunt found ${GAP_PROCESS_NAME} opening outbound shells on database hosts. No rule alerts on it.`,
        tags: ['consumer:detection', 'status:pending', 'watch:hunt'],
        attributes: {
          status: 'pending',
          technique: 'T1059',
          watch_id: 'hunt',
          space_id: spaceId,
        },
      },
    });
  // On a fresh cluster ELSER rejects writes until it is downloaded and deployed. Other errors can
  // also read `timed out`, so a wait that runs out reports the last one it retried.
  let lastRetried = '';
  await pollFor(
    'ELSER to embed the gap indicator',
    async () => {
      try {
        await writeIndicator();
        return true;
      } catch (error) {
        if (!ELSER_NOT_READY.some((message) => String(error).includes(message))) {
          lastRetried = '';
          throw error;
        }
        lastRetried = String(error);
        return undefined;
      }
    },
    { timeoutMs: ELSER_DOWNLOAD_TIMEOUT_MS, intervalMs: 5_000 }
  ).catch((error: Error) => {
    throw lastRetried ? new Error(`${error.message}. Last retried error: ${lastRetried}`) : error;
  });
  return { indicatorId, eventsIndex };
};
