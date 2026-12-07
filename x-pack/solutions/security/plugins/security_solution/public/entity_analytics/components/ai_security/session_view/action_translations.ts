/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.action';
const t = (id: string, defaultMessage: string) => i18n.translate(`${ID}.${id}`, { defaultMessage });

export const ARGUMENTS = t('arguments', 'Arguments');
export const OUTCOMES = t('outcomes', 'Outcome');
export const TOOL_REPORTED = t('toolReported', 'Tool report');
export const PROCESS_EXIT = t('processExit', 'Process exit code');
export const TARGET_EFFECT = t('targetEffect', 'Target effect');
export const NOT_RECORDED = t('notRecorded', 'Not recorded');
export const NO_PROCESS = t('noProcess', 'No process event for this action');
export const NO_VENDOR_RECORD = t(
  'noVendorRecord',
  'No vendor record: Elastic Defend saw this command'
);
export const INFERRED = t('inferred', ' (process matched from the command text)');
export const ACTORS = t('actors', 'Who and where');
export const ROLE_AUTHENTICATED = t('roleAuthenticated', 'Authenticated requester');
export const ROLE_RECORDED = t('roleRecorded', 'Recorded account · authentication unverified');
export const ROLE_CREATOR = t('roleCreator', 'Creator');
export const ROLE_SERVICE_ACCOUNT = t('roleServiceAccount', 'Executing service account');
export const ROLE_RESOLVES_TO = t('roleResolvesTo', 'Resolves to');
export const ROLE_LOCAL = t('roleLocal', 'Local account');
export const ROLE_MACHINE = t('roleMachine', 'Machine');
export const MOCK = t('mock', 'Mock data');
export const FINDINGS = (count: number) =>
  i18n.translate(`${ID}.findings`, {
    defaultMessage:
      '{count, plural, one {# finding on this action} other {# findings on this action}}',
    values: { count },
  });
export const NO_FINDINGS = t('noFindings', 'Nothing has fired on this action.');
export const POLICY_FINDING = t('policyFinding', 'Policy finding');
export const SECURITY_ALERT = t('securityAlert', 'Security alert');
export const REVISION = (version: number) =>
  i18n.translate(`${ID}.revision`, { defaultMessage: 'Revision {version}', values: { version } });
export const REVISION_VALUES = (label: string, values: string) =>
  i18n.translate(`${ID}.revisionValues`, {
    defaultMessage: '{label} at that revision: {values}',
    values: { label, values },
  });
export const REVISION_MISSING = t(
  'revisionMissing',
  "The engine's change history has no record of this revision."
);
export const NONE = t('none', 'none');
export const NOT_IN_RISK_SCORE = t('notInRiskScore', 'Not in risk score');
export const NOT_IN_RISK_SCORE_WHY = t(
  'notInRiskScoreWhy',
  'This finding is not among the inputs of the latest risk score of the account or machine it names. A score counts policy findings only where the space turns on Score AI policy findings.'
);
export const ALERT_ON_PROCESS = t(
  'alertOnProcess',
  'Fired on the process this call ran, which is matched from the command text.'
);
export const OPEN_SOURCE_RECORD = t('openSourceRecord', 'Open the source record');
export const OPEN_PROCESS = t('openProcess', 'Open the process event');
export const OPEN_PROCESS_INFERRED = t(
  'openProcessInferred',
  'Open the process event (matched from the command)'
);
export const STEPS = t('steps', 'Actions');
export const NO_ACTIONS = (source: string) =>
  i18n.translate(`${ID}.noActions`, {
    defaultMessage:
      'Actions are read from Claude Code telemetry and Elastic Defend. {source} supplies neither here. The session summary lists the tools it used.',
    values: { source },
  });
export const SELECT_ACTION = t('selectAction', 'Select an action');
export const OPEN_REVISION = t(
  'openRevision',
  'Open the Policies tab with the approved values at this revision'
);
export const EDIT_CURRENT_POLICY = t('editCurrentPolicy', 'Edit current policy');
export const ACTION_MISSING = t('actionMissing', 'No action in this session has this key');
export const ACTION_MISSING_WHY = (key: string) =>
  i18n.translate(`${ID}.actionMissingWhy`, {
    defaultMessage:
      "The finding names {key}, which this session's sources do not hold. Its own evidence is below.",
    values: { key },
  });
export const IN_RISK_SCORE = t('inRiskScore', 'In latest risk score');
export const NO_LONGER_MATCHES = t('noLongerMatches', 'No longer matches');
export const LAUNCHED_ON = (tool: string, host: string) =>
  i18n.translate(`${ID}.launchedOn`, {
    defaultMessage: '{tool} launched on {host}',
    values: { tool, host },
  });
export const SEVERITY = (severity: string) =>
  i18n.translate(`${ID}.severity`, { defaultMessage: '{severity} severity', values: { severity } });
export const REVISION_ALLOWED = (revision: number, values: string) =>
  i18n.translate(`${ID}.revisionAllowed`, {
    defaultMessage: 'Revision {revision} allowed {values}',
    values: { revision, values },
  });

export const DETECTION = t('detection', 'Detection');
export const OUTCOME = t('outcome', 'Outcome');
export const TOOL_CALL_ROW = t('toolCallRow', 'Tool call');
export const PROCESS_ROW = t('processRow', 'Process');
export const MATCHED_BY_COMMAND_TEXT = t('matchedByCommandText', 'Matched by command text');
export const ELASTIC_DEFEND = t('elasticDefend', 'Elastic Defend');
export const CANDIDATE_TAG = t('candidateTag', 'Candidate: same bucket and time');
export const MOCK_TAG = t('mockTag', 'Mock data');
export const ON_BUCKET = (bucket: string) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.action.onBucket', {
    defaultMessage: 'on {bucket}',
    values: { bucket },
  });
export const EVIDENCE_COUNT = (count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.action.evidenceCount', {
    defaultMessage: 'Evidence · {count, plural, one {# record} other {# records}}',
    values: { count },
  });
export const SHOW_MORE_RECORDS = (count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.action.showMoreRecords', {
    defaultMessage: 'Show {count} more',
    values: { count },
  });
export const SHOW_ARGUMENTS = t('showArguments', 'Show arguments');
export const HIDE_ARGUMENTS = t('hideArguments', 'Hide arguments');
export const TIMELINE_BUTTON = t('timelineButton', 'Timeline');
export const MAP_BUTTON = t('mapButton', 'Session map');
export const ACTION_COUNT = (alerts: number, findings: number) =>
  [
    alerts > 0 &&
      i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.action.alertCount', {
        defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
        values: { count: alerts },
      }),
    findings > 0 &&
      i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.action.findingCount', {
        defaultMessage: '{count, plural, one {# finding} other {# findings}}',
        values: { count: findings },
      }),
  ]
    .filter(Boolean)
    .join(', ');
