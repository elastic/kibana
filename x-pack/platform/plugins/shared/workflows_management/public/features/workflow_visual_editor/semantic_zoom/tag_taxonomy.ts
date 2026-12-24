/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** Internal tag ids. Never written to the YAML and never shown as raw ids. */
export const TAG_IDS = [
  'trigger_input_parsing',
  'data_extraction',
  'data_transformation',
  'data_enrichment',
  'threat_intel_lookup',
  'alert_retrieval',
  'alert_triage',
  'alert_update',
  'case_management',
  'entity_analysis',
  'endpoint_response',
  'identity_response',
  'network_response',
  'ai_analysis',
  'report_generation',
  'notification',
  'ticketing',
  'human_approval',
  'control_flow_routing',
  'iteration',
  'error_handling',
  'waiting_scheduling',
  'state_variables',
  'data_persistence',
  'workflow_orchestration',
  'http_integration',
  'kibana_management',
  'detection_rule_management',
  'logging_audit',
  'validation_checks',
  'cleanup',
  'other',
] as const;

export type TagId = (typeof TAG_IDS)[number];

export const isTagId = (value: unknown): value is TagId =>
  typeof value === 'string' && (TAG_IDS as readonly string[]).includes(value);

/** One line per tag, written for the model: what steps belong in it. */
export const TAG_DEFINITIONS: Readonly<Record<TagId, string>> = {
  trigger_input_parsing: 'reads or parses the event, alert payload or inputs that started the run',
  data_extraction: 'pulls raw data out of a data store or API (searches, queries, fetches)',
  data_transformation: 'reshapes, filters, maps, merges or formats data already in hand',
  data_enrichment: 'adds context to an item from another source (geo, asset, user, history)',
  threat_intel_lookup: 'looks up indicators (IPs, hashes, domains) in threat intelligence',
  alert_retrieval: 'fetches alerts or events to work on',
  alert_triage: 'decides severity, priority or whether an alert is a true positive',
  alert_update: 'changes an alert: status, tags, assignee, notes',
  case_management: 'creates or updates cases and their comments or attachments',
  entity_analysis: 'inspects a host, user, process or file entity and its behaviour',
  endpoint_response: 'acts on an endpoint: isolate, kill process, collect, run a command',
  identity_response: 'acts on an account: disable, reset, revoke sessions',
  network_response: 'acts on the network: block, quarantine, firewall changes',
  ai_analysis: 'asks an AI model or agent to analyse, classify or summarise',
  report_generation: 'builds a summary, report or document for people to read',
  notification: 'sends a message to people (email, chat, pager)',
  ticketing: 'creates or updates tickets in an external ticketing system',
  human_approval: 'waits for a person to approve, reject or provide input',
  control_flow_routing: 'branches the flow: if, switch, parallel, break or continue',
  iteration: 'repeats over items or until a condition: foreach, while',
  error_handling: 'handles, retries or reports failures, or fails the run on purpose',
  waiting_scheduling: 'waits for time to pass or for something to happen',
  state_variables: 'sets or computes variables and values used by later steps',
  data_persistence: 'writes or indexes data so it is kept (documents, saved objects)',
  workflow_orchestration: 'starts, awaits or returns results from other workflows',
  http_integration: 'calls an external service over HTTP',
  kibana_management: 'manages Kibana objects: spaces, data views, dashboards, settings',
  detection_rule_management: 'creates, edits, enables or tunes detection rules and exceptions',
  logging_audit: 'writes log or debug output, or records an audit trail',
  validation_checks: 'checks that inputs or results are present and well formed',
  cleanup: 'removes temporary data, closes or reverts what the run created',
  other: 'does not clearly fit any other category',
};

