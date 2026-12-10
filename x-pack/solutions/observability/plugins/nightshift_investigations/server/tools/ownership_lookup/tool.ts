/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { KibanaRequest } from '@kbn/core/server';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import {
  isAccepted,
  MAX_NAME_LENGTH,
  splitServices,
  teamSlug,
  type FieldMeta,
  type FieldSuggestion,
  type ServiceRecord,
  type Team,
} from '../../../common/ownership';
import { freshness } from '../../../common/ownership/freshness';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { serviceNamesFromSubjects } from '../../ownership/recorder_ownership';
import { agentFromRunContext } from '../../lib/conversation_learned_in';

export const OWNERSHIP_LOOKUP_TOOL_ID = 'platform.nightshift.ownership.lookup';

export const MAX_LOOKUP_SERVICES = 20;
export const MAX_LOOKUP_TEAMS = 10;
export const MAX_POINTERS = 10;
const MAX_URL_LENGTH = 300;
const MAX_LABEL_LENGTH = 120;

export type LookupRole = 'subject' | 'impacted' | 'requested';
export type PointerKind =
  | 'repo'
  | 'codeowners'
  | 'docs'
  | 'runbook'
  | 'alerts'
  | 'dashboard'
  | 'incidents'
  | 'page';

export interface Pointer {
  label: string;
  url: string;
  source: string;
  kind: PointerKind;
  last_seen_at?: string;
}

const ownershipLookupSchema = lazySchema(() =>
  z.object({
    services: z
      .array(z.string().max(MAX_NAME_LENGTH))
      .max(MAX_LOOKUP_SERVICES)
      .optional()
      .describe("Service names as you saw them. Leave out to use this investigation's services."),
    teams: z
      .array(z.string().max(MAX_NAME_LENGTH))
      .max(MAX_LOOKUP_TEAMS)
      .optional()
      .describe("Team names as you saw them. Leave out to use this investigation's teams."),
    include: z
      .enum(['subject', 'impacted', 'all'])
      .optional()
      .describe(
        'When you name nothing: only what the investigation is about (subject), only what it affects (impacted), or both (all, the default).'
      ),
  })
);

/** The part of Agent Builder's conversation client this reads. */
export interface LookupConversations {
  get: (id: string) => Promise<{ metadata?: Record<string, unknown> }>;
}

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** A link with no credentials, query or fragment: where to look, never a token. */
const cleanUrl = (raw: string): string | undefined => {
  try {
    const url = new URL(raw.replace(/[.,;:!?)\]>"']+$/, ''));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return undefined;
    }
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    const text = url.toString();
    return text.length <= MAX_URL_LENGTH ? text : undefined;
  } catch {
    return undefined;
  }
};

const kindOf = (url: string, text: string): PointerKind => {
  const lower = `${url} ${text}`.toLowerCase();
  if (/codeowners/.test(lower)) return 'codeowners';
  if (/runbook|playbook/.test(lower)) return 'runbook';
  if (/pagerduty\.com|rootly\.com|escalation|schedule|incident/.test(lower)) return 'incidents';
  if (/dashboard|grafana|datadog/.test(lower)) return 'dashboard';
  if (/alert|\/rules?\b/.test(lower)) return 'alerts';
  if (/github\.com\/[^/\s]+\/[^/\s]+\/?(\s|$)/.test(`${url} `) || /repository/.test(lower)) {
    return 'repo';
  }
  if (/\/docs?\b|readme|confluence|notion/.test(lower)) return 'docs';
  return 'page';
};

const KIND_ORDER: PointerKind[] = [
  'repo',
  'codeowners',
  'runbook',
  'docs',
  'alerts',
  'dashboard',
  'incidents',
  'page',
];

const sourceOf = (url: string, evidenceSource?: string): string => {
  if (evidenceSource) return evidenceSource;
  const host = new URL(url).hostname.toLowerCase();
  if (host.endsWith('github.com')) return 'github';
  if (host.endsWith('pagerduty.com')) return 'pagerduty';
  if (host.endsWith('rootly.com')) return 'rootly';
  if (host.endsWith('slack.com')) return 'slack';
  return host;
};

/** The text before a link, as its label: "GitHub repository", "PagerDuty team: Checkout". */
const labelBefore = (text: string, index: number, fallback: string): string => {
  const before = text
    .slice(0, index)
    .split(/;\s*/)
    .pop()!
    .replace(/https?:\/\/\S+/g, '')
    .trim()
    .replace(/[:\-–]+$/, '')
    .trim();
  return (before || fallback).slice(-MAX_LABEL_LENGTH);
};

