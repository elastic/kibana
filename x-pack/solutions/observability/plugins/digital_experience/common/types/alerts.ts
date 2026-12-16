/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreWebVital } from '../core_web_vitals';
import type { FreezeKind } from '../mobile/fields';
import type { OverviewFilters } from '../overview_filters';
import type { MobilePlatform } from './applications';

/** Tag identifying Digital Experience rules and their default routing tag for action policies. */
export const DIGITAL_EXPERIENCE_ALERT_TAG = 'digital-experience' as const;

export const ALERT_RULES_STATUS_ENDPOINT =
  'GET /internal/digital_experience/alerts/status' as const;
export const ALERT_RULES_LIST_ENDPOINT = 'GET /internal/digital_experience/alerts' as const;
export const ALERT_RULES_CREATE_ENDPOINT = 'POST /internal/digital_experience/alerts' as const;
export const ALERT_RULES_PREVIEW_ENDPOINT =
  'POST /internal/digital_experience/alerts/preview' as const;
export const ALERT_RULES_HISTORY_ENDPOINT =
  'GET /internal/digital_experience/alerts/history' as const;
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

export const ALERT_LOOKBACKS = ['5m', '15m', '30m', '1h', '6h', '12h', '24h'] as const;
export type AlertLookback = (typeof ALERT_LOOKBACKS)[number];

export const isAlertLookback = (value: string): value is AlertLookback =>
  (ALERT_LOOKBACKS as readonly string[]).includes(value);

export const DEFAULT_ALERT_EVERY = '5m' as const;
export const DEFAULT_ALERT_LOOKBACK: AlertLookback = '15m';
export const TRAFFIC_DROP_DEFAULT_LOOKBACK: AlertLookback = '30m';
/** The longest window a preview evaluates, as it runs the rule's query as the user. */
export const MAX_ALERT_PREVIEW_LOOKBACK = '24h' as const;

const DURATION_UNIT_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/** A duration like `15m` in milliseconds, or `undefined` when it isn't one. */
export const durationToMs = (duration: string): number | undefined => {
  const match = /^(\d+)(s|m|h|d)$/.exec(duration);
  return match ? Number(match[1]) * DURATION_UNIT_MS[match[2]] : undefined;
};

export const DEFAULT_ALERT_MAX_GROUPS = 50;
export const MAX_ALERT_GROUPS = 100;
export const MAX_ALERT_SAMPLE_SESSIONS = 5;

interface BaseAlertRuleInput {
  serviceName: string;
  /** Optional rule name; a descriptive default is generated when omitted. */
  name?: string;
  /** Optional environment filter; all environments when unset. */
  environment?: string;
  /** Optional threshold; template default is used when omitted. */
  threshold?: number;
  /**
   * The value a group must get back to, at or below the threshold (at or above it for templates
   * that alert below), to recover; a group recovers as soon as it stops breaching when unset.
   */
  recoveryThreshold?: number;
  /** Minimum sample count required before alerting; template default is used when omitted. */
  minSamples?: number;
  /** Additional grouping dimensions beyond `application`. */
  groupBy?: AlertGroupByField[];
  /** Maximum groups returned per rule run (default 50, max 100). */
  maxGroups?: number;
  /** Evaluation interval (default `5m`). */
  every?: string;
  /** Lookback window (default `15m`, or `30m` for `traffic_drop`). */
  lookback?: string;
  /** Optional Universal Alerting routing tags; defaults to `[DIGITAL_EXPERIENCE_ALERT_TAG]`. */
  routingTags?: string[];
  /** Whether the created rule starts enabled (default `true`). */
  enabled?: boolean;
}

export interface WebVitalAlertInput extends BaseAlertRuleInput {
  templateId: 'web_vital';
  vital?: AlertWebVital;
  filters?: OverviewFilters;
  /**
   * The view's KQL query, which narrows the rule's documents as it does the view's; the ES|QL
   * `KQL()` reads it as the Overview and the Errors tab do.
   */
  kuery?: string;
}

export interface JsErrorRateAlertInput extends BaseAlertRuleInput {
  templateId: 'js_error_rate';
  filters?: OverviewFilters;
  /**
   * The view's KQL query, which narrows the rule's documents as it does the view's; the ES|QL
   * `KQL()` reads it as the Overview and the Errors tab do.
   */
  kuery?: string;
}

export interface ErrorGroupSpikeAlertInput extends BaseAlertRuleInput {
  templateId: 'error_group_spike';
  /** Optional `exception.type` (empty string matches missing/empty type). */
  errorType?: string;
  /**
   * Optional fingerprint of an error group of the Errors tab; scopes to that group of `errorType`,
   * a missing type when unset. A fingerprint rather than the stack trace keeps the query short.
   */
  errorGroupId?: string;
  filters?: OverviewFilters;
  /**
   * The view's KQL query, which narrows the rule's documents as it does the view's; the ES|QL
   * `KQL()` reads it as the Overview and the Errors tab do.
   */
  kuery?: string;
}

export interface TrafficDropAlertInput extends BaseAlertRuleInput {
  templateId: 'traffic_drop';
  metric?: TrafficDropMetric;
  filters?: OverviewFilters;
  /**
   * The view's KQL query, which narrows the rule's documents as it does the view's; the ES|QL
   * `KQL()` reads it as the Overview and the Errors tab do.
   */
  kuery?: string;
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
  /** The space-wide scan stopped before all rules could be checked for this application. */
  truncated?: boolean;
}

export interface DeleteAlertRuleResponse {
  id: string;
}

export type AlertThresholdComparison = 'gt' | 'lt';

export const getAlertTemplateComparison = (
  templateId: AlertTemplateId
): AlertThresholdComparison =>
  templateId === 'traffic_drop' || templateId === 'mobile_crash_free_sessions' ? 'lt' : 'gt';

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

export type AlertHistorySignal = 'lcp' | 'inp' | 'js' | 'traffic' | 'crash' | 'anr' | 'hang';

export interface AlertHistoryResponse {
  platforms?: MobilePlatform[];
  /** Seven days of complete 15-minute buckets, oldest first, in template units; null if insufficient data. */
  series: Partial<Record<AlertHistorySignal, Array<number | null>>>;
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
