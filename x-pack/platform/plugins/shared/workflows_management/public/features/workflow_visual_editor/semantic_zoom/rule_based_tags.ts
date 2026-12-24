/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step } from '@kbn/workflows';
import type { TagId } from './tag_taxonomy';

const TAG_BY_EXACT_TYPE: Readonly<Record<string, TagId>> = {
  if: 'control_flow_routing',
  switch: 'control_flow_routing',
  parallel: 'control_flow_routing',
  'loop.break': 'control_flow_routing',
  'loop.continue': 'control_flow_routing',
  foreach: 'iteration',
  while: 'iteration',
  wait: 'waiting_scheduling',
  waitForInput: 'human_approval',
  waitForApproval: 'human_approval',
  'data.set': 'state_variables',
  console: 'logging_audit',
  'workflow.execute': 'workflow_orchestration',
  'workflow.executeAsync': 'workflow_orchestration',
  'workflow.awaitExecutions': 'workflow_orchestration',
  'workflow.output': 'workflow_orchestration',
  'workflow.fail': 'error_handling',
  section: 'other',
};

const TAG_BY_TYPE_PATTERN: ReadonlyArray<readonly [RegExp, TagId]> = [
  [/^ai\./, 'ai_analysis'],
  [/^(slack|email|teams|pagerduty|opsgenie|telegram|sms|d3security)/, 'notification'],
  [/^(jira|servicenow|swimlane|tines|torq|resilient|xmatters)/, 'ticketing'],
  [/^kibana\.cases?\b|^kibana\.createCase|^kibana\.(add|update)Case/, 'case_management'],
];

// Types that say little on their own: the step name decides before the type's default does.
const GENERIC_TYPE = /^(http|console|data\.|elasticsearch\.|kibana\.)/;

const TAG_BY_NAME_PATTERN: ReadonlyArray<readonly [RegExp, TagId]> = [
  [
    /virustotal|threat.?intel|\bioc|reputation|indicator|\botx\b|abuse.?ipdb/,
    'threat_intel_lookup',
  ],
  [/isolate|kill.?process|edr|endpoint|host.?contain|quarantine.?file/, 'endpoint_response'],
  [/disable.?(user|account)|reset.?password|revoke|okta|entra|identity/, 'identity_response'],
  [/block.?(ip|domain|url)|firewall|network.?contain/, 'network_response'],
  [/\bcase/, 'case_management'],
  [/ticket|jira|servicenow/, 'ticketing'],
  [/notif|slack|email|teams|pagerduty|\bpage\b|alert.?(the|on.?call)/, 'notification'],
  [/approv|confirm|sign.?off/, 'human_approval'],
  [/report|summar/, 'report_generation'],
  [/triage|severity|priorit|verdict|classif|true.?positive|false.?positive/, 'alert_triage'],
  [/(update|close|set|tag|assign|acknowledge).?alert|alert.?(status|tag|note)/, 'alert_update'],
  [/(get|fetch|find|list|load|search|query).?alert|alerts?.?(for|from|by)/, 'alert_retrieval'],
  [/detection.?rule|exception|\brule/, 'detection_rule_management'],
  [/enrich|lookup|geo|asset|context/, 'data_enrichment'],
  [/entity|process|hash|binary|parent|command.?line|\buser\b|\bhost\b/, 'entity_analysis'],
  [/valid|verify|assert|sanity|is.?(empty|present|valid)|\bcheck/, 'validation_checks'],
  [/clean|delete|remove|purge|revert|close.?out/, 'cleanup'],
  [/index|write|store|save|persist|bulk|upsert/, 'data_persistence'],
  [/parse|decode|unpack|trigger|payload|input/, 'trigger_input_parsing'],
  [
    /transform|map|filter|format|normali[sz]e|merge|build|prepare|compose|extract.?field|flatten/,
    'data_transformation',
  ],
  [/log|audit|debug|trace/, 'logging_audit'],
  [/search|query|fetch|get|list|find|collect|load|read|retriev|pull/, 'data_extraction'],
];

const TYPE_DEFAULT: ReadonlyArray<readonly [RegExp, TagId]> = [
  [/^http/, 'http_integration'],
  [/^elasticsearch\.(index|bulk|create|update|delete)/, 'data_persistence'],
  [/^elasticsearch\./, 'data_extraction'],
  [/^kibana\./, 'kibana_management'],
];

const firstMatch = (
  text: string,
  table: ReadonlyArray<readonly [RegExp, TagId]>
): TagId | undefined => table.find(([pattern]) => pattern.test(text))?.[1];

/**
 * A tag for one step from its type and name alone. It is the answer used until the
 * on-device model has tagged the step, and the answer kept where the model is not available.
 */
export const getRuleBasedTag = (step: Step): TagId => {
  const { type } = step;
  const exact = TAG_BY_EXACT_TYPE[type];
  if (exact) return exact;
  const byType = firstMatch(type, TAG_BY_TYPE_PATTERN);
  if (byType) return byType;

  const name = step.name.toLowerCase().replace(/[_\-.]+/g, ' ');
  if (GENERIC_TYPE.test(type)) {
    return firstMatch(name, TAG_BY_NAME_PATTERN) ?? firstMatch(type, TYPE_DEFAULT) ?? 'other';
  }
  return firstMatch(name, TAG_BY_NAME_PATTERN) ?? 'other';
};