interface Evidenceish {
  text?: string;
  evidence_source?: string;
  seen_at?: string;
  fallback: string;
}

const pointersFromText = ({ text, evidence_source, seen_at, fallback }: Evidenceish): Pointer[] => {
  const found: Pointer[] = [];
  for (const match of (text ?? '').matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = cleanUrl(match[0]);
    if (url) {
      const label = labelBefore(text!, match.index ?? 0, fallback);
      found.push({
        label,
        url,
        source: sourceOf(url, evidence_source),
        kind: kindOf(url, label),
        ...(seen_at ? { last_seen_at: seen_at } : {}),
      });
    }
  }
  return found;
};

const metaPointers = (
  meta: Record<string, FieldMeta> | undefined,
  suggestions: FieldSuggestion[] | undefined,
  fallback: string
): Pointer[] => [
  ...Object.values(meta ?? {}).flatMap(({ observation }) =>
    observation
      ? pointersFromText({
          text: observation.evidence,
          evidence_source: observation.evidence_source,
          seen_at: observation.seen_at,
          fallback,
        })
      : []
  ),
  ...(suggestions ?? []).flatMap((suggestion) =>
    pointersFromText({
      text: suggestion.evidence,
      evidence_source: suggestion.evidence_source,
      seen_at: suggestion.seen_at,
      fallback,
    })
  ),
];

const wikiPointers = (record: Pick<Team, 'wiki_evidence'>): Pointer[] =>
  (record.wiki_evidence ?? []).flatMap((entry) => {
    const url = entry.url ? cleanUrl(entry.url) : undefined;
    if (!url) return [];
    const label = (entry.label || entry.page_title).slice(0, MAX_LABEL_LENGTH);
    const kind = kindOf(url, label);
    return [{ label, url, source: entry.source, kind: kind === 'page' ? 'page' : kind }];
  });

/** One pointer per link, the clearest kind first, the newest first within a kind. */
const rankPointers = (pointers: Pointer[]): Pointer[] => {
  const byUrl = new Map<string, Pointer>();
  for (const pointer of pointers) {
    const existing = byUrl.get(pointer.url);
    if (
      !existing ||
      (pointer.kind !== 'page' && existing.kind === 'page') ||
      (pointer.last_seen_at ?? '') > (existing.last_seen_at ?? '')
    ) {
      byUrl.set(pointer.url, { ...existing, ...pointer, kind: pointer.kind });
    }
  }
  return [...byUrl.values()]
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '')
    )
    .slice(0, MAX_POINTERS);
};

const CONTACT_FIELDS = ['slack_channel', 'email', 'pagerduty'] as const;

const contactsOf = (team: Team, now: Date) => {
  const contacts: Record<string, unknown> = {};
  for (const field of CONTACT_FIELDS) {
    const value = team[field];
    if (!value) continue;
    const meta = team.meta?.[field];
    const observation = meta?.observation;
    contacts[field] = {
      value,
      source: meta?.last_set?.source ?? observation?.source ?? team.source,
      ...(observation?.evidence_source ? { evidence_source: observation.evidence_source } : {}),
      ...(observation ? { seen_at: observation.seen_at } : {}),
      freshness: freshness({ value, observation, keep_current: meta?.keep_current }, now).state,
    };
  }
  if (team.reached_via) {
    contacts.reached_via = { value: team.reached_via, source: team.source };
  }
  return contacts;
};

const NO_RECORD_NOTE = 'No record. Do not invent one: look in the connected sources instead.';
const SUGGESTED_NOTE =
  'Suggested, not confirmed by a person. Treat it as a hint and check it where you read it.';

const stateOfStatus = (status: string | undefined) =>
  isAccepted(status as never) ? 'confirmed' : 'suggested';

const matchesTeam = (team: Team, wanted: string) => {
  const slug = teamSlug(wanted);
  return (
    team.slug === slug ||
    team.name.toLowerCase() === wanted.toLowerCase() ||
    team.aliases.some((alias) => alias.toLowerCase().includes(wanted.toLowerCase()))
  );
};

const matchesService = (record: ServiceRecord, name: string) =>
  record.name === name || (record.telemetry_names ?? []).some((t) => t.toLowerCase() === name);

