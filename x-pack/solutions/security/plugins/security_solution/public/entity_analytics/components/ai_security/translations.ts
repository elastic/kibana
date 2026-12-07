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
      'What AI tools did in your environment. Each source is counted in its own unit, and each row opens its own evidence.',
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
  { defaultMessage: 'Filter the inventory' }
);
export const TILE_SUSPICIOUS_ACTIVITY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.suspiciousActivity.title',
  { defaultMessage: 'Open high or critical alerts' }
);
export const TILE_SUSPICIOUS_ACTIVITY_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.suspiciousActivity.description',
  { defaultMessage: 'Assets with an open high or critical alert, last 30 days' }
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
        '{count, plural, one {# open high or critical alert} other {# open high or critical alerts}} in the last 30 days',
      values: { count },
    }
  );
export const TILE_UNSANCTIONED_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.unsanctioned.title',
  { defaultMessage: 'Not approved' }
);
export const TILE_APPROVAL_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.unsanctioned.approvalDescription',
  { defaultMessage: 'Assets whose tool or account is not approved by a policy, last 30 days' }
);
export const NOT_APPROVED_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.badges.notApproved',
  { defaultMessage: 'Not approved' }
);
export const NOT_APPROVED_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.badges.notApprovedTooltip',
  { defaultMessage: 'This tool is not on the approved tools list' }
);
export const PERSONAL_ACCOUNT_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.badges.personalAccount',
  { defaultMessage: 'Personal account' }
);
export const PERSONAL_ACCOUNT_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.badges.personalAccountTooltip',
  { defaultMessage: 'The account\u2019s email domain is not on the approved domains list' }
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
  { defaultMessage: 'Acting for users on watchlists' }
);
export const TILE_PERSON_WATCHLISTS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tiles.personWatchlists.description',
  { defaultMessage: 'Requested by someone on a watchlist' }
);

/** The table lists every row, mock ones included, so the line says how many of the rows shown are mock data. */
export const ASSETS_SHOWN = (shown: number, total: number, mock: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.assetsShown', {
    defaultMessage:
      'Showing {shown} of {total} {total, plural, one {asset} other {assets}}{mock, plural, =0 {} other {, # of them mock data}}',
    values: { shown, total, mock },
  });

export const UNSANCTIONED_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unsanctionedBadge',
  { defaultMessage: 'Unsanctioned' }
);
export const UNSANCTIONED_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unsanctionedBadgeTooltip',
  { defaultMessage: 'On the Unsanctioned AI agents watchlist' }
);
export const UNATTENDED_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unattendedBadge',
  { defaultMessage: 'Runs unattended' }
);
export const UNATTENDED_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.unattendedBadgeTooltip',
  { defaultMessage: 'Scheduled or scripted sessions in the last 30 days' }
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

export const GROUP_NO_MATCHING_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.noMatchingPerson',
  { defaultMessage: 'No matching user' }
);
export const GROUP_NO_ACCOUNT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.group.noAccount',
  { defaultMessage: 'No requester' }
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
  { defaultMessage: 'Users:' }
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
export const COLUMN_ASSET = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.asset',
  { defaultMessage: 'Asset and account' }
);
export const COLUMN_ALERT_OR_POLICY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.alertOrPolicy',
  { defaultMessage: 'Alert or policy' }
);
export const COLUMN_SEEN_BY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.seenBy',
  { defaultMessage: 'Source' }
);
export const SEEN_BY_OSQUERY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.seenBy.osquery',
  { defaultMessage: 'osquery' }
);
export const MACHINE_COUNT = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.machineCount', {
    defaultMessage: '{count, plural, one {# machine} other {# machines}}',
    values: { count },
  });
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
  { defaultMessage: 'Activity' }
);
export const COLUMN_SESSIONS_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.sessionsTooltip',
  {
    defaultMessage:
      'Activity of this asset in the last 30 days, from the session summaries: each kind in its own unit.',
  }
);
export const SESSIONS_TOOLTIP = (unattended: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionsTooltip', {
    defaultMessage:
      '{unattended, plural, =0 {None ran unattended} one {# ran unattended} other {# ran unattended}}',
    values: { unattended },
  });