// One static call per label so the i18n extractor can read every message.
export const TAG_LABELS: Readonly<Record<TagId, string>> = {
  trigger_input_parsing: i18n.translate('workflows.semanticZoom.tag.triggerInputParsing', {
    defaultMessage: 'Read trigger input',
  }),
  data_extraction: i18n.translate('workflows.semanticZoom.tag.dataExtraction', {
    defaultMessage: 'Data extraction',
  }),
  data_transformation: i18n.translate('workflows.semanticZoom.tag.dataTransformation', {
    defaultMessage: 'Data transformation',
  }),
  data_enrichment: i18n.translate('workflows.semanticZoom.tag.dataEnrichment', {
    defaultMessage: 'Data enrichment',
  }),
  threat_intel_lookup: i18n.translate('workflows.semanticZoom.tag.threatIntelLookup', {
    defaultMessage: 'Threat intel lookup',
  }),
  alert_retrieval: i18n.translate('workflows.semanticZoom.tag.alertRetrieval', {
    defaultMessage: 'Alert retrieval',
  }),
  alert_triage: i18n.translate('workflows.semanticZoom.tag.alertTriage', {
    defaultMessage: 'Alert triage',
  }),
  alert_update: i18n.translate('workflows.semanticZoom.tag.alertUpdate', {
    defaultMessage: 'Alert update',
  }),
  case_management: i18n.translate('workflows.semanticZoom.tag.caseManagement', {
    defaultMessage: 'Case management',
  }),
  entity_analysis: i18n.translate('workflows.semanticZoom.tag.entityAnalysis', {
    defaultMessage: 'Entity analysis',
  }),
  endpoint_response: i18n.translate('workflows.semanticZoom.tag.endpointResponse', {
    defaultMessage: 'Endpoint response',
  }),
  identity_response: i18n.translate('workflows.semanticZoom.tag.identityResponse', {
    defaultMessage: 'Identity response',
  }),
  network_response: i18n.translate('workflows.semanticZoom.tag.networkResponse', {
    defaultMessage: 'Network response',
  }),
  ai_analysis: i18n.translate('workflows.semanticZoom.tag.aiAnalysis', {
    defaultMessage: 'AI analysis',
  }),
  report_generation: i18n.translate('workflows.semanticZoom.tag.reportGeneration', {
    defaultMessage: 'Report generation',
  }),
  notification: i18n.translate('workflows.semanticZoom.tag.notification', {
    defaultMessage: 'Notification',
  }),
  ticketing: i18n.translate('workflows.semanticZoom.tag.ticketing', {
    defaultMessage: 'Ticketing',
  }),
  human_approval: i18n.translate('workflows.semanticZoom.tag.humanApproval', {
    defaultMessage: 'Human approval',
  }),
  control_flow_routing: i18n.translate('workflows.semanticZoom.tag.controlFlowRouting', {
    defaultMessage: 'Routing',
  }),
  iteration: i18n.translate('workflows.semanticZoom.tag.iteration', {
    defaultMessage: 'Iteration',
  }),
  error_handling: i18n.translate('workflows.semanticZoom.tag.errorHandling', {
    defaultMessage: 'Error handling',
  }),
  waiting_scheduling: i18n.translate('workflows.semanticZoom.tag.waitingScheduling', {
    defaultMessage: 'Waiting',
  }),
  state_variables: i18n.translate('workflows.semanticZoom.tag.stateVariables', {
    defaultMessage: 'Variables',
  }),
  data_persistence: i18n.translate('workflows.semanticZoom.tag.dataPersistence', {
    defaultMessage: 'Data persistence',
  }),
  workflow_orchestration: i18n.translate('workflows.semanticZoom.tag.workflowOrchestration', {
    defaultMessage: 'Workflow orchestration',
  }),
  http_integration: i18n.translate('workflows.semanticZoom.tag.httpIntegration', {
    defaultMessage: 'HTTP integration',
  }),
  kibana_management: i18n.translate('workflows.semanticZoom.tag.kibanaManagement', {
    defaultMessage: 'Kibana management',
  }),
  detection_rule_management: i18n.translate('workflows.semanticZoom.tag.detectionRuleManagement', {
    defaultMessage: 'Detection rule management',
  }),
  logging_audit: i18n.translate('workflows.semanticZoom.tag.loggingAudit', {
    defaultMessage: 'Logging',
  }),
  validation_checks: i18n.translate('workflows.semanticZoom.tag.validationChecks', {
    defaultMessage: 'Validation checks',
  }),
  cleanup: i18n.translate('workflows.semanticZoom.tag.cleanup', { defaultMessage: 'Cleanup' }),
  other: i18n.translate('workflows.semanticZoom.tag.other', { defaultMessage: 'Other steps' }),
};
