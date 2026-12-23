/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { ALERTING_V2_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import { ALERT_EPISODE_STATUS, type RuleKind } from '@kbn/alerting-v2-schemas';
import { buildEpisodesQuery, PAGE_SIZE_ESQL_VARIABLE } from '@kbn/alerting-v2-common-queries';
import { esqlResultToRows } from '../../../common/esql_result_to_rows';
import { getV2Grouping } from './active_alert_fields';
import type { ActiveAlert } from './use_active_alerts';

interface FindV2RulesResponse {
  items: Array<{
    id: string;
    kind?: RuleKind;
    metadata: { name: string };
    grouping?: { fields?: string[] };
  }>;
}

interface V2RuleInfo {
  name: string;
  kind?: RuleKind;
  groupingFields?: string[];
}

/**
 * How many episodes to read before dropping the detection engine's. The significant events
 * detection engine runs `signal` rules, which only store matches, yet their episodes show in the
 * episodes index. The episodes query cannot filter by rule kind, so this reads more than a page.
 * The rules API takes at most 100 ids per request, which is also the most distinct rules here.
 */
export const V2_EPISODES_SCAN_SIZE = 100;

const SIGNAL_RULE_KIND: RuleKind = 'signal';

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const fetchRules = async (
  http: HttpStart,
  ruleIds: string[],
  signal?: AbortSignal
): Promise<Map<string, V2RuleInfo>> => {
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
  return new Map(
    items.map(({ id, kind, metadata, grouping }) => [
      id,
      { name: metadata.name, kind, groupingFields: grouping?.fields },
    ])
  );
};

/**
 * The most recent active alerting v2 episodes of `alert` rules, newest first. `isTruncated` is
 * true when the scan was full, so more episodes may exist than were read. Their `episode.id` is what an `alert`
 * investigation subject takes for a v2 alert (see `use_trigger_event_investigation.ts`).
 */
export const fetchActiveV2Alerts = async ({
  http,
  search,
  spaceId,
  queryString,
  signal,
}: {
  http: HttpStart;
  search: DataPublicPluginStart['search'];
  spaceId: string;
  /** KQL from the search bar, translated to ES|QL the way the alerts page does. */
  queryString?: string;
  signal?: AbortSignal;
}): Promise<{ alerts: ActiveAlert[]; isTruncated: boolean }> => {
  const query = buildEpisodesQuery(
    spaceId,
    { sortField: '@timestamp', sortDirection: 'desc' },
    { status: [ALERT_EPISODE_STATUS.ACTIVE], queryString }
  );

  const { rawResponse } = await search.esql(
    { query: query.print('basic'), params: [{ [PAGE_SIZE_ESQL_VARIABLE]: V2_EPISODES_SCAN_SIZE }] },
    { abortSignal: signal }
  );
  const rows = esqlResultToRows(rawResponse);

  const ruleIds = [...new Set(rows.flatMap((row) => asString(row['rule.id']) ?? []))];
  const rules = await fetchRules(http, ruleIds, signal).catch(() => new Map<string, V2RuleInfo>());

  const alerts = rows.flatMap((row) => {
    const id = asString(row['episode.id']);
    if (!id) {
      return [];
    }
    const ruleId = asString(row['rule.id']);
    const rule = ruleId ? rules.get(ruleId) : undefined;
    // Detection engine output: signal rules, and the significant events it writes as episodes
    // (no rule id; they have their own homepage section).
    if (
      rule?.kind === SIGNAL_RULE_KIND ||
      asString(row.source) === SIGNIFICANT_EVENTS_ALERT_SOURCE
    ) {
      return [];
    }
    const startedAt = asString(row.triggered_at) ?? asString(row.first_timestamp);
    return [
      {
        id,
        family: 'v2' as const,
        ruleName: rule?.name,
        reason: asString(row.reason),
        severity: asString(row.severity),
        startedAt,
        grouping: getV2Grouping(rule?.groupingFields, row.episode_data),
        durationMs: typeof row.duration === 'number' ? row.duration : undefined,
      },
    ];
  });
  return { alerts, isTruncated: rows.length >= V2_EPISODES_SCAN_SIZE };
};
