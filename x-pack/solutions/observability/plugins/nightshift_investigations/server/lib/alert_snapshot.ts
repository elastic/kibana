/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import Boom from '@hapi/boom';
import pMap from 'p-map';
import { esql } from '@elastic/esql';
import { isResponseError } from '@kbn/es-errors';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import {
  EPISODE_EVENTS_FIELDS,
  EVENTS_SERIES_ID_EVAL,
  addEpisodeSummaryStats,
  asTypedEsqlQuery,
  buildEpisodesDataRequest,
  rowsFromEsql,
  type EpisodeEventsEsqlRow,
} from '@kbn/alerting-v2-common-queries';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import {
  ALERT_EVALUATION_THRESHOLD,
  ALERT_EVALUATION_VALUE,
  ALERT_EVALUATION_VALUES,
  ALERT_FLAPPING,
  ALERT_GROUP,
  ALERT_GROUPING,
  ALERT_INDEX_PATTERN,
  ALERT_REASON,
  ALERT_RULE_CATEGORY,
  ALERT_RULE_NAME,
  ALERT_RULE_PARAMETERS,
  ALERT_RULE_TAGS,
  ALERT_RULE_TYPE_ID,
  ALERT_RULE_UUID,
  ALERT_START,
  ALERT_STATUS,
  ALERT_URL,
  ALERT_UUID,
  OBSERVABILITY_RULE_TYPE_IDS,
  SPACE_IDS,
  STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
  TIMESTAMP,
} from '@kbn/rule-data-utils';
import {
  alertSnapshotSchema,
  MAX_V2_ALERT_DATA_LENGTH,
  v2AlertSnapshotSchema,
  type InvestigationAlertSnapshot,
  type AlertSnapshot,
  type V2AlertSnapshot,
} from '../../common';

const INVESTIGABLE_RULE_TYPE_IDS = [
  ...OBSERVABILITY_RULE_TYPE_IDS,
  ...STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
];

export const parseAlertSnapshot = (alert: Record<string, unknown>): AlertSnapshot | undefined => {
  const value = alert[ALERT_EVALUATION_VALUES] ?? alert[ALERT_EVALUATION_VALUE];
  const threshold = alert[ALERT_EVALUATION_THRESHOLD];
  const result = alertSnapshotSchema.safeParse({
    id: alert[ALERT_UUID],
    rule_id: alert[ALERT_RULE_UUID],
    rule_name: alert[ALERT_RULE_NAME],
    rule_type_id: alert[ALERT_RULE_TYPE_ID],
    rule_category: alert[ALERT_RULE_CATEGORY],
    reason: alertSnapshotSchema.shape.reason.catch(undefined).parse(alert[ALERT_REASON]),
    status: alert[ALERT_STATUS],
    start: alert[ALERT_START] ?? alert[TIMESTAMP],
    timestamp: alertSnapshotSchema.shape.timestamp.catch(undefined).parse(alert[TIMESTAMP]),
    flapping: alertSnapshotSchema.shape.flapping.catch(undefined).parse(alert[ALERT_FLAPPING]),
    url: alertSnapshotSchema.shape.url.catch(undefined).parse(alert[ALERT_URL]),
    rule_tags: alertSnapshotSchema.shape.rule_tags.catch(undefined).parse(alert[ALERT_RULE_TAGS]),
    grouping: alertSnapshotSchema.shape.grouping.catch(undefined).parse(alert[ALERT_GROUPING]),
    group: alertSnapshotSchema.shape.group.catch(undefined).parse(alert[ALERT_GROUP]),
    evaluation: alertSnapshotSchema.shape.evaluation
      .catch(undefined)
      .parse(value !== undefined || threshold !== undefined ? { value, threshold } : undefined),
    rule_parameters: alertSnapshotSchema.shape.rule_parameters
      .catch(undefined)
      .parse(alert[ALERT_RULE_PARAMETERS]),
    index_pattern: alertSnapshotSchema.shape.index_pattern
      .catch(undefined)
      .parse(alert[ALERT_INDEX_PATTERN]),
  });

  return result.success ? result.data : undefined;
};

export interface EpisodeLookup {
  esClient: ElasticsearchClient;
  getRulesClient?: () => Promise<RulesClientApi>;
  spaceId: string;
}

/** Placeholder a classic snapshot records for an alert field the alert document lacks. */
export const UNKNOWN_ALERT_FIELD = 'unknown';