export const COLUMN_AGENT_RISK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.agentRisk',
  { defaultMessage: 'Agent risk' }
);
export const COLUMN_AGENT_RISK_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.agentRiskTooltip',
  { defaultMessage: 'Risk score of this agent, from alerts on it and its watchlists.' }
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
    defaultMessage: 'Search assets, accounts or machines',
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
    defaultMessage: 'AI assets could not be loaded',
  }
);

export const AGENTS_EMPTY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.agentsEmptyTitle',
  { defaultMessage: 'No AI assets seen on your machines' }
);
export const AGENTS_EMPTY_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.agentsEmptyBody',
  {
    defaultMessage:
      'Assets come from Elastic Defend on your machines, and it has reported none in this space.',
  }
);

export const TAB_SESSIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.sessions',
  { defaultMessage: 'Activity' }
);
export const TAB_AGENTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.tabs.agents',
  { defaultMessage: 'Inventory' }
);
export const SESSIONS_EMPTY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.emptyTitle',
  { defaultMessage: 'No sessions' }
);
export const SESSIONS_EMPTY_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.emptyBody',
  { defaultMessage: 'No AI agent ran a session in the last 30 days.' }
);
export const SESSIONS_LOAD_ERROR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.loadError',
  { defaultMessage: 'Sessions could not be loaded' }
);
/**
 * "23 sessions, 16 launches, 12 with an alert": a launch is a process tree with no vendor session ID.
 * Without launches it reads "23 sessions, 12 with an alert".
 */
export const SESSIONS_SHOWN = (sessions: number, launches: number, withAlert: number) =>
  launches === 0
    ? i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessions.shown', {
        defaultMessage:
          '{sessions, plural, one {# session} other {# sessions}}, {withAlert} with an alert',
        values: { sessions, withAlert },
      })
    : i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessions.shownLaunches', {
        defaultMessage:
          '{sessions, plural, one {# session} other {# sessions}}, {launches, plural, one {# launch} other {# launches}}, {withAlert} with an alert',
        values: { sessions, launches, withAlert },
      });
export const LAUNCH_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.launchBadge',
  { defaultMessage: 'Launch' }
);
export const LAUNCH_LINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.launchLine',
  { defaultMessage: 'Endpoint activity seen by Elastic Defend only' }
);
/** How strong each link is, from the source it came from. Worked out where shown and never stored. */
export const LINK_REPORTED_BY_DEFEND = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.link.reportedByDefend',
  { defaultMessage: 'Reported by Elastic Defend' }
);
export const LINK_SAME_SESSION_ID = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.link.sameSessionId',
  { defaultMessage: 'Elastic Defend and telemetry joined by the same session ID' }
);
export const LINK_INFERRED_FROM_COMMAND = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.link.inferredFromCommand',
  { defaultMessage: 'Inferred from the command text' }
);
export const COLUMN_SEVERITY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.severity',
  { defaultMessage: 'Severity' }
);
export const COLUMN_STARTED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.started',
  { defaultMessage: 'Started' }
);
export const COLUMN_DETECTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.detection',
  { defaultMessage: 'Detection' }
);
export const COLUMN_COMMANDS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.commands',
  { defaultMessage: 'Commands' }
);
export const COLUMN_MACHINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.machine',
  { defaultMessage: 'Machine' }
);
export const WHY_MORE_ALERTS = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessions.whyMoreAlerts', {
    defaultMessage: '+{count} more',
    values: { count },
  });
export const WHY_CLOSED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.whyClosed',
  { defaultMessage: 'closed' }
);
export const OPEN_SESSION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.open',
  { defaultMessage: 'Open this session' }
);