const serviceOutput = (
  name: string,
  role: LookupRole,
  record: ServiceRecord | undefined,
  teams: Team[],
  now: Date
) => {
  if (!record || record.no_record) {
    return { name, role, state: 'not recorded', note: NO_RECORD_NOTE };
  }
  const ownerState = record.owner ? stateOfStatus(record.owner.status) : undefined;
  const state = ownerState ?? (isAccepted(record.status) ? 'known' : 'suggested');
  const ownerTeam = record.owner
    ? teams.find((team) => team.slug === record.owner!.team)
    : undefined;
  const owned = ownerTeam?.services.find((service) => service.name === record.name);
  return {
    name: record.name,
    role,
    state,
    ...(state === 'suggested' ? { note: SUGGESTED_NOTE } : {}),
    ...(record.owner
      ? { owner_team: { name: record.owner.name, state: stateOfStatus(record.owner.status) } }
      : {}),
    ...(record.other_owners?.length
      ? {
          other_suggested_owners: record.other_owners
            .filter(({ status }) => status !== 'dismissed')
            .slice(0, 3)
            .map(({ name: owner, status }) => ({ name: owner, state: stateOfStatus(status) })),
        }
      : {}),
    ...(ownerTeam ? { contacts: contactsOf(ownerTeam, now) } : {}),
    ...(record.kind ? { kind: record.kind } : {}),
    telemetry_names: (record.telemetry_names ?? []).slice(0, MAX_POINTERS),
    seen_in: (record.seen_in ?? []).slice(0, MAX_POINTERS).map(({ source, detail, last_seen }) => ({
      source,
      ...(detail ? { detail } : {}),
      ...(last_seen ? { last_seen } : {}),
    })),
    // Where it runs, as the data scan read it (cluster, namespace, region): where to look first.
    ...(record.locations?.length ? { where_it_runs: record.locations.slice(0, 5) } : {}),
    where_to_look: rankPointers([
      ...metaPointers(record.meta, record.suggestions, `Service ${record.name}`),
      ...metaPointers(owned?.meta, owned?.suggestions, `Service ${record.name}`),
      ...wikiPointers(record),
      ...(ownerTeam
        ? [
            ...metaPointers(ownerTeam.meta, ownerTeam.suggestions, `Team ${ownerTeam.name}`),
            ...wikiPointers(ownerTeam),
          ]
        : []),
    ]),
  };
};

const teamOutput = (
  wanted: string,
  role: LookupRole,
  team: Team | undefined,
  now: Date,
  serviceNames: string[]
) => {
  if (!team || team.status === 'dismissed') {
    return { name: wanted, role, state: 'not recorded', note: NO_RECORD_NOTE };
  }
  const state = stateOfStatus(team.status);
  return {
    name: team.name,
    role,
    state,
    ...(state === 'suggested' ? { note: SUGGESTED_NOTE } : {}),
    contacts: contactsOf(team, now),
    // Other names the sources use for this team, so a reply says "also called X" and not "a
    // second team". Paths are relative to the Kibana base path: copy them, never build them.
    ...(team.aliases.length > 0 ? { names_in_sources: team.aliases } : {}),
    team_url: `/app/nightshift/teams?team=${encodeURIComponent(team.slug)}`,
    wiki_url: `/app/nightshift/knowledge/wiki?teamFilter=${encodeURIComponent(team.slug)}&view=explore`,
    services: serviceNames.slice(0, MAX_LOOKUP_SERVICES),
    where_to_look: rankPointers([
      ...metaPointers(team.meta, team.suggestions, `Team ${team.name}`),
      ...wikiPointers(team),
    ]),
  };
};

/**
 * What the investigation is about and what it affects, from the places they are kept: the alert's
 * service tags and the services and teams on the conversation (subject), and the impact entities
 * the agent recorded (impacted). A name in both is the subject.
 */
const subjectsAndImpacted = async ({
  request,
  conversationId,
  conversations,
  agenticInvestigations,
}: {
  request: KibanaRequest;
  conversationId: string | undefined;
  conversations?: LookupConversations;
  agenticInvestigations?: AgenticInvestigationsPluginStart;
}) => {
  const subject: string[] = [];
  const impacted: string[] = [];
  const teams: string[] = [];
  if (!conversationId) return { subject, impacted, teams };
  try {
    const metadata = (await conversations?.get(conversationId))?.metadata ?? {};
    subject.push(...splitServices(asList(metadata.services)));
    for (const team of [metadata.team, ...asList(metadata.teams)]) {
      if (typeof team === 'string' && team && !teams.includes(team)) teams.push(team);
    }
  } catch {
    // No metadata: the lookup falls back to what else is known.
  }
  if (agenticInvestigations) {
    try {
      subject.unshift(
        ...serviceNamesFromSubjects(
          await agenticInvestigations
            .getSubjectsClient(request)
            .listByConversationIds([conversationId])
        )
      );
    } catch {
      // The alert's own services are optional.
    }
    try {
      const findings = await agenticInvestigations
        .getFindingsWriter(request)
        .getFindings({ conversationId });
      impacted.push(
        ...splitServices(
          (findings?.impactEntities ?? []).map(
            ({ id, name }: { id: string; name?: string }) => name ?? id
          )
        )
      );
    } catch {
      // No recorded impact yet.
    }
  }
  const subjectSet = new Set(splitServices(subject));
  return {
    subject: [...subjectSet],
    impacted: impacted.filter((name) => !subjectSet.has(name)),
    teams,
  };
};

