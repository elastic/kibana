/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';

/**
 * What a team or service is missing, and a ready-made message asking the Nightshift agent to
 * suggest it. The agent only suggests (through ownership.report), so its findings land in To
 * confirm and Needs review; the message is a draft the person can edit before sending.
 */

const ONLY_SUGGEST = i18n.translate('xpack.nightshift.askMissing.onlySuggest', {
  defaultMessage: "Only suggest, with the source for each; don't change anything.",
});

const SOURCES_TO_CHECK = 'Rootly, PagerDuty, GitHub, Slack';

const MISSING_SERVICE = {
  owner: i18n.translate('xpack.nightshift.askMissing.owner', { defaultMessage: 'owner' }),
  kind: i18n.translate('xpack.nightshift.askMissing.kind', { defaultMessage: 'kind' }),
  telemetry: i18n.translate('xpack.nightshift.askMissing.telemetry', {
    defaultMessage: 'telemetry names',
  }),
};

const MISSING_TEAM = {
  slack_channel: i18n.translate('xpack.nightshift.askMissing.slack', { defaultMessage: 'Slack' }),
  email: i18n.translate('xpack.nightshift.askMissing.email', { defaultMessage: 'email' }),
  pagerduty: i18n.translate('xpack.nightshift.askMissing.pagerduty', {
    defaultMessage: 'PagerDuty',
  }),
  fallback_team: i18n.translate('xpack.nightshift.askMissing.fallback', {
    defaultMessage: 'fallback team',
  }),
  services: i18n.translate('xpack.nightshift.askMissing.services', { defaultMessage: 'services' }),
};

/** Owner, kind, and telemetry names (none linked to service.name). */
export const missingForService = (
  service: Pick<ServiceRecord, 'owner' | 'kind' | 'telemetry_names'>
): string[] => [
  ...(service.owner ? [] : [MISSING_SERVICE.owner]),
  ...(service.kind ? [] : [MISSING_SERVICE.kind]),
  ...((service.telemetry_names ?? []).length > 0 ? [] : [MISSING_SERVICE.telemetry]),
];

/** Slack, email, PagerDuty, fallback team, and services when it has none. */
export const missingForTeam = (
  team: Pick<OwnershipTeam, 'slack_channel' | 'email' | 'pagerduty' | 'fallback_team' | 'services'>
): string[] => [
  ...(team.slack_channel ? [] : [MISSING_TEAM.slack_channel]),
  ...(team.email ? [] : [MISSING_TEAM.email]),
  ...(team.pagerduty ? [] : [MISSING_TEAM.pagerduty]),
  ...(team.fallback_team ? [] : [MISSING_TEAM.fallback_team]),
  ...(team.services.some(({ status }) => status !== 'dismissed') ? [] : [MISSING_TEAM.services]),
];

const known = (aliases: readonly string[], sources: readonly string[]) =>
  [
    aliases.length > 0
      ? i18n.translate('xpack.nightshift.askMissing.aliases', {
          defaultMessage: 'It is also known as {aliases}.',
          values: { aliases: aliases.join(', ') },
        })
      : '',
    sources.length > 0
      ? i18n.translate('xpack.nightshift.askMissing.seenIn', {
          defaultMessage: 'It was seen in {sources}.',
          values: { sources: sources.join(', ') },
        })
      : '',
  ].filter(Boolean);

export const askMissingForService = (
  name: string,
  missing: readonly string[],
  sources: readonly string[] = []
): string =>
  [
    i18n.translate('xpack.nightshift.askMissing.serviceMessage', {
      defaultMessage: 'Suggest the missing details for the service {name}: {missing}.',
      values: { name, missing: missing.join(', ') },
    }),
    ...known([], sources),
    i18n.translate('xpack.nightshift.askMissing.checkWithData', {
      defaultMessage: 'Check {sources} and the data (service.name).',
      values: { sources: SOURCES_TO_CHECK },
    }),
    ONLY_SUGGEST,
  ].join(' ');

export const askMissingForTeam = (
  name: string,
  missing: readonly string[],
  aliases: readonly string[] = [],
  sources: readonly string[] = []
): string =>
  [
    i18n.translate('xpack.nightshift.askMissing.teamMessage', {
      defaultMessage: 'Suggest the missing details for the team {name}: {missing}.',
      values: { name, missing: missing.join(', ') },
    }),
    ...known(aliases, sources),
    i18n.translate('xpack.nightshift.askMissing.check', {
      defaultMessage: 'Check {sources}.',
      values: { sources: SOURCES_TO_CHECK },
    }),
    ONLY_SUGGEST,
  ].join(' ');

/** A list shortcut names at most this many; the rest are left for another round. */
export const ASK_LIST_MAX = 25;

const listed = (names: readonly string[]) => {
  const shown = names.slice(0, ASK_LIST_MAX);
  const more = names.length - shown.length;
  return more > 0
    ? i18n.translate('xpack.nightshift.askMissing.andMore', {
        defaultMessage: '{names} (and {more} more, for later)',
        values: { names: shown.join(', '), more },
      })
    : shown.join(', ');
};

export const askOwnersForServices = (names: readonly string[]): string =>
  [
    i18n.translate('xpack.nightshift.askMissing.ownersMessage', {
      defaultMessage:
        'Find the owner team for these {count, plural, one {# service} other {# services}}: {names}.',
      values: { count: Math.min(names.length, ASK_LIST_MAX), names: listed(names) },
    }),
    i18n.translate('xpack.nightshift.askMissing.checkWithData', {
      defaultMessage: 'Check {sources} and the data (service.name).',
      values: { sources: SOURCES_TO_CHECK },
    }),
    ONLY_SUGGEST,
  ].join(' ');

