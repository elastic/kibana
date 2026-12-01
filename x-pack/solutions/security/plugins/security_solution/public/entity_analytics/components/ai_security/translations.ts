/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const PAGE_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.pageTitle',
  { defaultMessage: 'AI security' }
);

export const PAGE_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.pageDescription',
  {
    defaultMessage:
      'AI coding agents running on your hosts, and the people they act for. Select one to investigate.',
  }
);

export const POC_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.pocBadge',
  {
    defaultMessage: 'Proof of concept',
  }
);

export const NAV_LINK_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.navLinkLabel',
  {
    defaultMessage: 'AI security',
  }
);

export const TILES_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.title',
  { defaultMessage: 'Installs that need your attention' }
);
export const TILE_SUSPICIOUS_ACTIVITY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.suspiciousActivity.title',
  { defaultMessage: 'Suspicious activity' }
);
export const TILE_SUSPICIOUS_ACTIVITY_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.suspiciousActivity.description',
  { defaultMessage: 'Open critical alerts in the last 7 days' }
);
export const SUSPICIOUS_ACTIVITY_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.suspiciousActivityBadge',
  { defaultMessage: 'Suspicious activity' }
);
export const SUSPICIOUS_ACTIVITY_BADGE_TOOLTIP = (count: number) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.suspiciousActivityBadgeTooltip',
    {
      defaultMessage:
        '{count, plural, one {# open critical alert} other {# open critical alerts}} in the last 7 days',
      values: { count },
    }
  );
export const TILE_UNSANCTIONED_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.unsanctioned.title',
  { defaultMessage: 'Unsanctioned' }
);
export const TILE_UNSANCTIONED_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.unsanctioned.description',
  { defaultMessage: 'On the Unsanctioned AI agents watchlist' }
);
export const UNSANCTIONED_SOURCES_DESCRIPTION = (names: readonly string[]) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.tiles.unsanctioned.sources', {
    defaultMessage: '{count, plural, one {Watchlist source} other {Watchlist sources}}: {names}',
    values: { count: names.length, names: names.join(', ') },
  });
export const TILE_PERSON_WATCHLISTS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.personWatchlists.title',
  { defaultMessage: 'Acting for people on watchlists' }
);
export const TILE_PERSON_WATCHLISTS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.personWatchlists.description',
  { defaultMessage: 'Signed in as someone on a watchlist' }
);
export const TILE_HIGH_IMPACT_HOSTS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.highImpactHosts.title',
  { defaultMessage: 'On high-impact hosts' }
);
export const TILE_HIGH_IMPACT_HOSTS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.highImpactHosts.description',
  { defaultMessage: 'Host criticality is high or extreme impact' }
);
export const TILE_NEW_INSTALLS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.newInstalls.title',
  { defaultMessage: 'New in the last 7 days' }
);
export const TILE_NEW_INSTALLS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.newInstalls.description',
  { defaultMessage: 'Installs first seen this week' }
);
export const TILE_RUNS_UNATTENDED_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.runsUnattended.title',
  { defaultMessage: 'Runs unattended' }
);
export const TILE_RUNS_UNATTENDED_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.runsUnattended.description',
  { defaultMessage: 'Scheduled or scripted sessions in the last 30 days' }
);

export const INSTALLS_SHOWN = (shown: number, total: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.installsShown', {
    defaultMessage: 'Showing {shown} of {total} {total, plural, one {install} other {installs}}',
    values: { shown, total },
  });

export const UNSANCTIONED_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unsanctionedBadge',
  { defaultMessage: 'Unsanctioned' }
);
export const UNSANCTIONED_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unsanctionedBadgeTooltip',
  { defaultMessage: 'On the Unsanctioned AI agents watchlist' }
);
export const HOST_CRITICALITY_TOOLTIP = (level: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.hostCriticalityTooltip', {
    defaultMessage: 'Host criticality: {level}',
    values: { level },
  });

export const SETUP_CALLOUT_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.setupCallout.title',
  { defaultMessage: 'Decide which AI agents are unsanctioned' }
);
export const SETUP_CALLOUT_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.setupCallout.body',
  {
    defaultMessage:
      'Your organization decides what counts as unsanctioned. Add a source to the Unsanctioned AI agents watchlist or assign agents to it. Those agents are then marked here and their risk goes up.',
  }
);
export const SETUP_CALLOUT_LINK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.setupCallout.link',
  { defaultMessage: 'Set up the watchlist' }
);

