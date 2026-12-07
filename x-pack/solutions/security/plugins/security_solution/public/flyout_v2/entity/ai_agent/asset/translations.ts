/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const ATTENTION = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.attention', {
  defaultMessage: 'Needs attention',
});
export const SESSIONS = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.sessions', {
  defaultMessage: 'Sessions',
});
export const VIEW_ACTIVITY = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.viewActivity',
  { defaultMessage: 'View in Activity' }
);
export const EMPTY = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.empty', {
  defaultMessage: 'No sessions in this window.',
});
export const PARTIAL = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.partial', {
  defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.',
});
export const ERROR = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.error', {
  defaultMessage: 'The sessions could not be loaded.',
});
export const ALERT = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.alert', {
  defaultMessage: 'Security alert',
});
export const FINDING = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.finding', {
  defaultMessage: 'Policy finding',
});
export const UNKNOWN_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.unknownRule',
  { defaultMessage: 'Unnamed rule' }
);
export const ALERT_COUNT = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.alertCount', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });
export const RECORDED_ACCOUNT = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.recordedAccount',
  { defaultMessage: 'Recorded account' }
);
export const AUTHENTICATED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.authenticated',
  { defaultMessage: 'Authenticated' }
);
export const AUTHENTICATED_IN_OBSERVED_SESSIONS = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.authenticatedInObservedSessions',
  { defaultMessage: 'Authenticated in observed sessions' }
);
export const AUTHENTICATION_UNVERIFIED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.authenticationUnverified',
  { defaultMessage: 'Authentication unverified' }
);
export const AUTHENTICATION_VARIES = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.authenticationVaries',
  { defaultMessage: 'Authentication varies' }
);
export const AUTHENTICATION_UNREPORTED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.authenticationUnreported',
  { defaultMessage: 'Authentication unreported' }
);
export const RESOLVED_PERSON = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.resolvedPerson',
  { defaultMessage: 'Resolved user' }
);
export const WHERE_IT_RAN = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.whereItRan',
  { defaultMessage: 'Where it ran' }
);
export const READING_LOCATIONS = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.readingLocations',
  { defaultMessage: 'Loading execution locations…' }
);
export const LOCATIONS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.locationsUnavailable',
  { defaultMessage: 'Execution locations could not be loaded.' }
);
export const INCOMPLETE_LOCATIONS = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.incompleteLocations',
  { defaultMessage: 'Execution location coverage is incomplete.' }
);
export const HOST_PROCESS_ON = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.hostProcessOn',
  { defaultMessage: 'Host process on' }
);
export const HOSTED_SERVICE = (service: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.hostedService', {
    defaultMessage: 'Hosted service · {service}',
    values: { service },
  });
export const LOCATION_UNREPORTED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.locationUnreported',
  { defaultMessage: 'Location unreported' }
);
export const PROMPT_UNREPORTED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.promptUnreported',
  { defaultMessage: 'Prompt text not recorded' }
);
export const SESSION_COUNT = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.sessionCount', {
    defaultMessage: '{count, plural, one {# session} other {# sessions}}',
    values: { count },
  });
export const CONVERSATION_COUNT = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.conversationCount', {
    defaultMessage: '{count, plural, one {# conversation} other {# conversations}}',
    values: { count },
  });
export const UNREPORTED_COUNT = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.unreportedCount', {
    defaultMessage: '{count, number} with location unreported',
    values: { count },
  });
export const OTHER_LOCATIONS = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.otherLocations', {
    defaultMessage: '{count, plural, one {# more location} other {# more locations}}',
    values: { count },
  });
export const OTHER_ISSUES = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.otherIssues', {
    defaultMessage: '{count, plural, one {# more item} other {# more items}}',
    values: { count },
  });
export const CONVERSATIONS = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.conversations',
  { defaultMessage: 'Conversations' }
);
export const PROMPT_EXCERPT = (prompt: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.promptExcerpt', {
    defaultMessage: '“{prompt}”',
    values: { prompt },
  });
export const MODEL_REQUESTS = (count: number, model: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.modelRequests', {
    defaultMessage: '{count, plural, one {# request to {model}} other {# requests to {model}}}',
    values: { count, model },
  });
export const REQUESTS = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.requests', {
    defaultMessage: '{count, plural, one {# model request} other {# model requests}}',
    values: { count },
  });
export const OBSERVED_MODEL = (model: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.observedModel', {
    defaultMessage: 'Model activity with {model}',
    values: { model },
  });
export const OBSERVED_COMMAND = (command: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.observedCommand', {
    defaultMessage: 'Ran {command}',
    values: { command },
  });
export const INTERACTIVE_SSH = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.interactiveSsh',
  { defaultMessage: 'Interactive SSH' }
);
export const SSH = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.ssh', {
  defaultMessage: 'SSH',
});
export const INTERACTIVE_LAUNCH = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.interactiveLaunch',
  { defaultMessage: 'Interactive launch' }
);
export const LAUNCH_METHOD = (method: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.launchMethod', {
    defaultMessage: 'Launch method {method}',
    values: { method },
  });
export const LOCAL_USER_ON = (userName: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.localUserOn', {
    defaultMessage: '{userName} on',
    values: { userName },
  });
export const ALERTS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.alertsUnavailable',
  { defaultMessage: 'Alerts could not be loaded.' }
);
export const NO_EXECUTION_LOCATIONS = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.noExecutionLocations',
  { defaultMessage: 'No execution locations in this window.' }
);
export const LOCAL_ACCOUNT = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.localAccount',
  { defaultMessage: 'Local account' }
);
export const AGENT_ID = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.agentId', {
  defaultMessage: 'Agent ID',
});
export const OKTA = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.okta', {
  defaultMessage: 'Okta',
});

export const HOST_RISK_SCORE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.hostRiskScore',
  { defaultMessage: 'Host risk score' }
);
export const PERSON_RISK_SCORE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.personRiskScore',
  { defaultMessage: 'User risk score' }
);
export const HOST_ASSET_CRITICALITY = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.hostAssetCriticality',
  { defaultMessage: 'Host asset criticality' }
);
export const PERSON_ASSET_CRITICALITY = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.personAssetCriticality',
  { defaultMessage: 'User asset criticality' }
);
export const RISK_SCORE_UPDATED = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.riskScoreUpdated',
  { defaultMessage: 'Risk score timestamp' }
);
export const SEARCH_PLACEHOLDER = (what: string): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.searchPlaceholder', {
    defaultMessage: 'Search {what}',
    values: { what: what.toLowerCase() },
  });
export const SHOWING = (shown: number, total: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.showing', {
    defaultMessage: 'Showing {shown} of {total}',
    values: { shown, total },
  });
export const NO_MATCH = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.noMatch', {
  defaultMessage: 'Nothing matches that search.',
});
export const NO_SESSIONS_THAT_DAY = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.noSessionsThatDay',
  { defaultMessage: 'No sessions started that day.' }
);
