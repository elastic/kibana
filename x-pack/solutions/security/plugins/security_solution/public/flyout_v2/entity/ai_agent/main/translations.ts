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
  { defaultMessage: 'Signed in as' }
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
  { defaultMessage: 'No signed-in account' }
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

export const ACCOUNT_SUMMARY_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.summaryTitle',
  { defaultMessage: 'Account' }
);
export const ACCOUNT_GROUP_RISK = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.groupRisk',
  { defaultMessage: 'Risk across installs' }
);
export const ACCOUNT_OWN_RISK = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.ownRisk',
  { defaultMessage: 'Risk from its own telemetry' }
);
export const ACCOUNT_SOURCES = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.sources',
  { defaultMessage: 'Seen by' }
);
export const ACCOUNT_INSTALLS_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.installsTitle',
  { defaultMessage: 'Installs' }
);
export const ACCOUNT_NO_INSTALLS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.noInstalls',
  { defaultMessage: 'No install is linked to this account. Only its telemetry reports it.' }
);
export const ACCOUNT_SESSIONS_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.sessionsTitle',
  { defaultMessage: 'Sessions on every machine' }
);
export const ACCOUNT_COLUMN_MACHINE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnMachine',
  { defaultMessage: 'Machine' }
);
export const ACCOUNT_COLUMN_RUNS_AS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnRunsAs',
  { defaultMessage: 'Runs as' }
);
export const ACCOUNT_COLUMN_LAST_SEEN = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnLastSeen',
  { defaultMessage: 'Last seen' }
);
export const ACCOUNT_COLUMN_RISK = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnRisk',
  { defaultMessage: 'Risk' }
);
export const ACCOUNT_COLUMN_STARTED = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnStarted',
  { defaultMessage: 'Started' }
);
export const ACCOUNT_COLUMN_ALERTS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.columnAlerts',
  { defaultMessage: 'Alerts' }
);
export const ACCOUNT_OPEN_INSTALL = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.account.openInstall',
  { defaultMessage: 'Open install' }
);
