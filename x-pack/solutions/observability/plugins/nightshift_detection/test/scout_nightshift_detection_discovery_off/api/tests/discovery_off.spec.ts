/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  apiTest,
  COMMON_HEADERS,
  RULES_PATH,
} from '../../../scout_nightshift_detection/api/fixtures';

// Temporary, like the Discovery handover it checks: goes away with the legacy Significant Events
// cleanup.

const SOURCES_PATH = 'internal/nightshift/sources';
const QUERIES_PATH = 'internal/significant_events/queries';
const SCHEDULED_DISCOVERY_PATH =
  'internal/streams/_significant_events/scheduled_discovery/settings';
// Discovery's per-space scheduled workflows, which a space's first source turns on while Discovery is on.
const SCHEDULED_WORKFLOW_PATHS = [
  'api/workflows/workflow/system-significant-events-scheduled-detection-default',
  'api/workflows/workflow/system-significant-events-scheduled-review-default',
];
const PUBLIC_API_VERSION = { 'elastic-api-version': '2023-10-31' } as const;
const INTERNAL_API_VERSION = { 'elastic-api-version': '1' } as const;
/** Creating a source runs its query, so the index it reads must exist. */
const SOURCE_INDEX = 'nightshift-detection-scout-discovery-off';
const QUERY_ID = 'discovery-off-errors';
/** Ownership tag Discovery puts on the rules it creates for a source's knowledge indicator queries. */
const SOURCE_RULE_TAG_PREFIX = 'nightshift:source:';

interface RuleSummary {
  id: string;
  enabled: boolean;
  metadata: { tags?: string[] };
}

/** Each scheduled Discovery workflow of the default space that exists and is on. */
const listEnabledScheduledWorkflows = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<string[]> => {
  const enabled: string[] = [];
  for (const path of SCHEDULED_WORKFLOW_PATHS) {
    const response = await apiClient.get(path, {
      headers: { ...headers, ...PUBLIC_API_VERSION },
      responseType: 'json',
    });
    // 404: never installed, which is what a space Discovery never ran in looks like.
    expect([200, 404]).toContain(response.statusCode);
    if (response.statusCode === 200 && response.body.enabled === true) {
      enabled.push(path);
    }
  }

  return enabled;
};

apiTest.describe(
  'Discovery off, detection engine set up',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let cookieHeader: Record<string, string>;
    let sourceId: string | undefined;

    // The global setup turns nightshift.enabled on. Nothing here turns it off: that pauses the
    // space, which would refuse the next local run's writes.
    apiTest.beforeAll(async ({ samlAuth, esClient }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await esClient.indices.create({
        index: SOURCE_INDEX,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            message: { type: 'text' },
            'log.level': { type: 'keyword' },
          },
        },
      });
    });

    apiTest.afterAll(async ({ apiClient, esClient }) => {
      const headers = { ...COMMON_HEADERS, ...cookieHeader };
      // Nested, so a failure of one step still lets the later ones run.
      try {
        if (sourceId) {
          await apiClient.delete(`${QUERIES_PATH}/${QUERY_ID}`, {
            headers: { ...headers, ...INTERNAL_API_VERSION },
          });
          await apiClient.delete(`${SOURCES_PATH}/${sourceId}`, { headers });
        }
      } finally {
        await esClient.indices.delete({ index: SOURCE_INDEX, ignore_unavailable: true });
      }
    });

    apiTest(
      'a new source and a watched knowledge indicator query turn on no Discovery workflow and no rule',
      async ({ apiClient }) => {
        const headers = { ...COMMON_HEADERS, ...cookieHeader };

        // The create waits for the source change listeners, scheduled discovery's included.
        const source = await apiClient.post(SOURCES_PATH, {
          headers,
          responseType: 'json',
          body: { title: 'Discovery off', esql: `FROM ${SOURCE_INDEX}` },
        });
        expect(source).toHaveStatusCode(200);
        sourceId = source.body.source.id;
        const viewName: string = source.body.source.view_name;

        expect(await listEnabledScheduledWorkflows(apiClient, headers)).toStrictEqual([]);

        // Nor can anyone turn scheduled discovery on by hand.
        const turnOn = await apiClient.put(SCHEDULED_DISCOVERY_PATH, {
          headers: { ...headers, ...INTERNAL_API_VERSION },
          body: { scheduledDiscovery: { enabled: true } },
          responseType: 'json',
        });
        expect(turnOn).toHaveStatusCode(403);
        expect(await listEnabledScheduledWorkflows(apiClient, headers)).toStrictEqual([]);

        // A filter-only query above the severity threshold: Discovery would back it with a rule, and
        // the engine's Known failures strategy watches it instead.
        const query = await apiClient.put(`${QUERIES_PATH}/${QUERY_ID}`, {
          headers: { ...headers, ...INTERNAL_API_VERSION },
          body: {
            title: 'Errors',
            description: 'Error logs',
            esql: { query: `FROM ${viewName} | WHERE log.level == "error"` },
            source_id: sourceId,
            severity_score: 80,
          },
          responseType: 'json',
        });
        expect(query).toHaveStatusCode(200);

        const rules = await apiClient.get(`${RULES_PATH}?per_page=100`, {
          headers: { ...headers, ...PUBLIC_API_VERSION },
          responseType: 'json',
        });
        expect(rules).toHaveStatusCode(200);
        const items: RuleSummary[] = rules.body.items;
        const enabledSourceRules = items
          .filter(({ enabled, metadata }) =>
            Boolean(enabled && metadata.tags?.some((tag) => tag.startsWith(SOURCE_RULE_TAG_PREFIX)))
          )
          .map(({ id }) => id);
        expect(enabledSourceRules).toStrictEqual([]);
      }
    );
  }
);