export const COLUMN_MACHINES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.machines',
  { defaultMessage: 'Machines' }
);
export const NO_MACHINES_CLAUDE_CODE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noMachinesClaudeCode',
  { defaultMessage: 'Not sent by Claude Code telemetry' }
);
export const NO_MACHINES_CURSOR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noMachinesCursor',
  { defaultMessage: 'Not sent by Cursor' }
);
export const NO_ACCOUNT_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noAccountReason',
  { defaultMessage: 'No requester reported' }
);
export const NO_SESSIONS_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noSessionsReason',
  { defaultMessage: 'No sessions in 30 days' }
);
export const NO_LAST_SEEN_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noLastSeenReason',
  { defaultMessage: 'Not recorded on this row' }
);
export const NO_RISK_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noRiskReason',
  { defaultMessage: 'No alerts to score' }
);
export const NO_WATCHLISTS_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noWatchlistsReason',
  { defaultMessage: 'On no watchlist' }
);
export const ALERTS_UNREADABLE_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.alertsUnreadableReason',
  { defaultMessage: 'Alerts could not be read' }
);
export const SESSIONS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.description',
  { defaultMessage: 'Every session in the last 30 days.' }
);
export const DETECTION_BADGE_TOOLTIP = (rule: string, severity: string, alerts: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.detectionBadgeTooltip', {
    defaultMessage:
      '{severity} detection: {rule}. {alerts, plural, one {# open alert} other {# open alerts}} in the last 7 days.',
    values: { rule, severity, alerts },
  });
export const DETECTIONS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.detections.title',
  { defaultMessage: 'Detections in the last 30 days' }
);
export const DETECTION_COUNTS = (alerts: number, agents: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.detections.counts', {
    defaultMessage:
      '{alerts, plural, one {# alert} other {# alerts}} on {agents, plural, one {# agent} other {# agents}}',
    values: { alerts, agents },
  });
export const COLUMN_PROMPTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.prompts',
  { defaultMessage: 'Prompts' }
);
export const NO_ALERT_IN_SESSION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.noAlert',
  { defaultMessage: 'No alert fired in this session' }
);
/** The source's own name: no source sends a machine unless Elastic Defend saw the session. */
export const NO_HOST_FOR_SESSION = (source: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessions.noHostFor', {
    defaultMessage: 'Not sent by {source}',
    values: { source },
  });
export const SESSION_RUNNING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.running',
  { defaultMessage: 'Running now' }
);
export const SESSION_NO_END = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.noEnd',
  { defaultMessage: 'No end recorded' }
);
export const SESSION_PROMPTS_OFF_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.promptsOffBadge',
  { defaultMessage: 'Permission prompts off' }
);
export const SESSION_HEADLESS_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.headlessBadge',
  { defaultMessage: 'Headless' }
);
export const SESSION_UNATTENDED_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.unattendedBadge',
  { defaultMessage: 'Unattended' }
);
export const SESSIONS_LOADING_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionsLoadingReason',
  { defaultMessage: 'Reading sessions' }
);
export const SESSIONS_MISSING_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionsMissingReason',
  { defaultMessage: 'Waiting for the first run' }
);
export const SESSIONS_ERROR_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessionsErrorReason',
  { defaultMessage: "Couldn't read sessions" }
);
export const SESSIONS_MISSING_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.missingTitle',
  { defaultMessage: 'No sessions written yet' }
);
export const SESSIONS_MISSING_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.missingBody',
  {
    defaultMessage:
      'Stored sessions are on for this space, and the job has not written any yet. It runs every 10 minutes.',
  }
);
export const SESSIONS_ERROR_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.errorBody',
  {
    defaultMessage:
      "The sessions could not be read. A direct read needs read access to the vendors' telemetry and Elastic Defend events, and a stored read needs read access to the .ai-agent-sessions-* indices.",
  }
);
export const SOURCES_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.title',
  { defaultMessage: 'Where this page gets its data' }
);
export const SOURCE_SENDING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.sending',
  { defaultMessage: 'Sending data to this space' }
);
export const SOURCE_NOT_SENDING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.notSending',
  { defaultMessage: 'No data from this source in the last 30 days' }
);
export const SOURCE_ENDPOINT_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.endpointName',
  { defaultMessage: 'Elastic Defend' }
);
export const SOURCE_ENDPOINT_ADDS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.endpointAdds',
  { defaultMessage: 'Adds the machine, the commands an agent ran and the alerts on them.' }
);
export const SOURCE_CLAUDE_CODE_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.claudeCodeName',
  { defaultMessage: 'Claude Code' }
);
export const SOURCE_CLAUDE_CODE_ADDS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.claudeCodeAdds',
  {
    defaultMessage: 'Adds each session with its prompts and tool calls, and the Claude Code rules.',
  }
);
export const SOURCE_CURSOR_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.cursorName',
  { defaultMessage: 'Cursor' }
);
export const SOURCE_CURSOR_ADDS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.cursorAdds',
  { defaultMessage: 'Adds who uses Cursor, from its audit log.' }
);
export const OPEN_INTEGRATION = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.openIntegration',
  { defaultMessage: 'Open the integration' }
);