export const GROUP_BY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupBy.title',
  { defaultMessage: 'Group by' }
);
export const GROUP_BY_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupBy.person',
  { defaultMessage: 'Person' }
);
export const GROUP_BY_HOST = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupBy.host',
  { defaultMessage: 'Host' }
);
export const GROUP_NO_MATCHING_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.noMatchingPerson',
  { defaultMessage: 'No matching person' }
);
export const GROUP_NO_ACCOUNT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.noAccount',
  { defaultMessage: 'No signed-in account' }
);
export const GROUP_STAT_INSTALLS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.installs',
  { defaultMessage: 'Installs:' }
);
export const GROUP_STAT_HOSTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.hosts',
  { defaultMessage: 'Hosts:' }
);
export const GROUP_STAT_AGENTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.agents',
  { defaultMessage: 'Agents:' }
);
export const GROUP_STAT_PEOPLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.people',
  { defaultMessage: 'People:' }
);
export const GROUP_STAT_MAX_RISK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.maxRisk',
  { defaultMessage: 'Highest agent risk:' }
);
export const GROUP_STAT_ALERTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.stat.openAlerts',
  { defaultMessage: 'Open alerts:' }
);

export const HUNT_WITH_AI = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.huntWithAi',
  { defaultMessage: 'Hunt with AI' }
);

export const COLUMN_AGENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.agent',
  { defaultMessage: 'Agent' }
);
export const COLUMN_SEEN_BY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.seenBy',
  { defaultMessage: 'Seen by' }
);
export const SEEN_BY_DEFEND = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.seenBy.defend',
  { defaultMessage: 'Elastic Defend' }
);
export const SEEN_BY_OSQUERY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.seenBy.osquery',
  { defaultMessage: 'osquery' }
);
export const SEEN_BY_CLAUDE_CODE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.seenBy.claudeCode',
  { defaultMessage: 'Claude Code telemetry' }
);
export const SEEN_BY_LINKED_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.seenBy.linkedTooltip',
  {
    defaultMessage:
      'Both sources saw this install. Entity resolution links them, and the risk score covers both.',
  }
);
export const NO_HOST_TELEMETRY_ONLY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noHostTelemetryOnly',
  { defaultMessage: 'No host reported' }
);
export const MACHINE_COUNT = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.machineCount', {
    defaultMessage: '{count, plural, one {# machine} other {# machines}}',
    values: { count },
  });
export const COLUMN_HOST = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.host',
  { defaultMessage: 'Host' }
);
export const COLUMN_RUNS_AS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.runsAs',
  {
    defaultMessage: 'Runs as',
  }
);
export const COLUMN_SIGNED_IN_AS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.signedInAs',
  {
    defaultMessage: 'Signed in as',
  }
);
export const COLUMN_LAST_SEEN = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.lastSeen',
  {
    defaultMessage: 'Last seen',
  }
);
export const COLUMN_ALERTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.openAlerts',
  {
    defaultMessage: 'Open alerts',
  }
);
export const COLUMN_SESSIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.sessions',
  { defaultMessage: 'Sessions (30d)' }
);
export const COLUMN_SESSIONS_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.sessionsTooltip',
  {
    defaultMessage:
      'Times the agent was launched in the last 30 days, updated hourly. 0 means installed but idle.',
  }
);
export const SESSIONS_ACTIVE_DAYS = (activeDays: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionsActiveDays', {
    defaultMessage: 'Active on {activeDays} of 30 days',
    values: { activeDays },
  });
export const COLUMN_AGENT_RISK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.agentRisk',
  { defaultMessage: 'Agent risk' }
);
export const COLUMN_AGENT_RISK_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.agentRiskTooltip',
  { defaultMessage: 'Risk score of this install, from alerts on it and its watchlists.' }
);
export const COLUMN_WATCHLISTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.watchlists',
  { defaultMessage: 'Watchlists' }
);
export const WATCHLISTS_OVERFLOW_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.watchlistsOverflowTitle',
  { defaultMessage: 'Additional watchlists' }
);

export const ALERTS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.alertsUnavailable',
  {
    defaultMessage: 'The alerts index could not be read, so alert counts are not shown.',
  }
);
export const SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.searchPlaceholder',
  {
    defaultMessage: 'Search agent, host, OS user, person, account or watchlist',
  }
);
export const OPEN_FLYOUT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.openFlyout',
  {
    defaultMessage: 'Open agent details',
  }
);
export const LOAD_ERROR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.loadError',
  {
    defaultMessage: 'AI agents could not be loaded',
  }
);

export const TAB_AGENTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.agents',
  { defaultMessage: 'Agents' }
);
export const TAB_PEOPLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.people',
  { defaultMessage: 'People' }
);
export const TAB_AGENTS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.agentsDescription',
  { defaultMessage: 'AI agents running on your machines.' }
);
export const TAB_PEOPLE_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.peopleDescription',
  { defaultMessage: 'People using AI tools.' }
);
export const AGENTS_EMPTY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.agentsEmptyTitle',
  { defaultMessage: 'No AI agents seen on your machines' }
);
export const AGENTS_EMPTY_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.agentsEmptyBody',
  {
    defaultMessage:
      'Agents come from Elastic Defend on your machines, and it has reported none in this space.',
  }
);
export const AGENTS_EMPTY_VIEW_PEOPLE = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.agentsEmptyViewPeople', {
    defaultMessage: 'See {count, plural, one {# person} other {# people}} using AI tools',
    values: { count },
  });
