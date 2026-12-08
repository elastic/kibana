/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import qs from 'query-string';
import { MAX_TAG_LENGTH } from '@kbn/alerting-v2-constants';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  noDataStrategy,
  recoveryStrategy,
  type CreateRuleData,
  type RuleResponse,
} from '@kbn/alerting-v2-schemas';
import { ENVIRONMENT_ALL_VALUE, TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import { addSpaceIdToPath } from '@kbn/core-spaces-common';
import { Sha256 } from '@kbn/crypto-browser';
import { escapeStringValue } from '@kbn/esql-utils';
import { ALERT_RULE_INPUT_FIELD, buildAlertRuleInputEval } from './alert_rule_input_field';
import { applicationConditions } from './application_esql';
import { CORE_WEB_VITAL_THRESHOLDS } from './core_web_vitals';
import { cleanedValue, esqlEnvironmentCondition } from './esql_values';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from './feature';
import { buildDigitalExperienceAppPath } from './locator';
import { ANR_RATE_THRESHOLD, MIN_RANGE_USERS } from './mobile/freezes';
import {
  FREEZE_KINDS,
  MOBILE_FIELDS,
  MOBILE_OS_NAMES,
  OS_NAMES_BY_PLATFORM,
} from './mobile/fields';
import {
  JAVASCRIPT_EXCEPTION_SOURCE,
  JAVASCRIPT_EXCEPTION_SUFFIX,
} from './mobile/crash_fingerprint';
import {
  BROWSER_SDK_LANGUAGE,
  CRASH_EVENTS,
  ELASTIC_DISTRO_NAME,
  ENVIRONMENT_FIELDS,
  EVENT_EXCEPTION,
  EVENT_NAVIGATION,
  EVENT_NAVIGATION_TIMING,
  MOBILE_SDK_NAMES,
  MOBILE_SDK_NAME_BY_PLATFORM,
  OTEL_LOGS_INDEX,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
} from './otel_data';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_APP_VERSION_FIELDS,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_EXCEPTION_MESSAGE_FIELD,
  SOURCE_EXCEPTION_TYPE_FIELD,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from './otel_source_fields';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
  esqlPageLoadConditions,
} from './overview_filters_esql';
import { encodeOverviewFilters, readOverviewFilters } from './overview_filters_param';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_TEMPLATE_IDS,
  DEFAULT_ALERT_EVERY,
  DEFAULT_ALERT_LOOKBACK,
  DEFAULT_ALERT_MAX_GROUPS,
  DIGITAL_EXPERIENCE_ALERT_APP_TAG_PREFIX,
  DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  DIGITAL_EXPERIENCE_ALERT_TEMPLATE_TAG_PREFIX,
  MAX_ALERT_GROUPS,
  MAX_ALERT_SAMPLE_SESSIONS,
  TRAFFIC_DROP_DEFAULT_LOOKBACK,
  getAlertTemplateComparison,
  type AlertGroupByField,
  type AlertTemplateId,
  type AlertWebVital,
  type CreateAlertRuleInput,
  type MobileFreezeKind,
  type TrafficDropMetric,
} from './types/alerts';
import { vitalEventConditions } from './vitals_trend_esql';

const EXCEPTION_STACKTRACE_FIELD = MOBILE_FIELDS.exceptionStacktrace;

export interface AlertTemplateDefaults {
  threshold: number;
  minSamples: number;
  every: string;
  lookback: string;
}

const DEFAULT_JS_ERROR_RATE_THRESHOLD = 0.05;
const DEFAULT_ERROR_GROUP_SPIKE_THRESHOLD = 10;
const DEFAULT_TRAFFIC_DROP_THRESHOLD = 5;
const DEFAULT_MOBILE_CRASH_FREE_THRESHOLD = 0.99;
const DEFAULT_MOBILE_HANG_RATE_THRESHOLD = 0.01;

/** Sensible threshold, sample floor and schedule defaults for one alert template. */
export const getAlertTemplateDefaults = (
  templateId: AlertTemplateId,
  options?: { vital?: AlertWebVital; freezeKind?: MobileFreezeKind }
): AlertTemplateDefaults => {
  switch (templateId) {
    case 'web_vital': {
      const vital = options?.vital ?? 'lcp';
      return {
        threshold: CORE_WEB_VITAL_THRESHOLDS[vital].needsImprovement,
        minSamples: 5,
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      };
    }
    case 'js_error_rate':
      return {
        threshold: DEFAULT_JS_ERROR_RATE_THRESHOLD,
        minSamples: 10,
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      };
    case 'error_group_spike':
      return {
        threshold: DEFAULT_ERROR_GROUP_SPIKE_THRESHOLD,
        minSamples: 1,
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      };
    case 'traffic_drop':
      return {
        threshold: DEFAULT_TRAFFIC_DROP_THRESHOLD,
        minSamples: 1,
        every: DEFAULT_ALERT_EVERY,
        lookback: TRAFFIC_DROP_DEFAULT_LOOKBACK,
      };
    case 'mobile_crash_free_sessions':
      return {
        threshold: DEFAULT_MOBILE_CRASH_FREE_THRESHOLD,
        minSamples: MIN_RANGE_USERS,
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      };
    case 'mobile_freeze_rate':
      return {
        threshold:
          (options?.freezeKind ?? 'anr') === 'anr'
            ? ANR_RATE_THRESHOLD
            : DEFAULT_MOBILE_HANG_RATE_THRESHOLD,
        minSamples: MIN_RANGE_USERS,
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      };
  }
};