/** A session the vendor sent no account email for, such as one on an API key, Bedrock, Vertex or Foundry. */
export const ACCOUNT_NOT_REPORTED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.accountNotReported',
  { defaultMessage: 'Account not reported by the vendor' }
);
export const COLUMN_FIRST_PROMPT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.columns.firstPrompt',
  { defaultMessage: 'First prompt' }
);
/** The vendor's telemetry saw the session and sent no prompt text, which the customer has to turn on. */
export const PROMPT_NOT_SENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.promptNotSent',
  { defaultMessage: 'Prompt text not sent by the vendor' }
);
export const NO_TELEMETRY_FOR_PROMPT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.noTelemetryForPrompt',
  { defaultMessage: 'No vendor telemetry for this session' }
);
/** The line that says what Entity Store adds when it isn't installed in the space. */
export const STORE_ADDS_LINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.storeAdds',
  {
    defaultMessage: 'Turn on Entity Store to add the user behind each account and their risk.',
  }
);
export const STORE_ONLY_AGENTS = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.storeOnlyAgents', {
    defaultMessage:
      '{count, plural, one {# more agent is} other {# more agents are}} in Entity Store with no session in the last 30 days.',
    values: { count },
  });
export const SESSION_OPEN_NO_AGENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sessions.openNoAgent',
  { defaultMessage: 'Show what the summary holds' }
);

export const COLUMN_GROUPED_BY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.groupedBy',
  { defaultMessage: 'Kind' }
);
export const NO_PERSON_WHY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noPersonWhy',
  {
    defaultMessage:
      "No identity provider row in Entity Store has this account's email, so there is no user to link it to. The account is the vendor's record and not a confirmed identity.",
  }
);
export const LINKED_ACCOUNTS = (linked: number, unlinked: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.linkedAccounts', {
    defaultMessage:
      '{linked, plural, one {# account is} other {# accounts are}} linked to a user, and {unlinked} {unlinked, plural, one {is} other {are}} not.',
    values: { linked, unlinked },
  });
export const SHOW_UNLINKED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.showUnlinked',
  { defaultMessage: 'Show the accounts not linked' }
);
export const MOCK_SWITCH = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.mockSwitch', {
    defaultMessage: 'Count mock data ({count})',
    values: { count },
  });
export const WINDOW_LINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.windowLine',
  { defaultMessage: 'Every count and list on this page covers the last 30 days.' }
);

export const GROUPED_BY_ACCOUNT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupedBy.account',
  { defaultMessage: 'Tool and account' }
);

export const GROUPED_BY_INSTALL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupedBy.install',
  { defaultMessage: 'Tool, machine and OS user' }
);

export const GROUPED_BY_HOSTED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.groupedBy.hosted',
  { defaultMessage: 'Vendor agent ID' }
);

export const COLUMN_PERSON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.person',
  { defaultMessage: 'User' }
);

export const COLUMN_PERSON_RISK = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.personRisk',
  { defaultMessage: 'User risk' }
);

export const COLUMN_PERSON_RISK_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.columns.personRiskTooltip',
  {
    defaultMessage:
      'The risk of the user the account is linked to in Entity Store. It includes alerts from their other accounts.',
  }
);

export const NO_PERSON_REASON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.noPersonReason',
  { defaultMessage: 'Account not linked to a user' }
);