export const askContactsForTeams = (names: readonly string[]): string =>
  [
    i18n.translate('xpack.nightshift.askMissing.contactsMessage', {
      defaultMessage:
        'Find the contact details (Slack, email, PagerDuty, fallback team) for these {count, plural, one {# team} other {# teams}}: {names}.',
      values: { count: Math.min(names.length, ASK_LIST_MAX), names: listed(names) },
    }),
    i18n.translate('xpack.nightshift.askMissing.check', {
      defaultMessage: 'Check {sources}.',
      values: { sources: SOURCES_TO_CHECK },
    }),
    ONLY_SUGGEST,
  ].join(' ');

/** "Find knowledge": asks the agent to explore the connected sources and write up what it finds. */
export const askFindKnowledge = (kind: 'team' | 'service', name: string): string =>
  i18n.translate('xpack.nightshift.askMissing.findKnowledge', {
    defaultMessage:
      'Explore the connected sources (PagerDuty, Rootly, GitHub, Slack, our data) and find knowledge about the {kind, select, team {team} other {service}} {name}: runbooks, ownership, contacts, how it works. Add what you find to the wiki.',
    values: { kind, name },
  });

/** Short Manage prompts for Knowledge / Teams / Services header sparkles. */
export const MANAGE_CONTEXT_PROMPT = i18n.translate('xpack.nightshift.askMissing.manageContext', {
  defaultMessage: 'Help me manage my context',
});
export const MANAGE_TEAMS_PROMPT = i18n.translate('xpack.nightshift.askMissing.manageTeams', {
  defaultMessage: 'Help me manage my teams',
});
export const MANAGE_SERVICES_PROMPT = i18n.translate('xpack.nightshift.askMissing.manageServices', {
  defaultMessage: 'Help me manage my services',
});
export const MANAGE_AUTOMATIONS_PROMPT = i18n.translate(
  'xpack.nightshift.askMissing.manageAutomations',
  { defaultMessage: 'Help me manage my automations' }
);

/** "Give context": the draft the agent opens with, exactly this and nothing else. */
export const askGiveContext = (kind: 'teams' | 'services' | 'context'): string =>
  kind === 'context'
    ? MANAGE_CONTEXT_PROMPT
    : kind === 'teams'
      ? MANAGE_TEAMS_PROMPT
      : MANAGE_SERVICES_PROMPT;

/**
 * "Help me populate details": the prompt an entry's footer action opens the agent with, exactly
 * this. It starts with the words the skill listens for; the skill itself knows what to look for
 * and where, and reports each fact as a suggestion to accept.
 */
export const askHelpUpdate = (
  name: string,
  _options: { kind?: 'team' | 'service'; slug?: string } = {}
): string =>
  i18n.translate('xpack.nightshift.askMissing.helpPopulate', {
    defaultMessage: 'Help me populate details for {name}',
    values: { name },
  });

/** "Help me write this": the wiki page of a team or service that has none yet. */
export const askWriteWikiPage = (name: string, kind: 'team' | 'service'): string =>
  kind === 'team'
    ? i18n.translate('xpack.nightshift.askMissing.writeTeamWiki', {
        defaultMessage: 'Write the wiki page for the team {name}',
        values: { name },
      })
    : i18n.translate('xpack.nightshift.askMissing.writeServiceWiki', {
        defaultMessage: 'Write the wiki page for the service {name}',
        values: { name },
      });

/** "Onboard this team": the words the onboarding skill listens for, with the team named. */
export const askOnboardTeam = (name: string): string =>
  i18n.translate('xpack.nightshift.askMissing.onboardTeam', {
    defaultMessage: 'Help me onboard {name}',
    values: { name },
  });

/** The "Add service" form's "Help me add": the name, when one is typed, rides along. */
export const askAddService = (name?: string): string =>
  name
    ? i18n.translate('xpack.nightshift.askMissing.addServiceNamed', {
        defaultMessage: 'Help me add a service called {name}',
        values: { name },
      })
    : i18n.translate('xpack.nightshift.askMissing.addService', {
        defaultMessage: 'Help me add a service',
      });

/** The "Add team" form's "Help me onboard", with the typed name when there is one. */
export const askOnboardNewTeam = (name?: string): string =>
  name
    ? askOnboardTeam(name)
    : i18n.translate('xpack.nightshift.askMissing.onboardNewTeam', {
        defaultMessage: 'Help me onboard a team',
      });

/** Field-edit sparkles: ask Nightshift to suggest one field on a team or service. */
export const askSuggestField = (
  kind: 'team' | 'service',
  name: string,
  fieldLabel: string
): string =>
  i18n.translate('xpack.nightshift.askMissing.suggestField', {
    defaultMessage:
      'Suggest the {field} for the {kind, select, team {team} other {service}} {name}. Only suggest, with the source; do not change anything.',
    values: { kind, name, field: fieldLabel.toLowerCase() },
  });

/** The nudge after a GitHub scan: the draft the agent opens with, exactly this. */
export const askOwnersFromGithub = (): string =>
  i18n.translate('xpack.nightshift.askMissing.ownersFromGithub', {
    defaultMessage: 'Help me find owners for the services we found in GitHub',
  });