export const isAlertTemplateId = (value: string): value is AlertTemplateId =>
  (ALERT_TEMPLATE_IDS as readonly string[]).includes(value);

/** Canonical, deduplicated list of optional grouping dimensions. */
const normalizeGroupBy = (groupBy?: readonly AlertGroupByField[]): AlertGroupByField[] => {
  if (!groupBy?.length) {
    return [];
  }
  const selected = new Set(groupBy);
  return ALERT_GROUP_BY_FIELDS.filter((field) => selected.has(field));
};

const clampMaxGroups = (maxGroups?: number): number => {
  if (maxGroups === undefined || !Number.isFinite(maxGroups)) {
    return DEFAULT_ALERT_MAX_GROUPS;
  }
  return Math.min(MAX_ALERT_GROUPS, Math.max(1, Math.trunc(maxGroups)));
};

const normalizeMinSamples = (minSamples: number | undefined, fallback: number): number => {
  if (minSamples === undefined || !Number.isFinite(minSamples)) {
    return fallback;
  }
  return Math.max(1, Math.trunc(minSamples));
};

/** Same page normalization as `overview_filters_esql.ts`: route template first, else URL without query/non-route hash. */
const browserPageExpr = (): string => {
  const url = `TRIM(TO_STRING(${SOURCE_URL_FIELD}))`;
  const withoutQuery = `REPLACE(${url}, ${escapeStringValue('\\?[^#]*')}, "")`;
  const path = `REPLACE(${withoutQuery}, ${escapeStringValue('^([^#]*)#(?!/).*$')}, "$1")`;
  const normalizedUrl = `CASE(${path} IN ("", "null"), null, ${path})`;
  return `COALESCE(${cleanedValue(SOURCE_URL_TEMPLATE_FIELD)}, ${normalizedUrl})`;
};

const environmentExpr = (): string =>
  `COALESCE(${ENVIRONMENT_FIELDS.map(cleanedValue).join(', ')})`;

const browserVersionExpr = (): string =>
  `COALESCE(${SOURCE_APP_VERSION_FIELDS.map(cleanedValue).join(', ')})`;

const browserGroupExpr = (field: AlertGroupByField): string => {
  switch (field) {
    case 'page':
      return browserPageExpr();
    case 'version':
      return browserVersionExpr();
    case 'environment':
      return environmentExpr();
  }
};

const mobileGroupExpr = (field: AlertGroupByField): string => {
  switch (field) {
    case 'page':
      return cleanedValue(MOBILE_FIELDS.screenName);
    case 'version':
      return cleanedValue(MOBILE_FIELDS.serviceVersion);
    case 'environment':
      return environmentExpr();
  }
};

const esqlStringList = (values: readonly string[]): string =>
  values.map(escapeStringValue).join(', ');

/** The `error_group` the ES|QL computes: the hex SHA-256 of `<type>|<stack trace>`. */
export const getErrorGroupId = (errorType: string, errorStacktrace: string): string =>
  new Sha256().update(`${errorType}|${errorStacktrace}`, 'utf8').digest('hex');

const mobileDocumentConditions = ({
  serviceName,
  environment,
  osName,
  release,
}: {
  serviceName: string;
  environment?: string;
  osName?: string;
  release?: string;
}): string[] => {
  const hasMobileSdk = `${MOBILE_FIELDS.sdkName} IN (${esqlStringList(MOBILE_SDK_NAMES)})`;
  const isElasticMobile = `(${MOBILE_FIELDS.distroName} == ${escapeStringValue(
    ELASTIC_DISTRO_NAME
  )} AND ${MOBILE_FIELDS.osName} IN (${esqlStringList(MOBILE_OS_NAMES)}))`;
  const isNotBrowser = `COALESCE(${TELEMETRY_SDK_LANGUAGE}, "") != ${escapeStringValue(
    BROWSER_SDK_LANGUAGE
  )}`;

  const conditions: string[] = [
    `(${hasMobileSdk} OR ${isElasticMobile})`,
    isNotBrowser,
    `${MOBILE_FIELDS.serviceName} == ${escapeStringValue(serviceName)}`,
  ];
  const envCondition = esqlEnvironmentCondition(environment, ENVIRONMENT_FIELDS);
  if (envCondition) {
    conditions.push(envCondition);
  }
  if (osName) {
    conditions.push(`${MOBILE_FIELDS.osName} == ${escapeStringValue(osName)}`);
  }
  if (release) {
    conditions.push(`${MOBILE_FIELDS.serviceVersion} == ${escapeStringValue(release)}`);
  }
  return conditions;
};

