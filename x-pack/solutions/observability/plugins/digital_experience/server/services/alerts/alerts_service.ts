/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound, serverUnavailable } from '@hapi/boom';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { AlertingServerStart, RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import { getBreachEsqlQuery, type RuleResponse } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';
import { escapeStringValue } from '@kbn/esql-utils';
import {
  alertServiceNameFromRule,
  alertTemplateIdFromTags,
  buildAlertAppTag,
  buildAlertGroupViewUrl,
  buildAlertRuleData,
  buildAlertSessionUrl,
  getAlertTemplateComparison,
  getAlertTemplateDefaults,
  isDigitalExperienceRule,
  isMobileAlertTemplate,
} from '../../../common/alert_templates';
import { REPLAY_INDEX } from '../../../common/otel_data';
import { SOURCE_SESSION_ID_FIELD } from '../../../common/otel_source_fields';
import {
  DEFAULT_ALERT_LOOKBACK,
  DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  MAX_ALERT_SAMPLE_SESSIONS,
  type ActiveAlertSummary,
  type ActiveAlertsResponse,
  type AlertPreviewRow,
  type AlertRulePreviewResponse,
  type AlertRuleSummary,
  type AlertRulesListResponse,
  type AlertRulesStatusResponse,
  type CreateAlertRuleInput,
  type DeleteAlertRuleResponse,
} from '../../../common/types/alerts';

const LIST_PAGE_SIZE = 100;
const MAX_LIST_PAGES = 10;
const PREVIEW_LIMIT = 25;
const ACTIVE_ALERTS_LIMIT = 200;
const DEFAULT_LOOKBACK_MS = 15 * 60 * 1000;
const DIGITAL_EXPERIENCE_RULES_FILTER = `metadata.tags: "${DIGITAL_EXPERIENCE_ALERT_TAG}"`;
const UNAVAILABLE_REASON = 'Universal Alerting is not available.';

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

const GROUP_VALUE_COLUMNS = [
  'page',
  'version',
  'environment',
  'exception_type',
  'exception_message',
] as const;

/** Universal Alerting dependencies resolved lazily after plugins start. */
export interface AlertsServices {
  alertingVTwo: AlertingServerStart | undefined;
  /** `server.publicBaseUrl`, which makes the view links in notifications absolute. */
  publicBaseUrl?: string;
}

const getRulesClient = async (
  services: AlertsServices,
  request: KibanaRequest
): Promise<RulesClientApi> => {
  if (!services.alertingVTwo) {
    throw serverUnavailable(UNAVAILABLE_REASON);
  }
  return services.alertingVTwo.getRulesClientWithRequest(request, {
    app: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  });
};

const toAlertRuleSummary = (rule: RuleResponse): AlertRuleSummary => ({
  id: rule.id,
  name: rule.metadata.name,
  description: rule.metadata.description ?? '',
  enabled: rule.enabled,
  templateId: alertTemplateIdFromTags(rule.metadata.tags),
  serviceName: alertServiceNameFromRule(rule),
  tags: rule.metadata.tags ?? [],
  routingTags: rule.metadata.routing_tags ?? [],
  every: rule.schedule.every,
  lookback: rule.schedule.lookback,
  groupingFields: rule.grouping?.fields ?? [],
  query: getBreachEsqlQuery(rule.query),
  createdAt: rule.created_at,
  updatedAt: rule.updated_at,
});

const assertDigitalExperienceRule = async (
  client: RulesClientApi,
  id: string
): Promise<RuleResponse> => {
  const rule = await client.getRule({ id });
  if (!isDigitalExperienceRule(rule)) {
    throw notFound('Digital Experience alert rule not found.');
  }
  return rule;
};

const parseDurationMs = (
  duration: string | undefined,
  fallbackMs = DEFAULT_LOOKBACK_MS
): number => {
  if (!duration) {
    return fallbackMs;
  }
  const match = duration.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i);
  if (!match) {
    return fallbackMs;
  }
  const amount = Number(match[1]);
  const unitMs = DURATION_UNITS_MS[match[2].toLowerCase()];
  if (!Number.isFinite(amount) || amount <= 0 || !unitMs) {
    return fallbackMs;
  }
  return Math.round(amount * unitMs);
};