const buildClassicSnapshot = (alert: Record<string, unknown>): AlertSnapshot =>
  parseAlertSnapshot(alert) ??
  alertSnapshotSchema.parse({
    id: alert[ALERT_UUID],
    rule_id: alert[ALERT_RULE_UUID] ?? UNKNOWN_ALERT_FIELD,
    rule_name: alert[ALERT_RULE_NAME] ?? UNKNOWN_ALERT_FIELD,
    rule_type_id: alert[ALERT_RULE_TYPE_ID] ?? UNKNOWN_ALERT_FIELD,
    rule_category: alert[ALERT_RULE_CATEGORY] ?? UNKNOWN_ALERT_FIELD,
    status: alert[ALERT_STATUS] ?? UNKNOWN_ALERT_FIELD,
    start: alert[ALERT_START] ?? alert[TIMESTAMP],
  });

export const ALERT_ENRICHMENT_CONCURRENCY = 5;

export type EnrichAlertSnapshot = (
  snapshot: AlertSnapshot,
  alert: Record<string, unknown>
) => Promise<AlertSnapshot>;

const fetchClassicSnapshots = async (
  alertsClient: AlertsClient,
  alertIds: string[],
  enrich?: EnrichAlertSnapshot
): Promise<Map<string, AlertSnapshot>> => {
  const indices = (await alertsClient.getAuthorizedAlertsIndices(INVESTIGABLE_RULE_TYPE_IDS)) ?? [];
  if (!indices.length) {
    return new Map();
  }

  const {
    hits: { hits },
  } = await alertsClient.find({
    index: indices.join(','),
    query: { terms: { [ALERT_UUID]: alertIds } },
    size: alertIds.length,
  });
  const sources = hits.flatMap(({ _source: alert }) => (alert ? [{ ...alert }] : []));
  const entries = await pMap(
    sources,
    async (source) => {
      const snapshot = buildClassicSnapshot(source);
      return [
        String(source[ALERT_UUID]),
        enrich ? await enrich(snapshot, source) : snapshot,
      ] as const;
    },
    { concurrency: ALERT_ENRICHMENT_CONCURRENCY }
  );
  return new Map(entries);
};

export const fetchClassicAlertSourceAsInternalUser = async ({
  esClient,
  spaceId,
  alertId,
  ruleTypeId,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  alertId: string;
  ruleTypeId: string;
}): Promise<Record<string, unknown> | undefined> => {
  const {
    hits: { hits },
  } = await esClient.search<Record<string, unknown>>({
    index: '.alerts-*',
    expand_wildcards: ['open', 'hidden'],
    ignore_unavailable: true,
    allow_no_indices: true,
    size: 1,
    query: {
      bool: {
        filter: [
          { term: { [ALERT_UUID]: alertId } },
          { term: { [SPACE_IDS]: spaceId } },
          { term: { [ALERT_RULE_TYPE_ID]: ruleTypeId } },
        ],
      },
    },
  });
  return hits[0]?._source;
};

const fetchRuleNames = async (
  getRulesClient: EpisodeLookup['getRulesClient'],
  ruleIds: string[]
): Promise<Map<string, string>> => {
  if (!getRulesClient || !ruleIds.length) {
    return new Map();
  }
  const rulesClient = await getRulesClient();
  const rules = await Promise.all(
    ruleIds.map((id) =>
      rulesClient.getRule({ id }).catch((error) => {
        if (Boom.isBoom(error) && [403, 404].includes(error.output.statusCode)) return undefined;
        throw error;
      })
    )
  );
  return new Map(rules.flatMap((rule) => (rule ? [[rule.id, rule.metadata.name]] : [])));
};

const isEventsUnavailable = (error: unknown): boolean =>
  isResponseError(error) &&
  (error.statusCode === 403 ||
    error.statusCode === 404 ||
    (error.statusCode === 400 && /unknown index/i.test(error.message)));