const mobileAndroidCondition = (): string =>
  `(${MOBILE_FIELDS.osName} IN (${esqlStringList(
    OS_NAMES_BY_PLATFORM.android
  )}) OR ${MOBILE_FIELDS.sdkName} == ${escapeStringValue(MOBILE_SDK_NAME_BY_PLATFORM.android)})`;

const mobileNormalizedSessionExpr = (): string =>
  `TO_LOWER(CASE(${MOBILE_FIELDS.sessionId} != "", ${MOBILE_FIELDS.sessionId}, null))`;

export const isMobileAlertTemplate = (templateId: AlertTemplateId): boolean =>
  templateId === 'mobile_crash_free_sessions' || templateId === 'mobile_freeze_rate';

export interface AlertViewUrlOptions {
  spaceId?: string;
  /** Kibana's public URL, so links in notifications resolve outside Kibana; relative without it. */
  publicBaseUrl?: string;
}

/** Builds the space-aware link to the Digital Experience view for an alert's context. */
export const buildAlertViewUrl = (
  input: CreateAlertRuleInput,
  options?: AlertViewUrlOptions
): string => {
  const isMobile = isMobileAlertTemplate(input.templateId);
  const encodedFilters =
    'filters' in input && input.filters ? encodeOverviewFilters(input.filters) : undefined;
  const appPath = buildDigitalExperienceAppPath({
    serviceName: input.serviceName,
    source: 'otel',
    tab: input.templateId === 'error_group_spike' ? 'errors' : 'overview',
    ...(isMobile ? { applicationType: 'mobile' } : {}),
    ...(input.environment && input.environment !== ENVIRONMENT_ALL_VALUE
      ? { environment: input.environment }
      : {}),
    ...('osName' in input && input.osName ? { osName: input.osName } : {}),
    ...('release' in input && input.release ? { release: input.release } : {}),
    ...(encodedFilters ? { filters: encodedFilters } : {}),
  });
  return addSpaceIdToPath(options?.publicBaseUrl ?? '', options?.spaceId, appPath);
};

/**
 * Builds a locator-backed Digital Experience URL for a firing alert, preserving the rule's
 * filters while narrowing to the firing group and the alert's time window.
 */
export const buildAlertGroupViewUrl = ({
  serviceName,
  templateId,
  baseViewUrl,
  groupValues,
  rangeFrom,
  rangeTo,
  spaceId,
}: {
  serviceName: string;
  templateId: AlertTemplateId | null;
  baseViewUrl?: string;
  groupValues?: Record<string, string>;
  rangeFrom?: string;
  rangeTo?: string;
  spaceId?: string;
}): string => {
  const parsedQuery = baseViewUrl?.includes('?')
    ? qs.parse(baseViewUrl.slice(baseViewUrl.indexOf('?') + 1))
    : {};
  const isMobile =
    (templateId !== null && isMobileAlertTemplate(templateId)) ||
    parsedQuery.applicationType === 'mobile';
  const baseFilters =
    typeof parsedQuery.filters === 'string' ? readOverviewFilters(parsedQuery.filters) : {};
  const mergedFilters = { ...baseFilters };
  if (!isMobile && groupValues?.page) {
    mergedFilters.pageUrl = [{ value: groupValues.page, exclude: false }];
  }
  if (!isMobile && groupValues?.version) {
    mergedFilters.appVersion = [{ value: groupValues.version, exclude: false }];
  }
  const encodedFilters = isMobile ? undefined : encodeOverviewFilters(mergedFilters);
  const environment =
    groupValues?.environment ||
    (typeof parsedQuery.environment === 'string' ? parsedQuery.environment : undefined);
  const osName = typeof parsedQuery.osName === 'string' ? parsedQuery.osName : undefined;
  const release =
    (isMobile ? groupValues?.version : undefined) ||
    (typeof parsedQuery.release === 'string' ? parsedQuery.release : undefined);

  const appPath = buildDigitalExperienceAppPath({
    serviceName,
    source: 'otel',
    tab: templateId === 'error_group_spike' ? 'errors' : 'overview',
    ...(isMobile ? { applicationType: 'mobile' } : {}),
    ...(environment && environment !== ENVIRONMENT_ALL_VALUE ? { environment } : {}),
    ...(osName ? { osName } : {}),
    ...(release ? { release } : {}),
    ...(encodedFilters ? { filters: encodedFilters } : {}),
    ...(rangeFrom ? { rangeFrom } : {}),
    ...(rangeTo ? { rangeTo } : {}),
  });
  return addSpaceIdToPath('', spaceId, appPath);
};

/** Builds a space-aware link to a sample session's details page, optionally focused on its replay. */
export const buildAlertSessionUrl = ({
  serviceName,
  sessionId,
  rangeFrom,
  rangeTo,
  environment,
  focusReplay,
  spaceId,
}: {
  serviceName: string;
  sessionId: string;
  rangeFrom?: string;
  rangeTo?: string;
  environment?: string;
  focusReplay?: boolean;
  spaceId?: string;
}): string => {
  const query = qs.stringify({
    source: 'otel',
    ...(environment && environment !== ENVIRONMENT_ALL_VALUE ? { environment } : {}),
    ...(rangeFrom ? { rangeFrom } : {}),
    ...(rangeTo ? { rangeTo } : {}),
    ...(focusReplay ? { focus: 'replay' } : {}),
  });
  const appPath = `/app/${DIGITAL_EXPERIENCE_FEATURE_ID}/${encodeURIComponent(
    serviceName
  )}/sessions/${encodeURIComponent(sessionId)}?${query}`;
  return addSpaceIdToPath('', spaceId, appPath);
};

