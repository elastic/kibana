/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts, KibanaRequest, RootSchema } from '@kbn/core/server';

export const NIGHTSHIFT_DETECTION_SNAPSHOT_EVENT = 'nightshift-detection-snapshot';

/** Counts owned by the Significant Events plugin, which this plugin cannot depend on. */
export interface DetectionSnapshotKnowledgeCounts {
  knowledge_indicators_features: number;
  knowledge_indicators_queries: number;
  significant_event_rules: number;
  significant_event_rules_active: number;
  significant_events_total: number;
  significant_events_open: number;
  slack_connected?: boolean;
  slack_channels_bound?: number;
  scheduled_discovery_enabled?: boolean;
  continuous_ki_extraction_enabled?: boolean;
  detection_engine_paused?: boolean;
}

export type DetectionSnapshotContributor = (params: {
  spaceId: string;
  request: KibanaRequest;
  /** Aborted when the task run times out or Kibana shuts down. */
  signal: AbortSignal;
}) => Promise<DetectionSnapshotKnowledgeCounts>;

export interface DetectionSnapshotEvent extends Partial<DetectionSnapshotKnowledgeCounts> {
  space_id: string;
  rules_eligible: number;
  rules_wired_in: number;
  rules_truncated: boolean;
  automations_total: number;
  automations_enabled: number;
  automations_alert_total: number;
  automations_alert_enabled: number;
  automations_significant_event_total: number;
  automations_significant_event_enabled: number;
  automations_schedule_total: number;
  automations_schedule_enabled: number;
  automations_slack_total: number;
  automations_slack_enabled: number;
  connectors_configured: number;
  connectors_by_type: Array<{ connector_type: string; count: number }>;
  external_connectors_configured: number;
  external_connectors_active_24h: number;
  external_sources_active_24h: number;
  external_alerts_24h: number;
  significant_events_24h: number;
  memory_enabled: boolean;
  memory_pages?: number;
  custom_context_snippets: number;
  sandbox_allowlist_hosts: number;
  quota_enabled: boolean;
  quota_limit_automatic?: number;
  quota_limit_manual?: number;
  quota_limit_total?: number;
  quota_limit_reached_today: boolean;
  automations_daily_limit_configured: number;
  decision_trees?: number;
  nightshift_sources_total: number;
  nightshift_sources_enabled: number;
}

const count = (description: string) => ({
  type: 'long' as const,
  _meta: { description },
});

const optionalCount = (description: string) => ({
  type: 'long' as const,
  _meta: { description, optional: true as const },
});

const optionalBoolean = (description: string) => ({
  type: 'boolean' as const,
  _meta: { description, optional: true as const },
});

