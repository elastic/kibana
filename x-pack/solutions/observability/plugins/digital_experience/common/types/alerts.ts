/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreWebVital } from '../core_web_vitals';
import type { FreezeKind } from '../mobile/fields';
import type { OverviewFilters } from '../overview_filters';

/** Universal Alerting `metadata.builder.type` registered by Digital Experience. */
export const DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE = 'digital_experience' as const;

/** Tag stamped on every Digital Experience alert rule so the app can list its own rules. */
export const DIGITAL_EXPERIENCE_ALERT_TAG = 'digital-experience' as const;

/** Tag prefix recording which template created a rule, e.g. `digital-experience:template:web_vital`. */
export const DIGITAL_EXPERIENCE_ALERT_TEMPLATE_TAG_PREFIX = 'digital-experience:template:' as const;

/** Tag prefix recording which application a rule watches, when it fits Universal Alerting's tag cap. */
export const DIGITAL_EXPERIENCE_ALERT_APP_TAG_PREFIX = 'digital-experience:app:' as const;

export const ALERT_RULES_STATUS_ENDPOINT =
  'GET /internal/digital_experience/alerts/status' as const;
export const ALERT_RULES_LIST_ENDPOINT = 'GET /internal/digital_experience/alerts' as const;
export const ALERT_RULES_CREATE_ENDPOINT = 'POST /internal/digital_experience/alerts' as const;
export const ALERT_RULES_PREVIEW_ENDPOINT =
  'POST /internal/digital_experience/alerts/preview' as const;
export const ALERT_RULES_ACTIVE_ENDPOINT =
  'GET /internal/digital_experience/alerts/active' as const;
export const ALERT_RULE_SET_ENABLED_ENDPOINT =
  'PATCH /internal/digital_experience/alerts/{ruleId}' as const;
export const ALERT_RULE_DELETE_ENDPOINT =
  'DELETE /internal/digital_experience/alerts/{ruleId}' as const;

export const ALERT_TEMPLATE_IDS = [
  'web_vital',
  'js_error_rate',
  'error_group_spike',
  'traffic_drop',
  'mobile_crash_free_sessions',
  'mobile_freeze_rate',
] as const;

export type AlertTemplateId = (typeof ALERT_TEMPLATE_IDS)[number];

/** Optional dimensions added on top of `application` (which every template groups by). */
export const ALERT_GROUP_BY_FIELDS = ['page', 'version', 'environment'] as const;
export type AlertGroupByField = (typeof ALERT_GROUP_BY_FIELDS)[number];

/** Core Web Vitals supported by the `web_vital` alert template. */
export const ALERT_WEB_VITALS = ['lcp', 'inp', 'cls'] as const satisfies readonly CoreWebVital[];
export type AlertWebVital = (typeof ALERT_WEB_VITALS)[number];

/** Metrics supported by the `traffic_drop` alert template. */
export const TRAFFIC_DROP_METRICS = ['sessions', 'page_loads'] as const;
export type TrafficDropMetric = (typeof TRAFFIC_DROP_METRICS)[number];

export const MOBILE_FREEZE_KINDS = ['anr', 'hang'] as const satisfies readonly FreezeKind[];
export type MobileFreezeKind = (typeof MOBILE_FREEZE_KINDS)[number];

export const DEFAULT_ALERT_EVERY = '5m' as const;
export const DEFAULT_ALERT_LOOKBACK = '15m' as const;
export const TRAFFIC_DROP_DEFAULT_LOOKBACK = '30m' as const;
/** The windows a rule and its preview can look back over; the preview queries as the user. */
export const ALERT_LOOKBACKS = ['5m', '15m', '30m', '1h', '6h', '24h'] as const;
export type AlertLookback = (typeof ALERT_LOOKBACKS)[number];
export const isAlertLookback = (value: string): value is AlertLookback =>
  (ALERT_LOOKBACKS as readonly string[]).includes(value);

export const DEFAULT_ALERT_MAX_GROUPS = 50;
export const MAX_ALERT_GROUPS = 100;
export const MAX_ALERT_SAMPLE_SESSIONS = 5;

export const MAX_ALERT_ERROR_TYPE_LENGTH = 1024;
export const MAX_ALERT_ERROR_STACKTRACE_LENGTH = 4096;