const buildViewUrlEsqlExpr = (
  baseViewUrl: string,
  groupBy: readonly AlertGroupByField[],
  isMobile: boolean
): string => {
  const queryIndex = baseViewUrl.indexOf('?');
  const baseQuery = queryIndex === -1 ? {} : qs.parse(baseViewUrl.slice(queryIndex + 1));
  const parts: string[] = [
    escapeStringValue(`${baseViewUrl}${queryIndex === -1 ? '?' : '&'}rangeFrom=`),
    'TO_STRING(?_tstart)',
    escapeStringValue('&rangeTo='),
    'TO_STRING(?_tend)',
  ];
  // A rule scoped to an environment or release only produces that group value, already in the URL.
  if (groupBy.includes('environment') && !baseQuery.environment) {
    parts.push(escapeStringValue('&environment='), 'environment');
  }
  if (isMobile && groupBy.includes('version') && !baseQuery.release) {
    parts.push(escapeStringValue('&release='), 'version');
  }
  return `CONCAT(${parts.join(', ')})`;
};

/** The tag naming a rule's application; `undefined` when the name is too long for a tag. */
export const buildAlertAppTag = (serviceName: string): string | undefined => {
  const appTag = `${DIGITAL_EXPERIENCE_ALERT_APP_TAG_PREFIX}${serviceName}`;
  return appTag.length <= MAX_TAG_LENGTH ? appTag : undefined;
};

/** Tags attached to every Digital Experience rule so the app can list and classify its own rules. */
export const buildAlertRuleTags = (templateId: AlertTemplateId, serviceName: string): string[] => {
  const appTag = buildAlertAppTag(serviceName);
  return [
    DIGITAL_EXPERIENCE_ALERT_TAG,
    `${DIGITAL_EXPERIENCE_ALERT_TEMPLATE_TAG_PREFIX}${templateId}`,
    ...(appTag ? [appTag] : []),
  ];
};

export const alertTemplateIdFromTags = (tags?: readonly string[]): AlertTemplateId | null => {
  const tagged = tags?.find((tag) => tag.startsWith(DIGITAL_EXPERIENCE_ALERT_TEMPLATE_TAG_PREFIX));
  if (!tagged) {
    return null;
  }
  const id = tagged.slice(DIGITAL_EXPERIENCE_ALERT_TEMPLATE_TAG_PREFIX.length);
  return isAlertTemplateId(id) ? id : null;
};

export const alertServiceNameFromTags = (tags?: readonly string[]): string | null => {
  const tagged = tags?.find((tag) => tag.startsWith(DIGITAL_EXPERIENCE_ALERT_APP_TAG_PREFIX));
  if (!tagged) {
    return null;
  }
  const name = tagged.slice(DIGITAL_EXPERIENCE_ALERT_APP_TAG_PREFIX.length);
  return name.length > 0 ? name : null;
};

