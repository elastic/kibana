/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound, serverUnavailable } from '@hapi/boom';
import {
  ALERT_EVENTS_DATA_STREAM,
  ALERTING_V2_ENABLED_SETTING_ID,
} from '@kbn/alerting-v2-constants';
import type { AlertingServerStart, RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import {
  getBreachEsqlQuery,
  MAX_ESQL_QUERY_LENGTH,
  type RuleResponse,
} from '@kbn/alerting-v2-schemas';
import type {
  ElasticsearchClient,
  IUiSettingsClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import { escapeStringValue } from '@kbn/esql-utils';
import { alertServiceNameFromQuery, parseAlertRule } from '../../../common/alert_rule_query';
import {
  buildAlertGroupViewUrl,
  buildAlertRuleData,
  buildAlertSessionUrl,
  getAlertTemplateDefaults,
  isDigitalExperienceRule,
  isMobileAlertTemplate,
} from '../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../common/feature';
import type { DigitalExperienceIndices } from '../../../common/indices';
import { REPLAY_INDEX } from '../../../common/otel_data';
import { SOURCE_SESSION_ID_FIELD } from '../../../common/otel_source_fields';
import {
  DEFAULT_ALERT_LOOKBACK,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  MAX_ALERT_SAMPLE_SESSIONS,
  getAlertTemplateComparison,
  type ActiveAlertSummary,
  type ActiveAlertsResponse,
  type AlertHistoryResponse,
  type AlertPreviewRow,
  type AlertRulePreviewResponse,
  type AlertRuleSummary,
  type AlertRulesListResponse,
  type AlertRulesStatusResponse,
  type CreateAlertRuleInput,
  type DeleteAlertRuleResponse,
} from '../../../common/types/alerts';
import type { MobilePlatform } from '../../../common/types/applications';
import {
  HISTORY_BUCKET_COUNT,
  HISTORY_BUCKET_MS,
  browserHistoryQuery,
  mobileHistoryQuery,
  trafficHistoryQuery,
} from './alert_history_queries';

const LIST_PAGE_SIZE = 100;
const MAX_LIST_PAGES = 10;
const PREVIEW_LIMIT = 25;
const ACTIVE_ALERTS_LIMIT = 200;
const RELEASE_MEASUREMENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LOOKBACK_MS = 15 * 60 * 1000;
const DIGITAL_EXPERIENCE_RULES_FILTER = `metadata.tags: "${DIGITAL_EXPERIENCE_ALERT_TAG}"`;
const MIN_ACTIVE_ALERTS_WINDOW_MS = 24 * 60 * 60 * 1000;
// Active episodes get an event every run, so a few runs back is enough to find them all.
const ACTIVE_ALERTS_WINDOW_RUNS = 3;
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
  'current_version',
  'previous_version',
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

type GlobalUiSettingsReader = Pick<IUiSettingsClient, 'get'>;

const isAlertingV2Available = async (
  services: AlertsServices,
  globalUiSettings: GlobalUiSettingsReader
): Promise<boolean> => {
  if (!services.alertingVTwo) {
    return false;
  }
  return (await globalUiSettings.get<boolean>(ALERTING_V2_ENABLED_SETTING_ID)) === true;
};

const getRulesClient = async (
  services: AlertsServices,
  request: KibanaRequest,
  globalUiSettings: GlobalUiSettingsReader
): Promise<RulesClientApi> => {
  if (!services.alertingVTwo || !(await isAlertingV2Available(services, globalUiSettings))) {
    throw serverUnavailable(UNAVAILABLE_REASON);
  }
  return services.alertingVTwo.getRulesClientWithRequest(request, {
    app: DIGITAL_EXPERIENCE_FEATURE_ID,
  });
};

interface DigitalExperienceRule {
  rule: RuleResponse;
  input: CreateAlertRuleInput | null;
  serviceName: string | null;
}

const resolveRule = (rule: RuleResponse): DigitalExperienceRule => {
  const input = parseAlertRule(rule);
  return {
    rule,
    input,
    serviceName: input?.serviceName ?? alertServiceNameFromQuery(getBreachEsqlQuery(rule.query)),
  };
};

const toAlertRuleSummary = ({
  rule,
  input,
  serviceName,
}: DigitalExperienceRule): AlertRuleSummary => ({
  id: rule.id,
  name: rule.metadata.name,
  description: rule.metadata.description ?? '',
  enabled: rule.enabled,
  templateId: input?.templateId ?? null,
  serviceName,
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
  client,
  serviceName,
}: {
  client: RulesClientApi;
  serviceName?: string;
}): Promise<{ rules: DigitalExperienceRule[]; truncated: boolean }> => {
  const collected: RuleResponse[] = [];
  let truncated = false;

  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const response = await client.findRules({
      filter: DIGITAL_EXPERIENCE_RULES_FILTER,
      page,
      perPage: LIST_PAGE_SIZE,
      sortField: 'name',
      sortOrder: 'asc',
    });
    collected.push(...response.items);
    truncated = collected.length < response.total;
    if (!truncated || response.items.length < LIST_PAGE_SIZE) {
      break;
    }
  }

  const rules = collected
    .filter(isDigitalExperienceRule)
    .map(resolveRule)
    .filter((entry) => serviceName === undefined || entry.serviceName === serviceName);
  return { rules, truncated };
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
export const getAlertRulesStatus = async ({
  services,
  globalUiSettings,
}: {
  services: AlertsServices;
  globalUiSettings: GlobalUiSettingsReader;
}): Promise<AlertRulesStatusResponse> => ({
  available: await isAlertingV2Available(services, globalUiSettings),
});

/** Lists Digital Experience Universal Alerting rules, optionally scoped to one application. */
export const listAlertRules = async ({
  services,
  request,
  globalUiSettings,
  serviceName,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  globalUiSettings: GlobalUiSettingsReader;
  serviceName?: string;
}): Promise<AlertRulesListResponse> => {
  if (!services.alertingVTwo || !(await isAlertingV2Available(services, globalUiSettings))) {
    return { available: false, rules: [] };
  }

  const client = await services.alertingVTwo.getRulesClientWithRequest(request, {
    app: DIGITAL_EXPERIENCE_FEATURE_ID,
  });
  const { rules, truncated } = await fetchDigitalExperienceRules({ client, serviceName });
  return { available: true, rules: rules.map(toAlertRuleSummary), truncated };
};

const buildSavableRule = (input: CreateAlertRuleInput, spaceId: string, publicBaseUrl?: string) => {
  const rule = buildAlertRuleData(input, { spaceId, publicBaseUrl });
  if (rule.query.base.length > MAX_ESQL_QUERY_LENGTH) {
    throw badRequest('The alert query is too long. Remove some filters and try again.');
  }
  return rule;
};

/** Creates a Digital Experience alert rule on Universal Alerting. */
export const createAlertRule = async ({
  services,
  request,
  globalUiSettings,
  input,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  globalUiSettings: GlobalUiSettingsReader;
  input: CreateAlertRuleInput;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request, globalUiSettings);
  const ruleData = buildSavableRule(input, request.spaceId, services.publicBaseUrl);
  const created = await client.createRule({ data: ruleData });
  return toAlertRuleSummary(resolveRule(created));
};

/** Enables or disables an existing Digital Experience alert rule. */
export const setAlertRuleEnabled = async ({
  services,
  request,
  globalUiSettings,
  id,
  enabled,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  globalUiSettings: GlobalUiSettingsReader;
  id: string;
  enabled: boolean;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request, globalUiSettings);
  await assertDigitalExperienceRule(client, id);
  const updated = enabled ? await client.enableRule({ id }) : await client.disableRule({ id });
  return toAlertRuleSummary(resolveRule(updated));
};

/** Deletes an existing Digital Experience alert rule. */
export const deleteAlertRule = async ({
  services,
  request,
  globalUiSettings,
  id,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  globalUiSettings: GlobalUiSettingsReader;
  id: string;
}): Promise<DeleteAlertRuleResponse> => {
  const client = await getRulesClient(services, request, globalUiSettings);
  await assertDigitalExperienceRule(client, id);
  await client.deleteRule({ id });
  return { id };
};

const emptyHistory = (): Array<number | null> => Array(HISTORY_BUCKET_COUNT).fill(null);

/** Returns the last seven complete days in the same units and at the same sample floors as the rules. */
export const getAlertHistory = async ({
  esClient,
  isMobile,
  signal,
  now = new Date(),
  ...app
}: {
  esClient: ElasticsearchClient;
  indices: DigitalExperienceIndices;
  serviceName: string;
  environment?: string;
  isMobile: boolean;
  signal: AbortSignal;
  now?: Date;
}): Promise<AlertHistoryResponse> => {
  const end = Math.floor(now.getTime() / HISTORY_BUCKET_MS) * HISTORY_BUCKET_MS;
  const start = end - HISTORY_BUCKET_COUNT * HISTORY_BUCKET_MS;
  const readBuckets = async (
    query: string,
    collect: (index: number, row: Record<string, unknown>) => void
  ) => {
    try {
      const response = await esClient.esql.query(
        {
          query,
          filter: {
            range: {
              '@timestamp': { gte: new Date(start).toISOString(), lt: new Date(end).toISOString() },
            },
          },
          allow_partial_results: false,
        },
        { signal }
      );
      for (const row of esqlRows(response)) {
        const time = typeof row.time === 'string' ? Date.parse(row.time) : NaN;
        const index = (time - start) / HISTORY_BUCKET_MS;
        if (Number.isInteger(index) && index >= 0 && index < HISTORY_BUCKET_COUNT) {
          collect(index, row);
        }
      }
    } catch (error) {
      if (!isMissingIndexError(error)) {
        throw error;
      }
    }
  };

  if (isMobile) {
    const platforms = new Set<MobilePlatform>();
    const series = { crash: emptyHistory(), anr: emptyHistory(), hang: emptyHistory() };
    const minSessions = getAlertTemplateDefaults('mobile_crash_free_sessions').minSamples;
    const minUsers = getAlertTemplateDefaults('mobile_freeze_rate').minSamples;
    await readBuckets(mobileHistoryQuery(app), (index, row) => {
      const sessions = toNumberOrNull(row.sessions) ?? 0;
      const crashed = toNumberOrNull(row.crashed_sessions);
      if (sessions >= minSessions && crashed !== null) {
        series.crash[index] = Math.max(0, 1 - crashed / sessions);
      }
      for (const kind of ['anr', 'hang'] as const) {
        const users = toNumberOrNull(kind === 'anr' ? row.android_users : row.ios_users) ?? 0;
        if (users > 0) platforms.add(kind === 'anr' ? 'android' : 'ios');
        const affected = toNumberOrNull(row[`${kind}_users`]);
        if (users >= minUsers && affected !== null) {
          series[kind][index] = Math.min(affected / users, 1);
        }
      }
    });
    return { series, platforms: [...platforms] };
  }

  const series = {
    lcp: emptyHistory(),
    inp: emptyHistory(),
    js: emptyHistory(),
    traffic: emptyHistory(),
  };
  const minVitals = getAlertTemplateDefaults('web_vital').minSamples;
  const minViews = getAlertTemplateDefaults('js_error_rate').minSamples;
  await Promise.all([
    readBuckets(browserHistoryQuery(app), (index, row) => {
      for (const vital of ['lcp', 'inp'] as const) {
        if ((toNumberOrNull(row[`${vital}_samples`]) ?? 0) >= minVitals) {
          series[vital][index] = toNumberOrNull(row[vital]);
        }
      }
      const views = toNumberOrNull(row.nav_views) || toNumberOrNull(row.load_views) || 0;
      const errors = toNumberOrNull(row.errors);
      if (views >= minViews && errors !== null) {
        series.js[index] = errors / views;
      }
    }),
    readBuckets(trafficHistoryQuery(app), (index, row) => {
      series.traffic[index] = toNumberOrNull(row.traffic);
    }),
  ]);
  return { series };
};

/** Previews a template's generated ES|QL query and recent group values against its threshold. */
export const previewAlertRule = async ({
  esClient,
  request,
  signal,
  input,
  publicBaseUrl,
  now = new Date(),
}: {
  esClient: ElasticsearchClient;
  request: KibanaRequest;
  signal: AbortSignal;
  input: CreateAlertRuleInput;
  publicBaseUrl?: string;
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
  const isReleaseRegression = input.templateId === 'release_regression';
  const minSamples =
    !isReleaseRegression && input.minSamples !== undefined && Number.isFinite(input.minSamples)
      ? Math.max(1, Math.trunc(input.minSamples))
      : defaults.minSamples;
  const comparison = getAlertTemplateComparison(input.templateId);
  const breachesThreshold = (value: number) => {
    switch (comparison) {
      case 'gt':
        return value > threshold;
      case 'gte':
        return value >= threshold;
      case 'lt':
        return value < threshold;
    }
  };

  const ruleData = buildSavableRule(input, request.spaceId, publicBaseUrl);
  const fullQuery = getBreachEsqlQuery(ruleData.query);

  const lookback = ruleData.schedule.lookback ?? defaults.lookback;
  const rangeTo = now.toISOString();
  const rangeFrom = new Date(now.getTime() - parseDurationMs(lookback)).toISOString();
  const sortDirection = comparison === 'lt' ? 'ASC' : 'DESC';
  const previewQuery = [
    ruleData.query.base,
    // Retired pairs have a null value and are only needed for recovery.
    ...(isReleaseRegression ? ['| WHERE value IS NOT NULL'] : []),
    `| SORT value ${sortDirection}`,
    `| LIMIT ${PREVIEW_LIMIT}`,
  ].join('\n');
  const range = isReleaseRegression
    ? { gt: rangeFrom, lte: rangeTo }
    : { gte: rangeFrom, lte: rangeTo };

  let rows: AlertPreviewRow[] = [];
  try {
    const response = await esClient.esql.query(
      {
        query: previewQuery,
        filter: { range: { '@timestamp': range } },
        params: [{ _tstart: rangeFrom }, { _tend: rangeTo }],
        ...(isReleaseRegression ? { allow_partial_results: false } : {}),
      },
      { signal, ...(isReleaseRegression ? { maxRetries: 0 } : {}) }
    );
    rows = esqlRows(response).map((record) => {
      const value = toNumberOrNull(record.value);
      const samples = toNumberOrNull(record.samples) ?? 0;
      const meetsMinSamples =
        input.templateId === 'error_group_spike' ? true : samples >= minSamples;
      const breaching = meetsMinSamples && value !== null && breachesThreshold(value);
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
    if (isReleaseRegression || !isMissingIndexError(error)) {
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
  globalUiSettings,
  logger,
  serviceName,
}: {
  services: AlertsServices;
  esClient: ElasticsearchClient;
  request: KibanaRequest;
  globalUiSettings: GlobalUiSettingsReader;
  logger: Logger;
  serviceName?: string;
}): Promise<ActiveAlertsResponse> => {
  if (!services.alertingVTwo || !(await isAlertingV2Available(services, globalUiSettings))) {
    return { available: false, alerts: [], countsByServiceName: {} };
  }

  const client = await services.alertingVTwo.getRulesClientWithRequest(request, {
    app: DIGITAL_EXPERIENCE_FEATURE_ID,
  });
  const { rules } = await fetchDigitalExperienceRules({ client, serviceName });
  if (rules.length === 0) {
    return { available: true, alerts: [], countsByServiceName: {} };
  }

  const ruleById = new Map<string, DigitalExperienceRule>(
    rules.map((entry) => [entry.rule.id, entry])
  );
  const spaceId = request.spaceId ?? 'default';
  const ruleIdsList = rules.map(({ rule }) => escapeStringValue(rule.id)).join(', ');
  const windowMs = Math.max(
    MIN_ACTIVE_ALERTS_WINDOW_MS,
    ...rules.map(({ rule }) => ACTIVE_ALERTS_WINDOW_RUNS * parseDurationMs(rule.schedule.every))
  );

  // Grouping by episode keeps an older episode's events out of the current one's stats; only
  // the current episode of a group can still be open. Skipping empty `{}` payloads keeps
  // synthetic continued-breach events (custom recovery gap) from wiping the original context.
  const query = [
    `FROM ${ALERT_EVENTS_DATA_STREAM} METADATA _source`,
    `| WHERE type == "alert" AND space_id == ${escapeStringValue(
      spaceId
    )} AND rule.id IN (${ruleIdsList}) AND alert.status IS NOT NULL`,
    `| EVAL data_json = JSON_EXTRACT(_source, "$.data")`,
    `| DROP _source`,
    `| STATS
        last_timestamp = MAX(@timestamp),
        first_timestamp = MIN(@timestamp),
        alert_status = LAST(alert.status, @timestamp),
        severity = LAST(severity, @timestamp),
        reason = LAST(reason, @timestamp),
        data_json = LAST(data_json, @timestamp) WHERE status == "breached" AND data_json IS NOT NULL AND data_json != "{}"
      BY rule_id = rule.id, group_hash, alert_id = alert.id`,
    `| WHERE alert_status IN ("pending", "active", "recovering")`,
    `| SORT last_timestamp DESC`,
    `| LIMIT ${ACTIVE_ALERTS_LIMIT}`,
  ].join('\n');

  let eventRows: Array<Record<string, unknown>> = [];
  try {
    const response = await esClient.esql.query({
      query,
      filter: { range: { '@timestamp': { gte: new Date(Date.now() - windowMs).toISOString() } } },
    });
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
    const entry = ruleById.get(ruleId);
    if (!entry) {
      continue;
    }
    const { rule, input, serviceName: ruleServiceName } = entry;

    const data = parseDataJson(row.data_json);
    const resolvedServiceName = toNonEmptyString(data.application) ?? ruleServiceName;
    if (!resolvedServiceName) {
      continue;
    }
    if (serviceName !== undefined && resolvedServiceName !== serviceName) {
      continue;
    }

    const templateId = input?.templateId ?? null;
    const isMobile = templateId !== null && isMobileAlertTemplate(templateId);
    const groupHash = toNonEmptyString(row.group_hash) ?? ruleId;
    const episodeId = toNonEmptyString(row.alert_id) ?? groupHash;
    const timestamp = toNonEmptyString(row.last_timestamp) ?? new Date().toISOString();
    const rangeTo = toNonEmptyString(data.range_to) ?? timestamp;
    // The release schedule also scans first sightings, which don't belong in the Overview.
    const fallbackStart =
      templateId === 'release_regression'
        ? (Date.parse(rangeTo) || Date.now()) - RELEASE_MEASUREMENT_WINDOW_MS
        : (Date.parse(toNonEmptyString(row.first_timestamp) ?? timestamp) || Date.now()) -
          parseDurationMs(rule.schedule.lookback ?? DEFAULT_ALERT_LOOKBACK);
    const rangeFrom = toNonEmptyString(data.range_from) ?? new Date(fallbackStart).toISOString();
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
      episodeStatus: toNonEmptyString(row.alert_status) ?? 'active',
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