const buildEpisodesSummaryQuery = (spaceId: string, episodeIds: string[]) => {
  const query = esql.from(ALERT_EVENTS_DATA_STREAM).where`space_id == ${spaceId}`
    .where`episode.id IN (${episodeIds.map((episodeId) => esql.str(episodeId))})`
    .where`type == "alert"`;
  addEpisodeSummaryStats(query);
  query.pipe(EVENTS_SERIES_ID_EVAL);
  return asTypedEsqlQuery<EpisodeEventsEsqlRow>(query.keep(...EPISODE_EVENTS_FIELDS));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldJsonLength = (key: string, value: unknown): number =>
  JSON.stringify(key).length + 1 + JSON.stringify(value).length;

export const truncateV2AlertData = (data: Record<string, unknown>): Record<string, unknown> => {
  const truncated = { ...data };
  const sizes = new Map<string, number>(
    Object.entries(data).map(([key, value]) => [key, fieldJsonLength(key, value)])
  );
  let fieldsTotal = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const jsonLength = () => 2 + fieldsTotal + Math.max(sizes.size - 1, 0);
  const setField = (key: string, value: unknown) => {
    const size = fieldJsonLength(key, value);
    fieldsTotal += size - (sizes.get(key) ?? 0);
    sizes.set(key, size);
    truncated[key] = value;
  };
  const largestOf = (keys: string[]): string | undefined =>
    keys.reduce<string | undefined>(
      (best, key) =>
        best === undefined || (sizes.get(key) ?? 0) > (sizes.get(best) ?? 0) ? key : best,
      undefined
    );

  const arrayKeys = Object.keys(data).filter((key) => Array.isArray(data[key]));
  while (jsonLength() > MAX_V2_ALERT_DATA_LENGTH) {
    const key = largestOf(
      arrayKeys.filter((arrayKey) => {
        const value = truncated[arrayKey];
        return Array.isArray(value) && value.length > 0;
      })
    );
    if (key === undefined) break;
    const original = data[key];
    const value = truncated[key];
    if (!Array.isArray(original) || !Array.isArray(value)) break;
    setField(key, value.slice(0, Math.floor(value.length / 2)));
    setField(`${key}_truncated`, original.length);
  }
  while (jsonLength() > MAX_V2_ALERT_DATA_LENGTH) {
    const key = largestOf([...sizes.keys()]);
    if (key === undefined) break;
    fieldsTotal -= sizes.get(key) ?? 0;
    sizes.delete(key);
    delete truncated[key];
  }
  return truncated;
};

const fetchV2Snapshots = async (
  { esClient, getRulesClient, spaceId }: EpisodeLookup,
  episodeIds: string[]
): Promise<Map<string, V2AlertSnapshot>> => {
  const summaryQuery = buildEpisodesSummaryQuery(spaceId, episodeIds);
  const { query: dataQuery, filter } = buildEpisodesDataRequest(spaceId, episodeIds);

  const [summaryResponse, dataResponse] = await Promise.all([
    esClient.esql.query({ query: summaryQuery.print('basic') }),
    esClient.esql.query({ query: dataQuery.print('basic'), filter }),
  ]).catch((error) => {
    if (isEventsUnavailable(error)) return [];
    throw error;
  });
  if (!summaryResponse || !dataResponse) {
    return new Map();
  }

  const episodes = rowsFromEsql(summaryQuery, summaryResponse as ESQLSearchResponse);
  const dataByEpisode = new Map(
    rowsFromEsql(dataQuery, dataResponse as ESQLSearchResponse).map((row) => [
      row['episode.id'],
      row.episode_data,
    ])
  );
  const ruleNames = await fetchRuleNames(getRulesClient, [
    ...new Set(episodes.flatMap((episode) => episode['rule.id'] ?? [])),
  ]);

  return new Map(
    episodes.flatMap((episode) => {
      const episodeData = dataByEpisode.get(episode['episode.id']);
      const rawData: unknown = episodeData ? JSON.parse(episodeData) : undefined;
      const data = v2AlertSnapshotSchema.shape.data
        .catch(undefined)
        .parse(isRecord(rawData) ? truncateV2AlertData(rawData) : rawData);
      const ruleId = episode['rule.id'] ?? undefined;
      const ruleName = ruleId
        ? ruleNames.get(ruleId)
        : v2AlertSnapshotSchema.shape.rule_name.catch(undefined).parse(data?.rule_name);
      const parsed = v2AlertSnapshotSchema.safeParse({
        alert_version: 'v2',
        id: episode['episode.id'],
        rule_id: ruleId,
        rule_name: ruleName,
        group_hash: episode.group_hash,
        status: episode['episode.status'],
        start: episode.first_timestamp,
        last_event_timestamp: episode.last_timestamp,
        severity: episode.severity ?? undefined,
        source: episode.source ?? undefined,
        data,
      });
      return parsed.success ? [[parsed.data.id, parsed.data] as const] : [];
    })
  );
};

export const fetchInvestigationAlertSnapshots = async ({
  alertsClient,
  alertIds,
  enrich,
  ...lookup
}: EpisodeLookup & {
  alertsClient: AlertsClient;
  alertIds: string[];
  enrich?: EnrichAlertSnapshot;
}): Promise<InvestigationAlertSnapshot[]> => {
  const ids = [...new Set(alertIds)];
  const classic = await fetchClassicSnapshots(alertsClient, ids, enrich);
  const unresolved = ids.filter((id) => !classic.has(id));
  const universal = unresolved.length
    ? await fetchV2Snapshots(lookup, unresolved)
    : new Map<string, V2AlertSnapshot>();

  const missing = unresolved.filter((id) => !universal.has(id));
  if (missing.length) {
    throw Boom.notFound(
      i18n.translate('xpack.nightshiftInvestigations.alerts.notFound', {
        defaultMessage: 'Alert with id {ids} not found',
        values: { ids: missing.join(', ') },
      })
    );
  }
  const resolved = new Map<string, InvestigationAlertSnapshot>([...classic, ...universal]);
  return ids.flatMap((id) => resolved.get(id) ?? []);
};