export const alertServiceNameFromQuery = (query: string): string | null => {
  const match =
    query.match(/resource\.attributes\.service\.name\s*==\s*"((?:\\.|[^"\\])+)"/) ??
    query.match(/service\.name\s*==\s*"((?:\\.|[^"\\])+)"/);
  if (!match) {
    return null;
  }
  return match[1].replace(/\\(["\\])/g, '$1');
};

export const alertServiceNameFromRule = (
  rule: Pick<RuleResponse, 'metadata' | 'query'>
): string | null =>
  alertServiceNameFromTags(rule.metadata.tags) ?? alertServiceNameFromQuery(rule.query.base);

// Saving a rule in the Rules page's ES|QL mode clears its builder type, so fall back to our tags.
export const isDigitalExperienceRule = ({ metadata }: Pick<RuleResponse, 'metadata'>): boolean =>
  metadata.builder?.type === DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE ||
  (Boolean(metadata.tags?.includes(DIGITAL_EXPERIENCE_ALERT_TAG)) &&
    alertTemplateIdFromTags(metadata.tags) !== null);

const formatGroupSuffix = (
  groupBy: readonly AlertGroupByField[],
  includeErrorGroup = false
): string => {
  const parts: string[] = [];
  if (includeErrorGroup) {
    parts.push('error={{data.exception_type}}');
  }
  for (const field of groupBy) {
    parts.push(`${field}={{data.${field}}}`);
  }
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
};

const defaultRuleName = (
  input: CreateAlertRuleInput,
  resolved: { vital?: AlertWebVital; metric?: TrafficDropMetric; freezeKind?: MobileFreezeKind }
): string => {
  switch (input.templateId) {
    case 'web_vital':
      return `${(resolved.vital ?? 'lcp').toUpperCase()} p75 — ${input.serviceName}`;
    case 'js_error_rate':
      return `JS error rate — ${input.serviceName}`;
    case 'error_group_spike':
      return input.errorType
        ? `Error group spike (${input.errorType}) — ${input.serviceName}`
        : `Error group spike — ${input.serviceName}`;
    case 'traffic_drop':
      return resolved.metric === 'page_loads'
        ? `Page loads drop — ${input.serviceName}`
        : `Sessions drop — ${input.serviceName}`;
    case 'mobile_crash_free_sessions':
      return `Crash-free sessions — ${input.serviceName}`;
    case 'mobile_freeze_rate':
      return `${resolved.freezeKind === 'hang' ? 'Hang' : 'ANR'} rate — ${input.serviceName}`;
  }
};

const truncate = (value: string, maxLength: number): string =>
  value.length <= maxLength ? value : value.slice(0, maxLength);

const appendGroupEvalAndWhere = (
  lines: string[],
  groupBy: readonly AlertGroupByField[],
  groupExprOf: (field: AlertGroupByField) => string,
  extraEvals: readonly string[] = [],
  extraConditions: readonly string[] = []
): void => {
  const evals = [...groupBy.map((field) => `${field} = ${groupExprOf(field)}`), ...extraEvals];
  if (evals.length > 0) {
    lines.push(`| EVAL ${evals.join(', ')}`);
  }
  const conditions = [...groupBy.map((field) => `${field} IS NOT NULL`), ...extraConditions];
  if (conditions.length > 0) {
    lines.push(`| WHERE ${conditions.join(' AND ')}`);
  }
};

const formatByClause = (
  applicationField: string,
  groupBy: readonly AlertGroupByField[],
  extraGroupColumns: readonly string[] = []
): string => [`application = ${applicationField}`, ...groupBy, ...extraGroupColumns].join(', ');

const buildRecovery = ({
  templateId,
  recoveryThreshold,
}: CreateAlertRuleInput): CreateRuleData['recovery'] => {
  if (recoveryThreshold === undefined || !Number.isFinite(recoveryThreshold)) {
    return { strategy: recoveryStrategy.no_breach };
  }
  const operator = getAlertTemplateComparison(templateId) === 'gt' ? '<=' : '>=';
  return {
    strategy: recoveryStrategy.condition,
    segment: `WHERE value ${operator} ${recoveryThreshold} | DROP ${ALERT_RULE_INPUT_FIELD}`,
  };
};

/** Builds a Universal Alerting `CreateRuleData` payload for any Digital Experience alert template. */
export const buildAlertRuleData = (
  input: CreateAlertRuleInput,
  options?: AlertViewUrlOptions
): CreateRuleData => {
  const vital: AlertWebVital | undefined =
    input.templateId === 'web_vital' ? (input.vital ?? 'lcp') : undefined;
  const metric: TrafficDropMetric | undefined =
    input.templateId === 'traffic_drop' ? (input.metric ?? 'sessions') : undefined;
  const freezeKind: MobileFreezeKind | undefined =
    input.templateId === 'mobile_freeze_rate' ? (input.freezeKind ?? 'anr') : undefined;

  const defaults = getAlertTemplateDefaults(input.templateId, { vital, freezeKind });
  const threshold =
    input.threshold !== undefined && Number.isFinite(input.threshold)
      ? input.threshold
      : defaults.threshold;
  const minSamples = normalizeMinSamples(input.minSamples, defaults.minSamples);
  const every = input.every ?? defaults.every;
  const lookback = input.lookback ?? defaults.lookback;
  const groupBy = normalizeGroupBy(input.groupBy);
  const maxGroups = clampMaxGroups(input.maxGroups);
  const viewUrl = buildAlertViewUrl(input, options);
  const viewUrlExpr = buildViewUrlEsqlExpr(
    viewUrl,
    groupBy,
    isMobileAlertTemplate(input.templateId)
  );
  const contextFields = `threshold = ${threshold}, range_from = TO_STRING(?_tstart), range_to = TO_STRING(?_tend), view_url = ${viewUrlExpr}, sample_sessions = MV_SLICE(sample_sessions, 0, ${
    MAX_ALERT_SAMPLE_SESSIONS - 1
  })`;
  const contextEval = `| EVAL ${contextFields}`;

  const routingTags =
    input.routingTags && input.routingTags.length > 0
      ? [...input.routingTags]
      : [DIGITAL_EXPERIENCE_ALERT_TAG];

  let baseQuery: string;
  let breachSegment: string;
  let groupingFields: string[] = ['application', ...groupBy];
  let description: string;
  let reasonTemplate: string;
  let noData: CreateRuleData['no_data'] = { strategy: noDataStrategy.ignore };

  const groupSuffix = formatGroupSuffix(groupBy, input.templateId === 'error_group_spike');

  if (input.templateId === 'web_vital') {
    const resolvedVital = vital ?? 'lcp';
    const filters = input.filters ?? {};
    const lines = [
      NULLIFY_UNMAPPED_FIELDS,
      `FROM ${OTEL_TELEMETRY_LOGS_INDEX}`,
      `| WHERE ${vitalEventConditions(resolvedVital, {
        serviceName: input.serviceName,
        environment: input.environment,
      }).join(' AND ')}`,
    ];
    appendGroupEvalAndWhere(
      lines,
      groupBy,
      browserGroupExpr,
      [`session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`, ...esqlFilterEvals(filters)],
      [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)]
    );
    lines.push(
      `| STATS value = PERCENTILE(TO_DOUBLE(attributes.browser.web_vital.value), 75), samples = COUNT(*), sample_sessions = VALUES(session_id) WHERE TO_DOUBLE(attributes.browser.web_vital.value) > ${threshold} BY ${formatByClause(
        SOURCE_SERVICE_NAME_FIELD,
        groupBy
      )}`,
      contextEval
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE samples >= ${minSamples} AND value > ${threshold} | SORT value DESC | LIMIT ${maxGroups}`;
    description = `p75 ${resolvedVital.toUpperCase()} > ${threshold} (min ${minSamples} samples)`;
    reasonTemplate = `p75 ${resolvedVital.toUpperCase()} on {{data.application}}${groupSuffix} is {{data.value}} (threshold: {{data.threshold}}, samples: {{data.samples}}) — {{data.view_url}}`;
  } else if (input.templateId === 'js_error_rate') {
    const filters = input.filters ?? {};
    const appConditions = applicationConditions({
      serviceName: input.serviceName,
      environment: input.environment,
    });
    const eventFilter = `${SOURCE_EVENT_NAME_FIELD} IN (${esqlStringList([
      EVENT_EXCEPTION,
      EVENT_NAVIGATION,
      EVENT_NAVIGATION_TIMING,
    ])})`;
    const lines = [
      NULLIFY_UNMAPPED_FIELDS,
      `FROM ${OTEL_TELEMETRY_LOGS_INDEX}`,
      `| WHERE ${[...appConditions, eventFilter].join(' AND ')}`,
    ];
    appendGroupEvalAndWhere(
      lines,
      groupBy,
      browserGroupExpr,
      [`session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`, ...esqlFilterEvals(filters)],
      [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)]
    );
    lines.push(
      `| STATS errors = COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(
        EVENT_EXCEPTION
      )}, nav_views = COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(
        EVENT_NAVIGATION
      )}, load_views = COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(
        EVENT_NAVIGATION_TIMING
      )}, sample_sessions = VALUES(session_id) WHERE ${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(
        EVENT_EXCEPTION
      )} BY ${formatByClause(SOURCE_SERVICE_NAME_FIELD, groupBy)}`,
      `| EVAL samples = CASE(nav_views > 0, nav_views, load_views)`,
      `| EVAL value = CASE(samples > 0, TO_DOUBLE(errors) / samples, null), ${contextFields}`,
      `| DROP nav_views, load_views`
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE samples >= ${minSamples} AND value > ${threshold} | SORT value DESC | LIMIT ${maxGroups}`;
    description = `JS error rate > ${threshold} (min ${minSamples} page views)`;
    reasonTemplate = `JS error rate on {{data.application}}${groupSuffix} is {{data.value}} (threshold: {{data.threshold}}, page views: {{data.samples}}) — {{data.view_url}}`;
  } else if (input.templateId === 'error_group_spike') {
    const filters = input.filters ?? {};
    const appConditions = applicationConditions({
      serviceName: input.serviceName,
      environment: input.environment,
    });
    const lines = [
      NULLIFY_UNMAPPED_FIELDS,
      `FROM ${OTEL_TELEMETRY_LOGS_INDEX}`,
      `| WHERE ${[
        ...appConditions,
        `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(EVENT_EXCEPTION)}`,
      ].join(' AND ')}`,
    ];
    // Matches the Errors tab identity (elastic/rum-dev#49): missing and empty stack traces share one group per type.
    const errorEvals = [
      `session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`,
      `exception_type = COALESCE(TO_STRING(${SOURCE_EXCEPTION_TYPE_FIELD}), "")`,
      `exception_stacktrace = COALESCE(TO_STRING(${EXCEPTION_STACKTRACE_FIELD}), "")`,
      ...esqlFilterEvals(filters),
    ];
    const errorConditions = [
      ...(input.errorType !== undefined
        ? [`exception_type == ${escapeStringValue(input.errorType)}`]
        : []),
      ...esqlDocumentConditions(filters),
      ...esqlLogConditions(filters),
    ];
    appendGroupEvalAndWhere(lines, groupBy, browserGroupExpr, errorEvals, errorConditions);
    lines.push(
      `| EVAL error_group = SHA256(CONCAT(exception_type, "|", exception_stacktrace))`,
      // Matching the hash keeps long stack traces out of the query, which has a length limit.
      ...(input.errorGroupId !== undefined
        ? [`| WHERE error_group == ${escapeStringValue(input.errorGroupId)}`]
        : []),
      `| STATS value = COUNT(*), samples = COUNT(*), exception_message = LAST(TO_STRING(${SOURCE_EXCEPTION_MESSAGE_FIELD}), @timestamp), sample_sessions = VALUES(session_id) BY ${formatByClause(
        SOURCE_SERVICE_NAME_FIELD,
        groupBy,
        ['error_group', 'exception_type']
      )}`,
      contextEval
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE value > ${threshold} | SORT value DESC | LIMIT ${maxGroups}`;
    groupingFields = ['application', ...groupBy, 'error_group'];
    description = input.errorType
      ? `${input.errorType} occurrences > ${threshold}`
      : `Error group occurrences > ${threshold}`;
    reasonTemplate = `Error group spike on {{data.application}}${groupSuffix}: {{data.value}} occurrences (threshold: {{data.threshold}}, samples: {{data.samples}}) — {{data.view_url}}`;
  } else if (input.templateId === 'traffic_drop') {
    const resolvedMetric = metric ?? 'sessions';
    const filters = input.filters ?? {};
    const appConditions = applicationConditions({
      serviceName: input.serviceName,
      environment: input.environment,
    });
    // Trace spans carry third-party XHR/script URLs in url.full, so scope page-grouped sessions to browser logs.
    const includeTraces = resolvedMetric === 'sessions' && !groupBy.includes('page');
    const source = includeTraces
      ? `${OTEL_TELEMETRY_LOGS_INDEX}, ${OTEL_TRACES_INDEX}`
      : OTEL_TELEMETRY_LOGS_INDEX;
    const baseWhere =
      resolvedMetric === 'page_loads'
        ? [
            ...appConditions,
            `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`,
          ]
        : groupBy.includes('page')
          ? [
              ...appConditions,
              // Resource timing events put asset/API URLs in url.full rather than the page URL.
              `COALESCE(${SOURCE_EVENT_NAME_FIELD} != "browser.resource_timing", true)`,
            ]
          : appConditions;
    const lines = [NULLIFY_UNMAPPED_FIELDS, `FROM ${source}`, `| WHERE ${baseWhere.join(' AND ')}`];
    // Split the lookback window in half: prior half = baseline ("normal traffic"), current half = live traffic.
    const isCurrentHalfExpr =
      'DATE_DIFF("millisecond", TO_DATETIME(?_tstart), @timestamp) * 2 >= DATE_DIFF("millisecond", TO_DATETIME(?_tstart), TO_DATETIME(?_tend))';
    const extraEvals = [
      `is_current_half = ${isCurrentHalfExpr}`,
      `session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`,
      ...esqlFilterEvals(filters),
    ];
    const logConditions = esqlLogConditions(filters);
    const extraConditions = [
      ...esqlDocumentConditions(filters),
      ...(resolvedMetric === 'page_loads' ? esqlPageLoadConditions(filters) : []),
      ...(logConditions.length > 0
        ? includeTraces
          ? [`(${SOURCE_EVENT_NAME_FIELD} IS NULL OR (${logConditions.join(' AND ')}))`]
          : logConditions
        : []),
    ];
    appendGroupEvalAndWhere(lines, groupBy, browserGroupExpr, extraEvals, extraConditions);
    const statsClause =
      resolvedMetric === 'sessions'
        ? 'value = COUNT_DISTINCT(session_id) WHERE is_current_half, samples = COUNT_DISTINCT(session_id) WHERE NOT is_current_half, sample_sessions = VALUES(session_id) WHERE is_current_half'
        : 'value = COUNT(*) WHERE is_current_half, samples = COUNT(*) WHERE NOT is_current_half, sample_sessions = VALUES(session_id) WHERE is_current_half';
    lines.push(
      `| STATS ${statsClause} BY ${formatByClause(SOURCE_SERVICE_NAME_FIELD, groupBy)}`,
      // Keep groups only when prior traffic was high enough to judge or current traffic is healthy;
      // combined with keep_last, sustained outages stay firing until traffic recovers above threshold.
      `| WHERE samples >= ${minSamples} OR value >= ${threshold}`,
      contextEval
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE value < ${threshold} | SORT value ASC | LIMIT ${maxGroups}`;
    noData = { strategy: noDataStrategy.keep_last };
    const metricLabel = resolvedMetric === 'page_loads' ? 'Page loads' : 'Sessions';
    description = `${metricLabel} < ${threshold} (min ${minSamples} prior baseline)`;
    reasonTemplate = `${metricLabel} on {{data.application}}${groupSuffix} dropped to {{data.value}} (floor: {{data.threshold}}, prior baseline: {{data.samples}}) — {{data.view_url}}`;
  } else if (input.templateId === 'mobile_crash_free_sessions') {
    const lines = [
      NULLIFY_UNMAPPED_FIELDS,
      `FROM ${OTEL_TRACES_INDEX}, ${OTEL_LOGS_INDEX}`,
      `| WHERE ${mobileDocumentConditions({
        serviceName: input.serviceName,
        environment: input.environment,
        osName: input.osName,
        release: input.release,
      }).join(' AND ')}`,
    ];
    // Native crashes only; fatal React Native JS errors are excluded per elastic/rum-dev#64.
    const isNativeCrash = `${MOBILE_FIELDS.eventName} IN (${esqlStringList(
      CRASH_EVENTS
    )}) AND NOT COALESCE(${MOBILE_FIELDS.exceptionType} LIKE ${escapeStringValue(
      `*${JAVASCRIPT_EXCEPTION_SUFFIX}`
    )} OR ${MOBILE_FIELDS.exceptionSource} == ${escapeStringValue(
      JAVASCRIPT_EXCEPTION_SOURCE
    )}, false)`;
    appendGroupEvalAndWhere(lines, groupBy, mobileGroupExpr, [
      `session_id = ${mobileNormalizedSessionExpr()}`,
      `is_native_crash = ${isNativeCrash}`,
    ]);
    lines.push(
      `| STATS samples = COUNT_DISTINCT(session_id), crashed_sessions = COUNT_DISTINCT(session_id) WHERE is_native_crash, sample_sessions = VALUES(session_id) WHERE is_native_crash BY ${formatByClause(
        MOBILE_FIELDS.serviceName,
        groupBy
      )}`,
      `| EVAL value = CASE(samples > 0, GREATEST(0.0, 1.0 - TO_DOUBLE(crashed_sessions) / samples), null), ${contextFields}`
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE samples >= ${minSamples} AND value < ${threshold} | SORT value ASC | LIMIT ${maxGroups}`;
    description = `Crash-free sessions < ${threshold} (min ${minSamples} sessions)`;
    reasonTemplate = `Crash-free sessions on {{data.application}}${groupSuffix} dropped to {{data.value}} (target: {{data.threshold}}, sessions: {{data.samples}}) — {{data.view_url}}`;
  } else {
    const resolvedKind = freezeKind ?? 'anr';
    const platformCondition =
      resolvedKind === FREEZE_KINDS.anr
        ? mobileAndroidCondition()
        : `NOT ${mobileAndroidCondition()}`;
    const lines = [
      NULLIFY_UNMAPPED_FIELDS,
      `FROM ${OTEL_TRACES_INDEX}, ${OTEL_LOGS_INDEX}`,
      `| WHERE ${[
        ...mobileDocumentConditions({
          serviceName: input.serviceName,
          environment: input.environment,
          osName: input.osName,
          release: input.release,
        }),
        platformCondition,
      ].join(' AND ')}`,
    ];
    const isFreezeExpr =
      resolvedKind === FREEZE_KINDS.anr
        ? `TO_STRING(${MOBILE_FIELDS.errorKind}) == ${escapeStringValue(
            FREEZE_KINDS.anr
          )} AND COALESCE(TO_BOOLEAN(${MOBILE_FIELDS.errorUserPerceived}), true)`
        : `TO_STRING(${MOBILE_FIELDS.errorKind}) == ${escapeStringValue(FREEZE_KINDS.hang)}`;
    const installationExpr = `CASE(${MOBILE_FIELDS.installationId} != "", ${MOBILE_FIELDS.installationId}, null)`;
    appendGroupEvalAndWhere(lines, groupBy, mobileGroupExpr, [
      `session_id = ${mobileNormalizedSessionExpr()}`,
      `entity_id = COALESCE(${installationExpr}, ${mobileNormalizedSessionExpr()})`,
      `is_freeze = ${isFreezeExpr}`,
    ]);
    lines.push(
      `| STATS samples = COUNT_DISTINCT(entity_id), affected = COUNT_DISTINCT(entity_id) WHERE is_freeze, sample_sessions = VALUES(session_id) WHERE is_freeze BY ${formatByClause(
        MOBILE_FIELDS.serviceName,
        groupBy
      )}`,
      `| EVAL value = CASE(samples > 0, LEAST(TO_DOUBLE(affected) / samples, 1.0), null), ${contextFields}`
    );
    baseQuery = lines.join('\n');
    breachSegment = `WHERE samples >= ${minSamples} AND value > ${threshold} | SORT value DESC | LIMIT ${maxGroups}`;
    const label = resolvedKind === 'anr' ? 'ANR' : 'Hang';
    description = `${label} rate > ${threshold} (min ${minSamples} users)`;
    reasonTemplate = `${label} rate on {{data.application}}${groupSuffix} is {{data.value}} (threshold: {{data.threshold}}, users: {{data.samples}}) — {{data.view_url}}`;
  }

  const name = truncate(
    input.name?.trim() || defaultRuleName(input, { vital, metric, freezeKind }),
    MAX_NAME_LENGTH
  );

  return {
    kind: 'alert',
    enabled: input.enabled ?? true,
    metadata: {
      name,
      description: truncate(description, MAX_DESCRIPTION_LENGTH),
      tags: buildAlertRuleTags(input.templateId, input.serviceName),
      routing_tags: routingTags,
      builder: { type: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE },
    },
    reason: { template: reasonTemplate },
    time_field: '@timestamp',
    schedule: { every, lookback },
    query: {
      base: `${baseQuery}\n${buildAlertRuleInputEval(input)}`,
      // Keeps the settings column out of the alert data.
      breach: { segment: `${breachSegment} | DROP ${ALERT_RULE_INPUT_FIELD}` },
    },
    recovery: buildRecovery(input),
    no_data: noData,
    grouping: { fields: groupingFields },
  };
};