export const SESSION_KIND_COUNT = (
  kind: 'conversation' | 'agent_run' | 'mcp_connection' | 'endpoint_launch',
  count: number
): string => {
  switch (kind) {
    case 'conversation':
      return i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.kind.conversation', {
        defaultMessage: '{count, plural, one {# conversation} other {# conversations}}',
        values: { count },
      });
    case 'agent_run':
      return i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.kind.agentRun', {
        defaultMessage: '{count, plural, one {# agent run} other {# agent runs}}',
        values: { count },
      });
    case 'mcp_connection':
      return i18n.translate(
        'xpack.securitySolution.entityAnalytics.aiSecurity.kind.mcpConnection',
        {
          defaultMessage: '{count, plural, one {# MCP connection} other {# MCP connections}}',
          values: { count },
        }
      );
    case 'endpoint_launch':
      return i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.kind.launch', {
        defaultMessage: '{count, plural, one {# launch} other {# launches}}',
        values: { count },
      });
  }
};

export const OPEN_ASSET = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.openAsset',
  { defaultMessage: 'Open asset' }
);

export const SHOWING_SESSIONS_OF = (name: string): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.showingSessionsOf', {
    defaultMessage: 'Sessions of {name}',
    values: { name },
  });

export const CLEAR_GROUP_FILTER = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.clearGroupFilter',
  { defaultMessage: 'Show every session' }
);

export const SOURCE_AGENT_BUILDER_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.agentBuilder',
  { defaultMessage: 'Agent Builder' }
);
export const SOURCE_CLAUDE_DESKTOP_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.claudeDesktop',
  { defaultMessage: 'Claude Desktop' }
);
export const SOURCE_GOOGLE_ADK_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.googleAdk',
  { defaultMessage: 'Google ADK' }
);
export const SOURCE_CODEX_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.codex',
  { defaultMessage: 'Codex' }
);
export const SOURCE_CHATGPT_ENTERPRISE_NAME = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.sources.chatgptEnterprise',
  { defaultMessage: 'ChatGPT Enterprise' }
);

export const MOCK_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.mockBadge',
  { defaultMessage: 'Mock data' }
);
export const MOCK_BADGE_TOOLTIP = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.mockBadgeTooltip',
  {
    defaultMessage:
      'Generated from a published schema, not collected. It shows the page can hold the shape, not that the provider sends the field.',
  }
);

export const SESSIONS_SHOWN_BY_KIND = (byKind: string, withAlerts: number): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionsShownByKind', {
    defaultMessage: '{byKind}. {withAlerts} with an alert.',
    values: { byKind, withAlerts },
  });

export const POLICY_FINDING_BADGE = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.policyFindingBadge', {
    defaultMessage: 'Policy finding · {count}',
    values: { count },
  });
export const POLICY_FINDING_BADGE_TOOLTIP = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.policyFindingBadgeTooltip', {
    defaultMessage:
      '{count, plural, one {# action matched} other {# actions matched}} a policy. Whether they count in a risk score is shown on each finding.',
    values: { count },
  });
export const POLICY_FINDING_NAMED_COUNT = (policy: string, count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.policyFindingNamedCount', {
    defaultMessage: '{policy} · {count}',
    values: { policy, count },
  });
export const POLICY_FINDING_OPEN = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.policyFindingOpen',
  { defaultMessage: 'Open the action the finding is on' }
);

export const ASSETS_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.assets',
  { defaultMessage: 'Assets' }
);
export const FILTER_LINKED = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.header.linked', {
    defaultMessage: '{count} linked',
    values: { count },
  });
export const FILTER_UNLINKED = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.header.unlinked', {
    defaultMessage: '{count} unlinked',
    values: { count },
  });
export const LAST_30_DAYS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.last30Days',
  { defaultMessage: 'Last 30 days' }
);
export const FILTER_ALL_ACCOUNTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.allAccounts',
  { defaultMessage: 'Show all assets' }
);
export const FILTER_ALL_SOURCES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.allSources',
  { defaultMessage: 'All sources' }
);
export const FILTER_ALL_RULES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.allRules',
  { defaultMessage: 'All rules and policies' }
);
export const FILTER_SOURCE_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.sourceLabel',
  { defaultMessage: 'Source' }
);
export const FILTER_RULE_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.aiSecurity.header.ruleLabel',
  { defaultMessage: 'Rule or policy' }
);