/**
 * Tells a Nightshift agent where to look for more about a service or team: who owns it, how to
 * reach them, and the links (repository, CODEOWNERS, PagerDuty, Rootly, wiki pages) Nightshift has
 * seen. It returns pointers, not the content behind them, and it only reads.
 */
export const createOwnershipLookupTool = ({
  getOwnership,
  getConversations,
  getAgenticInvestigations,
  now = () => new Date(),
}: {
  getOwnership: () => OwnershipClient | undefined;
  getConversations?: (request: KibanaRequest) => Promise<LookupConversations | undefined>;
  getAgenticInvestigations?: () => AgenticInvestigationsPluginStart | undefined;
  now?: () => Date;
}): BuiltinToolDefinition<typeof ownershipLookupSchema> => ({
  id: OWNERSHIP_LOOKUP_TOOL_ID,
  type: ToolType.builtin,
  description: `Look up where to find more about a service or team before you search blindly. For each service it returns the owning team (confirmed, or suggested and so only a hint), how to reach the team (Slack channel, email, PagerDuty, with where and when that was seen), telemetry names, and where_to_look: links Nightshift has seen (GitHub repository and CODEOWNERS, PagerDuty and Rootly pages, wiki pages). It returns pointers, not their content: follow them through the connected sources. With no input it covers this investigation's services and teams, each marked subject (what it is about) or impacted (what it affects); pass include to narrow that, or name services or teams yourself. A name with no record says so: never invent one. Read-only.`,
  tags: ['investigation', 'ownership'],
  schema: ownershipLookupSchema,
  annotations: {
    title: 'Where to look for a service or team',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ services, teams, include = 'all' }, context) => {
    const ownership = getOwnership();
    if (!ownership) {
      return {
        results: [
          createErrorResult({ message: 'Teams and services are not available.', metadata: {} }),
        ],
      };
    }
    try {
      const time = now();
      const named = services?.length || teams?.length;
      const conversationId = agentFromRunContext(context.runContext?.stack)?.conversationId;
      const known = named
        ? { subject: [], impacted: [], teams: [] as string[] }
        : await subjectsAndImpacted({
            request: context.request,
            conversationId,
            conversations: await getConversations?.(context.request),
            agenticInvestigations: getAgenticInvestigations?.(),
          });

      const wantedServices: Array<{ name: string; role: LookupRole }> = named
        ? splitServices(services).map((name) => ({ name, role: 'requested' as const }))
        : [
            ...(include === 'impacted'
              ? []
              : known.subject.map((name) => ({ name, role: 'subject' as const }))),
            ...(include === 'subject'
              ? []
              : known.impacted.map((name) => ({ name, role: 'impacted' as const }))),
          ];
      const wantedTeams: Array<{ name: string; role: LookupRole }> = named
        ? (teams ?? []).map((name) => ({ name, role: 'requested' as const }))
        : include === 'impacted'
          ? []
          : known.teams.map((name) => ({ name, role: 'subject' as const }));

      const [records, allTeams] = await Promise.all([
        ownership.listServices(context.request),
        ownership.listTeams(context.request),
      ]);
      const serviceResults = wantedServices.slice(0, MAX_LOOKUP_SERVICES).map(({ name, role }) =>
        serviceOutput(
          name,
          role,
          records.find((record) => matchesService(record, name)),
          allTeams,
          time
        )
      );
      const teamResults = wantedTeams.slice(0, MAX_LOOKUP_TEAMS).map(({ name, role }) => {
        const team = allTeams.find((candidate) => matchesTeam(candidate, name));
        return teamOutput(name, role, team, time, team?.services.map((s) => s.name) ?? []);
      });

      const nothingAsked = serviceResults.length === 0 && teamResults.length === 0;
      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              services: serviceResults,
              teams: teamResults,
              truncated:
                wantedServices.length > MAX_LOOKUP_SERVICES ||
                wantedTeams.length > MAX_LOOKUP_TEAMS,
              ...(nothingAsked
                ? {
                    note: 'This investigation has no services or teams recorded yet, and none were named. Name them in the input; do not invent any.',
                  }
                : {}),
            },
          },
        ],
      };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: error instanceof Error ? error.message : 'Could not look it up.',
            metadata: {},
          }),
        ],
      };
    }
  },
});