export const PEOPLE_EMPTY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.peopleEmptyTitle',
  { defaultMessage: 'No one seen using AI tools' }
);
export const PEOPLE_EMPTY_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.peopleEmptyBody',
  {
    defaultMessage:
      'People appear when Claude Code or Cursor telemetry names their account, or when an agent on a machine is signed in as them.',
  }
);
export const PEOPLE_LOAD_ERROR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.peopleLoadError',
  { defaultMessage: 'People could not be loaded' }
);
export const PEOPLE_TELEMETRY_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.peopleTelemetryUnavailable',
  {
    defaultMessage: 'AI tool telemetry could not be read, so some usage is not shown.',
  }
);
export const PEOPLE_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.peopleSearchPlaceholder',
  { defaultMessage: 'Search person, email or AI tool' }
);
export const PEOPLE_SHOWN = (shown: number, total: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.peopleShown', {
    defaultMessage: 'Showing {shown} of {total} {total, plural, one {person} other {people}}',
    values: { shown, total },
  });
export const COLUMN_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.person',
  { defaultMessage: 'Person' }
);
export const COLUMN_AI_TOOLS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.aiTools',
  { defaultMessage: 'AI tools' }
);
export const COLUMN_PERSON_SESSIONS_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.sessionsTooltip',
  {
    defaultMessage:
      'Claude Code sessions in the last 30 days, from its telemetry. Cursor reports no sessions.',
  }
);
export const COLUMN_LAST_ACTIVE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.lastActive',
  { defaultMessage: 'Last active' }
);
export const COLUMN_PERSON_AGENTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.agents',
  { defaultMessage: 'Agents' }
);
export const COLUMN_PERSON_AGENTS_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.agentsTooltip',
  { defaultMessage: 'AI agents on your machines that act for this person.' }
);
export const PERSON_AGENT_SESSIONS = (sessions: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.people.agentSessions', {
    defaultMessage:
      '{sessions, plural, one {# session} other {# sessions}} seen on machines in the last 30 days. Select to view the agents.',
    values: { sessions },
  });
export const PERSON_AGENT_RISK_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.agentRiskTooltip',
  { defaultMessage: "The agent's own risk score. It isn't part of the person's score." }
);
export const PERSON_VIEW_AGENTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.viewAgents',
  { defaultMessage: 'View the agents' }
);
export const COLUMN_PERSON_RISK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.risk',
  { defaultMessage: 'Risk' }
);
export const COLUMN_PERSON_RISK_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.columns.riskTooltip',
  { defaultMessage: "The person's own risk score." }
);
export const PERSON_NO_USER_RECORD = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.noUserRecord',
  { defaultMessage: 'No user record' }
);
export const PERSON_NO_USER_RECORD_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.noUserRecordTooltip',
  {
    defaultMessage:
      'No user in the Entity Store has this email, so there is no risk score or watchlist for this account.',
  }
);
export const PERSON_OPEN_USER = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.openUser',
  { defaultMessage: 'Open user details' }
);
export const PERSON_TOOL_FROM_TELEMETRY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.toolFromTelemetry',
  { defaultMessage: 'Seen in its telemetry' }
);
export const PERSON_TOOL_FROM_AUDIT_LOG = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.toolFromAuditLog',
  { defaultMessage: 'Seen in its audit log, which has sign-ins and admin events but no sessions' }
);
export const PERSON_TOOL_FROM_AGENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.toolFromAgent',
  { defaultMessage: 'Seen running on a machine' }
);
export const PERSON_EXPAND_SESSIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.expandSessions',
  { defaultMessage: 'Show sessions' }
);
export const PERSON_COLLAPSE_SESSIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.collapseSessions',
  { defaultMessage: 'Hide sessions' }
);
export const PERSON_SESSIONS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionsTitle',
  { defaultMessage: 'Claude Code sessions, from telemetry' }
);
export const PERSON_SESSIONS_EMPTY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionsEmpty',
  { defaultMessage: 'No Claude Code sessions in the last 30 days.' }
);
export const PERSON_SESSIONS_ERROR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionsError',
  { defaultMessage: 'Sessions could not be loaded' }
);
export const PERSON_SESSION_STARTED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionStarted',
  { defaultMessage: 'Started' }
);
export const PERSON_SESSION_PROMPTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionPrompts',
  { defaultMessage: 'Prompts' }
);
export const PERSON_SESSION_TOOL_CALLS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionToolCalls',
  { defaultMessage: 'Tool calls' }
);
export const PERSON_SESSION_TOOLS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionTools',
  { defaultMessage: 'Tools' }
);
export const PERSON_SESSION_PROMPT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.people.sessionPrompt',
  { defaultMessage: 'Prompt' }
);