const isMissingIndexError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const statusCode =
    'statusCode' in error
      ? (error as { statusCode?: unknown }).statusCode
      : 'meta' in error &&
          typeof (error as { meta?: { statusCode?: unknown } }).meta?.statusCode === 'number'
        ? (error as { meta: { statusCode: number } }).meta.statusCode
        : undefined;
  if (statusCode === 404) {
    return true;
  }
  const message = error instanceof Error ? error.message : JSON.stringify(error);
  return (
    message.includes('index_not_found_exception') ||
    message.includes('resource_not_found_exception') ||
    message.includes('Unknown index')
  );
};

const esqlRows = (response: {
  columns?: ReadonlyArray<{ name: string }>;
  values?: ReadonlyArray<ReadonlyArray<unknown>>;
}): Array<Record<string, unknown>> => {
  const columns = response.columns ?? [];
  const values = response.values ?? [];
  return values.map((row) => {
    const record: Record<string, unknown> = {};
    columns.forEach((column, index) => {
      record[column.name] = row[index];
    });
    return record;
  });
};

const toNumberOrNull = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toNonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

const toSessionIds = (raw: unknown): string[] => {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item === 'string' && item.trim().length > 0 && !seen.has(item)) {
      seen.add(item);
      result.push(item);
      if (result.length >= MAX_ALERT_SAMPLE_SESSIONS) {
        break;
      }
    }
  }
  return result;
};

const extractGroupValues = (record: Record<string, unknown>): Record<string, string> => {
  const groupValues: Record<string, string> = {};
  for (const key of GROUP_VALUE_COLUMNS) {
    const value = toNonEmptyString(record[key]);
    if (value !== null) {
      groupValues[key] = value;
    }
  }
  return groupValues;
};

const parseDataJson = (raw: unknown): Record<string, unknown> => {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

const fetchDigitalExperienceRules = async ({
  services,
  request,
  serviceName,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  serviceName?: string;
}): Promise<RuleResponse[]> => {
  const client = await getRulesClient(services, request);
  const collected: RuleResponse[] = [];
  // Rules of an application whose name is too long for a tag are only told apart by their query.
  const appTag = serviceName === undefined ? undefined : buildAlertAppTag(serviceName);
  const filter = appTag
    ? `${DIGITAL_EXPERIENCE_RULES_FILTER} AND metadata.tags: "${escapeQuotes(appTag)}"`
    : DIGITAL_EXPERIENCE_RULES_FILTER;

  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const response = await client.findRules({
      filter,
      page,
      perPage: LIST_PAGE_SIZE,
      sortField: 'name',
      sortOrder: 'asc',
    });
    collected.push(...response.items);
    if (response.items.length < LIST_PAGE_SIZE || collected.length >= response.total) {
      break;
    }
  }

  return collected.filter((rule) => {
    if (!isDigitalExperienceRule(rule)) {
      return false;
    }
    if (serviceName !== undefined && alertServiceNameFromRule(rule) !== serviceName) {
      return false;
    }
    return true;
  });
};