interface BaseAlertRuleInput {
  serviceName: string;
  /** Optional rule name; a descriptive default is generated when omitted. */
  name?: string;
  /** Optional environment filter; all environments when unset. */
  environment?: string;
  /** Optional threshold; template default is used when omitted. */
  threshold?: number;
  /** Minimum sample count required before alerting; template default is used when omitted. */
  minSamples?: number;
  /** Additional grouping dimensions beyond `application`. */
  groupBy?: AlertGroupByField[];
  /** Maximum groups returned per rule run (default 50, max 100). */
  maxGroups?: number;
  /** Evaluation interval (default `5m`). */
  every?: string;
  /** Lookback window (default `15m`, or `30m` for `traffic_drop`). */
  lookback?: AlertLookback;
  /** Optional Universal Alerting routing tags; defaults to `[DIGITAL_EXPERIENCE_ALERT_TAG]`. */
  routingTags?: string[];
  /** Whether the created rule starts enabled (default `true`). */
  enabled?: boolean;
}

export interface WebVitalAlertInput extends BaseAlertRuleInput {
  templateId: 'web_vital';
  vital?: AlertWebVital;
  filters?: OverviewFilters;
}

export interface JsErrorRateAlertInput extends BaseAlertRuleInput {
  templateId: 'js_error_rate';
  filters?: OverviewFilters;
}

export interface ErrorGroupSpikeAlertInput extends BaseAlertRuleInput {
  templateId: 'error_group_spike';
  /** Optional `exception.type` (empty string matches missing/empty type). */
  errorType?: string;
  /**
   * Optional `exception.stacktrace` (empty string matches missing/empty stack trace); scopes to the
   * error group of `errorType`, a missing type when unset.
   */
  errorStacktrace?: string;
  filters?: OverviewFilters;
}

export interface TrafficDropAlertInput extends BaseAlertRuleInput {
  templateId: 'traffic_drop';
  metric?: TrafficDropMetric;
  filters?: OverviewFilters;
}

export interface MobileCrashFreeSessionsAlertInput extends BaseAlertRuleInput {
  templateId: 'mobile_crash_free_sessions';
  osName?: string;
  release?: string;
}

export interface MobileFreezeRateAlertInput extends BaseAlertRuleInput {
  templateId: 'mobile_freeze_rate';
  freezeKind?: MobileFreezeKind;
  osName?: string;
  release?: string;
}

export type CreateAlertRuleInput =
  | WebVitalAlertInput
  | JsErrorRateAlertInput
  | ErrorGroupSpikeAlertInput
  | TrafficDropAlertInput
  | MobileCrashFreeSessionsAlertInput
  | MobileFreezeRateAlertInput;

export interface AlertRuleSummary {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  templateId: AlertTemplateId | null;
  serviceName: string | null;
  every: string;
  lookback?: string;
  groupingFields: string[];
  tags: string[];
  routingTags: string[];
  query: string;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRulesStatusResponse {
  available: boolean;
}

export interface AlertRulesListResponse {
  available: boolean;
  rules: AlertRuleSummary[];
}

export interface DeleteAlertRuleResponse {
  id: string;
}

export type AlertThresholdComparison = 'gt' | 'lt';

export interface AlertPreviewRow {
  application: string;
  groupValues: Record<string, string>;
  value: number | null;
  samples: number;
  breaching: boolean;
  sampleSessionIds: string[];
}

export interface AlertRulePreviewResponse {
  query: string;
  threshold: number;
  minSamples: number;
  lookback: string;
  rangeFrom: string;
  rangeTo: string;
  comparison: AlertThresholdComparison;
  rows: AlertPreviewRow[];
}

export interface AlertSampleSession {
  sessionId: string;
  hasReplay: boolean;
  sessionUrl: string;
  replayUrl?: string;
}

export interface ActiveAlertSummary {
  id: string;
  episodeId: string;
  ruleId: string;
  ruleName: string;
  templateId: AlertTemplateId | null;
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
  sampleSessions: AlertSampleSession[];
}

export interface ActiveAlertsResponse {
  available: boolean;
  alerts: ActiveAlertSummary[];
  countsByServiceName: Record<string, number>;
}
