/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { ALERTING_V2_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import { buildEpisodesQuery, PAGE_SIZE_ESQL_VARIABLE } from '@kbn/alerting-v2-common-queries';
import { esqlResultToRows } from '../../../common/esql_result_to_rows';
import type { ActiveAlert } from './use_active_alerts';

interface FindV2RulesResponse {
  items: Array<{ id: string; metadata: { name: string } }>;
}

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const fetchRuleNames = async (
  http: HttpStart,
  ruleIds: string[],
  signal?: AbortSignal
): Promise<Map<string, string>> => {
  if (!ruleIds.length) {
    return new Map();
  }
  const { items } = await http.get<FindV2RulesResponse>(ALERTING_V2_RULE_API_PATH, {
    query: {
      filter: ruleIds.map((id) => `id: "${id.replace(/"/g, '\\"')}"`).join(' or '),
      per_page: ruleIds.length,
    },
    signal,
  });
  return new Map(items.map(({ id, metadata }) => [id, metadata.name]));
};

/**
 * The most recent active alerting v2 episodes. Their `episode.id` is what an `alert`
 * investigation subject takes for a v2 alert (see `use_trigger_event_investigation.ts`).
 */
export const fetchActiveV2Alerts = async ({
  http,
  search,
  spaceId,
  pageSize,
  signal,
}: {
  http: HttpStart;
  search: DataPublicPluginStart['search'];
  spaceId: string;
  pageSize: number;
  signal?: AbortSignal;
}): Promise<ActiveAlert[]> => {
  const query = buildEpisodesQuery(
    spaceId,
    { sortField: '@timestamp', sortDirection: 'desc' },
    { status: [ALERT_EPISODE_STATUS.ACTIVE] }
  );

  const { rawResponse } = await search.esql(
    { query: query.print('basic'), params: [{ [PAGE_SIZE_ESQL_VARIABLE]: pageSize }] },
    { abortSignal: signal }
  );
  const rows = esqlResultToRows(rawResponse);

  const ruleIds = [...new Set(rows.flatMap((row) => asString(row['rule.id']) ?? []))];
  const ruleNames = await fetchRuleNames(http, ruleIds, signal).catch(
    () => new Map<string, string>()
  );

  return rows.flatMap((row) => {
    const id = asString(row['episode.id']);
    if (!id) {
      return [];
    }
    const ruleId = asString(row['rule.id']);
    return [
      {
        id,
        family: 'v2' as const,
        ruleName: ruleId ? ruleNames.get(ruleId) : undefined,
        reason: asString(row.reason),
        severity: asString(row.severity),
        startedAt: asString(row.triggered_at) ?? asString(row.first_timestamp),
      },
    ];
  });
};
