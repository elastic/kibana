/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const ENTITY_TYPE_BADGE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.entityTypeBadge',
  { defaultMessage: 'AI agent' }
);
export const RUNNING_NOW = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.runningNow',
  { defaultMessage: 'Running now' }
);
export const LOAD_ERROR = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.loadError',
  { defaultMessage: 'Agent details could not be loaded' }
);

export const TAB_OVERVIEW = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.tabs.overview',
  { defaultMessage: 'Overview' }
);
export const TAB_ACTIVITY = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.tabs.activity',
  { defaultMessage: 'Agent activity' }
);
export const TAB_GRAPH = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.tabs.graph',
  { defaultMessage: 'Graph' }
);

export const ATTRIBUTION_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.title',
  { defaultMessage: 'Attribution' }
);
export const SIGNED_IN_AS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.signedInAs',
  { defaultMessage: 'Requester' }
);
export const HOST_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.host',
  { defaultMessage: 'Host' }
);
export const RUNS_AS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.runsAs',
  { defaultMessage: 'Runs as' }
);
export const NO_SIGNED_IN_ACCOUNT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.noSignedInAccount',
  { defaultMessage: 'No requester' }
);
export const AGENT_RISK_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.agentRisk',
  { defaultMessage: "Agent's risk" }
);
export const PERSON_RISK_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.personRisk',
  { defaultMessage: "Person's risk" }
);
export const LINKED_BY_EMAIL_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.linkedByEmailRule',
  { defaultMessage: 'Linked by the email rule (email_exact_match)' }
);
export const AUTHENTICATED_BY_VENDOR = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.authenticatedByVendor',
  { defaultMessage: 'Authenticated by the vendor' }
);
export const NOT_LINKED_TO_PERSON = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.notLinked',
  { defaultMessage: 'Not linked to a person' }
);
export const REPORTED_BY_DEFEND = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.reportedByDefend',
  { defaultMessage: 'Reported by Elastic Defend' }
);
export const USERS_WITH_EMAIL_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.usersWithEmail.title',
  { defaultMessage: 'Users with this email' }
);
export const USERS_WITH_EMAIL_NOTE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.usersWithEmail.note',
  { defaultMessage: 'Matched by email when you opened this. Not linked in Entity Store.' }
);
export const USERS_WITH_EMAIL_NONE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.usersWithEmail.none',
  { defaultMessage: 'No user has this email.' }
);
export const USERS_WITH_EMAIL_SEVERAL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.usersWithEmail.several',
  { defaultMessage: 'More than one user has this email, so none is picked.' }
);
export const USERS_WITH_EMAIL_FAILED = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.usersWithEmail.failed',
  { defaultMessage: "Couldn't read the users with this email." }
);
export const OWNER_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.owner',
  { defaultMessage: 'Owner' }
);
export const OWNER_NO_SOURCE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.ownerNoSource',
  { defaultMessage: 'No source yet' }
);
export const INFERRED_FROM_COMMAND = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.inferredFromCommand',
  { defaultMessage: 'Processes below: inferred from the command text' }
);
export const MFA_OFF = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.mfaOff',
  { defaultMessage: 'MFA off' }
);
export const SHOW_IN_GRAPH = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.showInGraph',
  { defaultMessage: 'Show in graph' }
);
export const ASSET_CRITICALITY_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.assetCriticality',
  { defaultMessage: 'Asset criticality' }
);
export const WATCHLISTS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.watchlists',
  { defaultMessage: 'Watchlists' }
);
export const WATCHLISTS_OVERFLOW_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.watchlistsOverflowTitle',
  { defaultMessage: 'Additional watchlists' }
);
export const RUNS_AS_ROOT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.attribution.runsAsRoot',
  { defaultMessage: 'Runs as root' }
);

export const relatedAgentsTitle = (count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.relatedAgents.title', {
    defaultMessage: 'Related agents ({count})',
    values: { count },
  });
export const SAME_ACCOUNT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.relatedAgents.sameAccount',
  { defaultMessage: 'Same account' }
);
export const SAME_HOST = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.relatedAgents.sameHost',
  { defaultMessage: 'Same host' }
);

export const INSTALL_DETAILS_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.installDetails.title',
  { defaultMessage: 'Install details' }
);
export const VERSION_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.installDetails.version',
  { defaultMessage: 'Version' }
);
export const FIRST_SEEN_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.installDetails.firstSeen',
  { defaultMessage: 'First seen' }
);

export const ALERTS_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.title',
  { defaultMessage: 'Alerts' }
);
/** `count` is a number, or the read limit followed by "+". */
export const alertsTitleWithCount = (count: string) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.titleWithCount', {
    defaultMessage: 'Alerts ({count})',
    values: { count },
  });
export const ALERTS_NONE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.none',
  { defaultMessage: 'No alerts' }
);
export const ALERTS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.unavailable',
  { defaultMessage: 'Alerts could not be loaded' }
);
export const ALERT_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.rule',
  { defaultMessage: 'Rule' }
);
export const ALERT_SEVERITY = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.severity',
  { defaultMessage: 'Severity' }
);
export const ALERT_COUNT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.count',
  { defaultMessage: 'Count' }
);
export const showAllRules = (count: number) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.showAllRules', {
    defaultMessage: 'Show all {count} rules',
    values: { count },
  });
export const SHOW_FEWER_RULES = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.alerts.showFewerRules',
  { defaultMessage: 'Show fewer rules' }
);

export const GRAPH_OPEN_FULL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.graph.openFull',
  { defaultMessage: 'Open graph view' }
);

export const ACCOUNT_SESSIONS_STATE = {
  off: i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.account.sessionsOff', {
    defaultMessage: 'AI agent sessions are off for this space. Turn them on in Advanced Settings.',
  }),
  loading: i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.account.sessionsLoading', {
    defaultMessage: 'Reading sessions.',
  }),
  missing: i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.account.sessionsMissing', {
    defaultMessage: 'No sessions written yet. The maintainer runs every 10 minutes.',
  }),
  error: i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.account.sessionsError', {
    defaultMessage: "The sessions couldn't be read.",
  }),
  ready: '',
} as const;

export const SEEN_BY = i18n.translate('xpack.securitySolution.flyout.entity.aiAgent.seenBy', {
  defaultMessage: 'Seen by',
});