const findSessionsWithReplay = async (
  esClient: ElasticsearchClient,
  sessionIds: readonly string[],
  logger: Logger
): Promise<Set<string>> => {
  const uniqueIds = Array.from(new Set(sessionIds));
  if (uniqueIds.length === 0) {
    return new Set();
  }
  try {
    const response = await esClient.search({
      index: REPLAY_INDEX,
      size: 0,
      ignore_unavailable: true,
      allow_no_indices: true,
      query: {
        terms: {
          [SOURCE_SESSION_ID_FIELD]: uniqueIds,
        },
      },
      aggs: {
        sessions: {
          terms: {
            field: SOURCE_SESSION_ID_FIELD,
            size: uniqueIds.length,
          },
        },
      },
    });
    const agg = response.aggregations?.sessions as
      | { buckets?: ReadonlyArray<{ key?: unknown }> }
      | undefined;
    const withReplay = new Set<string>();
    for (const bucket of agg?.buckets ?? []) {
      if (typeof bucket.key === 'string') {
        withReplay.add(bucket.key);
      }
    }
    return withReplay;
  } catch (error) {
    // Alerts still list without their replay links; only a missing index is expected.
    if (!isMissingIndexError(error)) {
      logger.warn(
        `Could not check which alert sample sessions have a replay: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    return new Set();
  }
};

/** Reports whether Universal Alerting is available for Digital Experience alert rules. */
export const getAlertRulesStatus = (services: AlertsServices): AlertRulesStatusResponse => ({
  available: services.alertingVTwo !== undefined,
});

/** Lists Digital Experience Universal Alerting rules, optionally scoped to one application. */
export const listAlertRules = async ({
  services,
  request,
  serviceName,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  serviceName?: string;
}): Promise<AlertRulesListResponse> => {
  if (!services.alertingVTwo) {
    return { available: false, rules: [] };
  }

  const rules = await fetchDigitalExperienceRules({ services, request, serviceName });
  return { available: true, rules: rules.map(toAlertRuleSummary) };
};

/** Creates a Digital Experience alert rule on Universal Alerting from a template input. */
export const createAlertRule = async ({
  services,
  request,
  input,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  input: CreateAlertRuleInput;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request);
  const data = buildAlertRuleData(input, {
    spaceId: request.spaceId,
    publicBaseUrl: services.publicBaseUrl,
  });
  const created = await client.createRule({ data });
  return toAlertRuleSummary(created);
};

/** Enables or disables an existing Digital Experience alert rule. */
export const setAlertRuleEnabled = async ({
  services,
  request,
  id,
  enabled,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  id: string;
  enabled: boolean;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request);
  await assertDigitalExperienceRule(client, id);
  const updated = enabled ? await client.enableRule({ id }) : await client.disableRule({ id });
  return toAlertRuleSummary(updated);
};

/** Deletes an existing Digital Experience alert rule. */
export const deleteAlertRule = async ({
  services,
  request,
  id,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  id: string;
}): Promise<DeleteAlertRuleResponse> => {
  const client = await getRulesClient(services, request);
  await assertDigitalExperienceRule(client, id);
  await client.deleteRule({ id });
  return { id };
};

/** Previews a template's generated ES|QL query and recent group values against its threshold. */
export const previewAlertRule = async ({
  esClient,
  request,
  input,
  now = new Date(),
}: {
  esClient: ElasticsearchClient;
  request: KibanaRequest;
  input: CreateAlertRuleInput;
  now?: Date;
}): Promise<AlertRulePreviewResponse> => {
  const defaults = getAlertTemplateDefaults(input.templateId, {
    vital: input.templateId === 'web_vital' ? input.vital : undefined,
    freezeKind: input.templateId === 'mobile_freeze_rate' ? input.freezeKind : undefined,
  });
  const threshold =
    input.threshold !== undefined && Number.isFinite(input.threshold)
      ? input.threshold
      : defaults.threshold;
  const minSamples =
    input.minSamples !== undefined && Number.isFinite(input.minSamples)
      ? Math.max(1, Math.trunc(input.minSamples))
      : defaults.minSamples;
  const lookback = input.lookback ?? defaults.lookback;
  const comparison = getAlertTemplateComparison(input.templateId);

  const ruleData = buildAlertRuleData(input, { spaceId: request.spaceId });
  const fullQuery = getBreachEsqlQuery(ruleData.query);

  const rangeTo = now.toISOString();
  const rangeFrom = new Date(now.getTime() - parseDurationMs(lookback)).toISOString();
  const sortDirection = comparison === 'gt' ? 'DESC' : 'ASC';
  const previewQuery = `${ruleData.query.base}\n| SORT value ${sortDirection}\n| LIMIT ${PREVIEW_LIMIT}`;

  let rows: AlertPreviewRow[] = [];
  try {
    const response = await esClient.esql.query({
      query: previewQuery,
      filter: {
        range: {
          '@timestamp': {
            gte: rangeFrom,
            lte: rangeTo,
          },
        },
      },
      params: [{ _tstart: rangeFrom }, { _tend: rangeTo }],
    });
    rows = esqlRows(response).map((record) => {
      const value = toNumberOrNull(record.value);
      const samples = toNumberOrNull(record.samples) ?? 0;
      const meetsMinSamples =
        input.templateId === 'error_group_spike' ? true : samples >= minSamples;
      const breaching =
        meetsMinSamples &&
        value !== null &&
        (comparison === 'gt' ? value > threshold : value < threshold);
      return {
        application: toNonEmptyString(record.application) ?? input.serviceName,
        groupValues: extractGroupValues(record),
        value,
        samples,
        breaching,
        sampleSessionIds: toSessionIds(record.sample_sessions),
      };
    });
  } catch (error) {
    if (!isMissingIndexError(error)) {
      throw error;
    }
  }

  return {
    query: fullQuery,
    threshold,
    minSamples,
    lookback,
    rangeFrom,
    rangeTo,
    comparison,
    rows,
  };
};

/**
 * Lists currently active Universal Alerting episodes for Digital Experience rules, enriched with
 * locator link-back URLs and up to 5 sample sessions (with replay links when replays exist).
 */
export const listActiveAlerts = async ({
  services,
  esClient,
  request,
  logger,
  serviceName,
}: {
  services: AlertsServices;
  esClient: ElasticsearchClient;
  request: KibanaRequest;
  logger: Logger;
  serviceName?: string;
}): Promise<ActiveAlertsResponse> => {
  if (!services.alertingVTwo) {
    return { available: false, alerts: [], countsByServiceName: {} };
  }

  const rules = await fetchDigitalExperienceRules({ services, request, serviceName });
  if (rules.length === 0) {
    return { available: true, alerts: [], countsByServiceName: {} };
  }

  const ruleById = new Map<string, RuleResponse>(rules.map((rule) => [rule.id, rule]));
  const spaceId = request.spaceId ?? 'default';
  const ruleIdsList = rules.map((rule) => escapeStringValue(rule.id)).join(', ');

  const query = [
    `FROM ${ALERT_EVENTS_DATA_STREAM} METADATA _source`,
    `| WHERE type == "alert" AND space_id == ${escapeStringValue(
      spaceId
    )} AND rule.id IN (${ruleIdsList})`,
    `| EVAL data_json = JSON_EXTRACT(_source, "$.data")`,
    `| DROP _source`,
    `| STATS
        last_timestamp = MAX(@timestamp),
        first_timestamp = MIN(@timestamp),
        episode_id = LAST(episode.id, @timestamp),
        episode_status = LAST(episode.status, @timestamp),
        severity = LAST(severity, @timestamp),
        reason = LAST(reason, @timestamp),
        data_json = LAST(data_json, @timestamp) WHERE status == "breached"
      BY rule_id = rule.id, group_hash`,
    `| WHERE episode_status IN ("pending", "active", "recovering")`,
    `| SORT last_timestamp DESC`,
    `| LIMIT ${ACTIVE_ALERTS_LIMIT}`,
  ].join('\n');

  let eventRows: Array<Record<string, unknown>> = [];
  try {
    const response = await esClient.esql.query({ query });
    eventRows = esqlRows(response);
  } catch (error) {
    if (isMissingIndexError(error)) {
      return { available: true, alerts: [], countsByServiceName: {} };
    }
    throw error;
  }

  interface PendingAlert {
    id: string;
    episodeId: string;
    ruleId: string;
    ruleName: string;
    templateId: AlertRuleSummary['templateId'];
    serviceName: string;
    isMobile: boolean;
    episodeStatus: string;
    severity: string | null;
    reason: string;
    timestamp: string;
    value: number | null;
    threshold: number | null;
    samples: number | null;
    groupValues: Record<string, string>;
    rangeFrom: string;
    rangeTo: string;
    viewUrl: string;
    sampleSessionIds: string[];
  }

  const pendingAlerts: PendingAlert[] = [];
  const allSampleSessionIds: string[] = [];

  for (const row of eventRows) {
    const ruleId = toNonEmptyString(row.rule_id);
    if (!ruleId) {
      continue;
    }
    const rule = ruleById.get(ruleId);
    if (!rule) {
      continue;
    }

    const data = parseDataJson(row.data_json);
    const resolvedServiceName =
      toNonEmptyString(data.application) ?? alertServiceNameFromRule(rule);
    if (!resolvedServiceName) {
      continue;
    }
    if (serviceName !== undefined && resolvedServiceName !== serviceName) {
      continue;
    }

    const templateId = alertTemplateIdFromTags(rule.metadata.tags);
    const isMobile = templateId !== null && isMobileAlertTemplate(templateId);
    const groupHash = toNonEmptyString(row.group_hash) ?? ruleId;
    const episodeId = toNonEmptyString(row.episode_id) ?? groupHash;
    const timestamp = toNonEmptyString(row.last_timestamp) ?? new Date().toISOString();
    const lookbackMs = parseDurationMs(rule.schedule.lookback ?? DEFAULT_ALERT_LOOKBACK);
    const fallbackRangeTo = timestamp;
    const fallbackRangeFrom = new Date(
      (Date.parse(toNonEmptyString(row.first_timestamp) ?? timestamp) || Date.now()) - lookbackMs
    ).toISOString();
    const rangeFrom = toNonEmptyString(data.range_from) ?? fallbackRangeFrom;
    const rangeTo = toNonEmptyString(data.range_to) ?? fallbackRangeTo;
    const groupValues = extractGroupValues(data);
    const baseViewUrl = toNonEmptyString(data.view_url) ?? undefined;
    const viewUrl = buildAlertGroupViewUrl({
      serviceName: resolvedServiceName,
      templateId,
      baseViewUrl,
      groupValues,
      rangeFrom,
      rangeTo,
      spaceId: request.spaceId,
    });
    const sampleSessionIds = toSessionIds(data.sample_sessions);
    if (!isMobile) {
      allSampleSessionIds.push(...sampleSessionIds);
    }

    pendingAlerts.push({
      id: `${ruleId}:${groupHash}`,
      episodeId,
      ruleId,
      ruleName: rule.metadata.name,
      templateId,
      serviceName: resolvedServiceName,
      isMobile,
      episodeStatus: toNonEmptyString(row.episode_status) ?? 'active',
      severity: toNonEmptyString(row.severity),
      reason: toNonEmptyString(row.reason) ?? rule.metadata.description ?? rule.metadata.name,
      timestamp,
      value: toNumberOrNull(data.value),
      threshold: toNumberOrNull(data.threshold),
      samples: toNumberOrNull(data.samples),
      groupValues,
      rangeFrom,
      rangeTo,
      viewUrl,
      sampleSessionIds,
    });
  }

  const sessionsWithReplay = await findSessionsWithReplay(esClient, allSampleSessionIds, logger);
  const countsByServiceName: Record<string, number> = {};

  const alerts: ActiveAlertSummary[] = pendingAlerts.map(({ sampleSessionIds, ...alert }) => {
    countsByServiceName[alert.serviceName] = (countsByServiceName[alert.serviceName] ?? 0) + 1;
    return {
      ...alert,
      sampleSessions: alert.isMobile
        ? []
        : sampleSessionIds.map((sessionId) => {
            const hasReplay = sessionsWithReplay.has(sessionId);
            const sessionUrl = buildAlertSessionUrl({
              serviceName: alert.serviceName,
              sessionId,
              rangeFrom: alert.rangeFrom,
              rangeTo: alert.rangeTo,
              environment: alert.groupValues.environment,
              spaceId: request.spaceId,
            });
            return {
              sessionId,
              hasReplay,
              sessionUrl,
              ...(hasReplay
                ? {
                    replayUrl: buildAlertSessionUrl({
                      serviceName: alert.serviceName,
                      sessionId,
                      rangeFrom: alert.rangeFrom,
                      rangeTo: alert.rangeTo,
                      environment: alert.groupValues.environment,
                      focusReplay: true,
                      spaceId: request.spaceId,
                    }),
                  }
                : {}),
            };
          }),
    };
  });

  return { available: true, alerts, countsByServiceName };
};