const detectionSnapshotSchema: RootSchema<DetectionSnapshotEvent> = {
  space_id: {
    type: 'keyword',
    _meta: { description: 'Kibana space the snapshot describes; one event per space per run.' },
  },
  rules_eligible: count(
    'Enabled Alerting v2 rules of kind `alert` in the space: the rules an automation could route to Nightshift.'
  ),
  rules_wired_in: count(
    'Eligible rules matched by the alert trigger of at least one enabled automation. Severity filters are ignored because they apply to alerts, not rules.'
  ),
  rules_truncated: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the space has more eligible rules than one run scans; rules_wired_in then covers only the scanned rules.',
    },
  },
  automations_total: count('Automations in the space.'),
  automations_enabled: count('Enabled automations in the space.'),
  automations_alert_total: count(
    'Automations with an alert trigger. An automation counts once under each trigger kind it has, so the kinds can sum above automations_total.'
  ),
  automations_alert_enabled: count('Enabled automations with an alert trigger.'),
  automations_significant_event_total: count('Automations with a significant event trigger.'),
  automations_significant_event_enabled: count(
    'Enabled automations with a significant event trigger.'
  ),
  automations_schedule_total: count('Automations with a schedule trigger.'),
  automations_schedule_enabled: count('Enabled automations with a schedule trigger.'),
  automations_slack_total: count('Automations with a Slack trigger.'),
  automations_slack_enabled: count('Enabled automations with a Slack trigger.'),
  connectors_configured: count('Connectors of any type in the space.'),
  connectors_by_type: {
    type: 'array',
    items: {
      properties: {
        connector_type: { type: 'keyword', _meta: { description: 'Connector type id.' } },
        count: count('Connectors of this type in the space.'),
      },
    },
  },
  external_connectors_configured: count(
    'Connectors of a type that imports alerts from an external system.'
  ),
  external_connectors_active_24h: count(
    'Configured external connectors whose alert source wrote an alert event in the last 24 hours. Alerts do not name the connector that delivered them, so every connector of an active source counts.'
  ),
  external_sources_active_24h: count(
    'Distinct external alert sources (neither `internal` nor `elastic.*`) that wrote an alert event in the last 24 hours.'
  ),
  external_alerts_24h: count(
    'Distinct alerts from external sources with an alert event in the last 24 hours.'
  ),
  significant_events_24h: count(
    'Distinct Significant Events with an alert event in the last 24 hours.'
  ),
  memory_enabled: {
    type: 'boolean',
    _meta: { description: 'Whether Semantic Memory is enabled in this deployment.' },
  },
  memory_pages: optionalCount('Active Semantic Memory pages; absent when memory is disabled.'),
  custom_context_snippets: count('Custom context snippets configured in Settings.'),
  sandbox_allowlist_hosts: count('Sandbox egress allowlist entries configured in Settings.'),
  knowledge_indicators_features: optionalCount(
    'Feature Knowledge Indicators that are not deleted.'
  ),
  knowledge_indicators_queries: optionalCount('Query Knowledge Indicators that are not deleted.'),
  significant_event_rules: optionalCount(
    'Distinct Significant Event rules backing a Query Knowledge Indicator.'
  ),
  significant_event_rules_active: optionalCount(
    'Significant Event rules that exist and are enabled.'
  ),
  significant_events_total: optionalCount('Significant Events in the space, open or closed.'),
  significant_events_open: optionalCount(
    'Significant Events whose current status is `active` or `recovering`.'
  ),
  slack_connected: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the Slack app is connected. The connection is per deployment, so every space reports the same value.',
      optional: true,
    },
  },
  slack_channels_bound: optionalCount(
    'Slack channels bound to this deployment. The binding is per deployment, so every space reports the same value.'
  ),
  scheduled_discovery_enabled: optionalBoolean(
    'Whether scheduled discovery is enabled in the space.'
  ),
  continuous_ki_extraction_enabled: optionalBoolean(
    'Whether continuous Knowledge Indicator extraction is enabled in the space.'
  ),
  detection_engine_paused: optionalBoolean('Whether the detection engine is paused in the space.'),
  quota_enabled: {
    type: 'boolean',
    _meta: {
      description:
        'Whether daily investigation run limits are enforced. The quota is per deployment, so every space reports the same value.',
    },
  },
  quota_limit_automatic: optionalCount(
    'Daily limit of investigations started by automations; absent when unlimited. Per deployment, so every space reports the same value.'
  ),
  quota_limit_manual: optionalCount(
    'Daily limit of manually started investigations; absent when unlimited. Per deployment, so every space reports the same value.'
  ),
  quota_limit_total: optionalCount(
    'Daily limit of all investigations; absent when unlimited. Per deployment, so every space reports the same value.'
  ),
  quota_limit_reached_today: {
    type: 'boolean',
    _meta: {
      description:
        'Whether an enforced run limit was reached today (UTC). Per deployment, so every space reports the same value.',
    },
  },
  automations_daily_limit_configured: count(
    'Automations in the space with a daily dispatch limit configured.'
  ),
  decision_trees: optionalCount(
    'Decision trees in the space, up to 500; absent when decision trees are disabled.'
  ),
  nightshift_sources_total: count('Nightshift sources in the space.'),
  nightshift_sources_enabled: count('Enabled Nightshift sources in the space.'),
};

export const detectionSnapshotEvent: EventTypeOpts<DetectionSnapshotEvent> = {
  eventType: NIGHTSHIFT_DETECTION_SNAPSHOT_EVENT,
  schema: detectionSnapshotSchema,
};
