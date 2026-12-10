/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { teamSlug } from '../../common/ownership';
import { lintWikiContent } from '../wiki/lint_content';
import type { RootlyResource } from './rootly_client';

/** A retrospective or service summary is kept short; the full text stays in Rootly. */
export const MAX_SUMMARY_LENGTH = 400;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 200;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

/**
 * Plain text that is safe to keep in the wiki: no markup, links, e-mail addresses or @mentions,
 * which are where people's names and contact details live in incident text. Cut at a word.
 */
export const sanitizeSummary = (value: unknown, max = MAX_SUMMARY_LENGTH): string | undefined => {
  const text = asString(value);
  if (!text) {
    return undefined;
  }
  const plain = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/(^|\s)@[\w.-]+/g, ' ')
    .replace(/[*_`>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length < 3) {
    return undefined;
  }
  if (plain.length <= max) {
    return plain;
  }
  const cut = plain.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\s]+$/, '')}…`;
};

const slugify = (text: string, max: number): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');

const nameOf = (resource: RootlyResource): string | undefined => asString(resource.attributes.name);

const relatedIds = (resource: RootlyResource, relationship: string): string[] => {
  const data = resource.relationships?.[relationship]?.data;
  return (Array.isArray(data) ? data : [])
    .map((ref) =>
      typeof ref === 'object' && ref !== null ? (ref as { id?: string }).id : undefined
    )
    .filter((id): id is string => typeof id === 'string');
};

const idList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : []).filter((id): id is string => typeof id === 'string');

/** Where Rootly's own app lists teams and services (documented in Rootly's user permissions). */
export const ROOTLY_TEAMS_URL = 'https://rootly.com/account/teams';
export const ROOTLY_SERVICES_URL = 'https://rootly.com/account/services';

/** What a page was written from, before the importer adds the connector as its source. */
export interface PlannedEvidence {
  label: string;
  url?: string;
}

/** A web link from Rootly's own data, never one built from an id. */
const asWebUrl = (value: unknown): string | undefined => {
  const text = asString(value);
  if (!text) {
    return undefined;
  }
  try {
    const url = new URL(text);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

/** A page ready to write, or the reason it cannot be. */
export type PlannedPage =
  | {
      kind: 'page';
      entityType: 'service' | 'postmortem';
      slug: string;
      title: string;
      description: string;
      content: string;
      evidence: PlannedEvidence[];
    }
  | { kind: 'skipped'; reason: 'no_content' | 'lint' | 'excluded' };

/** Wiki pages describe durable structure: a date, id or event count in the text keeps a page out. */
const lintBlocks = (page: { slug: string; title: string; description: string; content: string }) =>
  lintWikiContent([page.slug, page.title, page.description, page.content].join('\n')).some(
    ({ blocking }) => blocking
  );

/**
 * Builds the page, dropping the free-text summary when it is what trips the content rules
 * (it often quotes a time or an id) and keeping the title, severity and services.
 */
const finalize = (
  base: {
    entityType: 'service' | 'postmortem';
    slug: string;
    title: string;
    evidence: PlannedEvidence[];
  },
  describe: (withSummary: boolean) => { description: string; content: string } | undefined
): PlannedPage => {
  for (const withSummary of [true, false]) {
    const built = describe(withSummary);
    if (!built) {
      continue;
    }
    const page = { ...base, ...built };
    if (!lintBlocks(page)) {
      return { kind: 'page', ...page };
    }
  }
  return { kind: 'skipped', reason: describe(false) ? 'lint' : 'no_content' };
};

export interface RootlyServiceInput {
  service: RootlyResource;
  /** Name of the owning team, when Rootly records one. */
  ownerTeamName?: string;
}

export const planServicePage = ({ service, ownerTeamName }: RootlyServiceInput): PlannedPage => {
  const name = nameOf(service);
  const slug = asString(service.attributes.slug) ?? (name ? slugify(name, 80) : undefined);
  if (!name || !slug) {
    return { kind: 'skipped', reason: 'no_content' };
  }
  return finalize(
    {
      entityType: 'service',
      slug: slugify(slug, 80),
      title: name.slice(0, MAX_TITLE_LENGTH),
      // Rootly gives a service no link of its own, so this points at its services list.
      evidence: [{ label: `Rootly service: ${name}`.slice(0, 200), url: ROOTLY_SERVICES_URL }],
    },
    (withSummary) => {
      const summary = withSummary ? sanitizeSummary(service.attributes.description) : undefined;
      if (!summary && !ownerTeamName) {
        return undefined;
      }
      const sections = [
        ...(summary ? [`## Overview\n${summary}`] : []),
        ...(ownerTeamName ? [`## Ownership\nRootly lists ${ownerTeamName} as the owner.`] : []),
      ];
      return {
        description: (summary ?? `Rootly service owned by ${ownerTeamName}`).slice(
          0,
          MAX_DESCRIPTION_LENGTH
        ),
        content: sections.join('\n\n'),
      };
    }
  );
};

const severityName = (incident: RootlyResource): string | undefined => {
  const severity = incident.attributes.severity;
  const data =
    typeof severity === 'object' && severity !== null
      ? (severity as { data?: unknown }).data
      : undefined;
  const attributes =
    typeof data === 'object' && data !== null
      ? (data as { attributes?: { name?: unknown } }).attributes
      : undefined;
  return asString(attributes?.name);
};

export interface RootlyPostmortemInput {
  incident: RootlyResource;
  /** Names of the services Rootly attaches to the incident. */
  serviceNames: string[];
  /** Names of the teams (groups) Rootly attaches to the incident. */
  teamNames?: string[];
  /** `incident` for a recent incident whatever its retrospective, else `retrospective`. */
  label?: 'incident' | 'retrospective';
}

/** A page for an incident with a published retrospective. The retrospective text itself is not copied. */
/** Incident kinds that describe something that really happened. Tests and examples do not. */
const REAL_INCIDENT_KINDS: ReadonlySet<string> = new Set(['normal', 'backfilled']);

export const planPostmortemPage = ({
  incident,
  serviceNames,
  teamNames = [],
  label = 'retrospective',
}: RootlyPostmortemInput): PlannedPage => {
  const title = asString(incident.attributes.title);
  if (!title) {
    return { kind: 'skipped', reason: 'no_content' };
  }
  // A private incident was kept private for a reason, and a test incident is not knowledge.
  const kind = asString(incident.attributes.kind);
  if (
    incident.attributes.private === true ||
    (kind !== undefined && !REAL_INCIDENT_KINDS.has(kind))
  ) {
    return { kind: 'skipped', reason: 'excluded' };
  }
  const sequential = incident.attributes.sequential_id;
  const key =
    typeof sequential === 'number' || typeof sequential === 'string'
      ? String(sequential)
      : incident.id.slice(0, 8);
  const severity = severityName(incident);
  const services = [...new Set(serviceNames)].slice(0, 6);
  const teams = [...new Set(teamNames)].slice(0, 4);
  // The time goes in the evidence label, not the text: wiki text keeps dates out.
  const happened = asString(incident.attributes.started_at ?? incident.attributes.created_at);
  const day = happened && /^\d{4}-\d{2}-\d{2}/.test(happened) ? happened.slice(0, 10) : undefined;
  return finalize(
    {
      entityType: 'postmortem',
      slug: `rootly-incident-${key}-${slugify(title, 40)}`,
      title: title.slice(0, MAX_TITLE_LENGTH),
      evidence: [
        {
          label: `Rootly incident: ${title}${day ? ` (${day})` : ''}`.slice(0, 200),
          // The incident's own link from Rootly, when it sent one.
          ...(asWebUrl(incident.attributes.url) ? { url: asWebUrl(incident.attributes.url) } : {}),
        },
      ],
    },
    (withSummary) => {
      const summary = withSummary ? sanitizeSummary(incident.attributes.summary) : undefined;
      const facts = [
        ...(severity ? [`Severity: ${severity}.`] : []),
        ...(services.length > 0 ? [`Services: ${services.join(', ')}.`] : []),
        ...(teams.length > 0 ? [`Teams: ${teams.join(', ')}.`] : []),
      ];
      if (!summary && facts.length === 0) {
        return undefined;
      }
      return {
        description: [
          label === 'incident' ? 'Rootly incident' : 'Rootly retrospective',
          ...(severity ? [severity] : []),
          ...(services.length > 0 ? [services.join(', ')] : []),
        ]
          .join(' · ')
          .slice(0, MAX_DESCRIPTION_LENGTH),
        content: `## Incident summary\n${[...(summary ? [summary] : []), ...facts].join('\n\n')}`,
      };
    }
  );
};

export interface RootlyTeamPlan {
  name: string;
  aliases: string[];
  services: string[];
  /** The team's page when Rootly sends one, else its teams list. */
  url: string;
  /** Each service's page when Rootly sends one, else its services list, with what was read. */
  service_links: Record<string, { url: string; evidence: string }>;
}

/**
 * Rootly teams worth keeping: the ones that handled incidents, own an imported service, or are
 * already known to Nightshift (which only gain an alias). Most of Rootly's 140 teams are copies
 * of PagerDuty teams that never had an incident, and would only crowd the team list.
 */
export const planTeams = ({
  teams,
  services,
  knownTeamSlugs,
  maxNewTeams = 100,
}: {
  teams: RootlyResource[];
  services: RootlyResource[];
  knownTeamSlugs: ReadonlySet<string>;
  maxNewTeams?: number;
}): { plans: RootlyTeamPlan[]; skipped: number } => {
  const servicesByTeamId = new Map<string, string[]>();
  const linkOf = new Map<string, string>();
  for (const service of services) {
    const name = nameOf(service);
    if (!name) {
      continue;
    }
    linkOf.set(
      name,
      asWebUrl(service.attributes.public_url) ??
        asWebUrl(service.attributes.url) ??
        ROOTLY_SERVICES_URL
    );
    for (const teamId of [
      ...idList(service.attributes.owner_group_ids),
      ...idList(service.attributes.owners_group_ids),
    ]) {
      servicesByTeamId.set(teamId, [...(servicesByTeamId.get(teamId) ?? []), name]);
    }
  }

  const plans: RootlyTeamPlan[] = [];
  let skipped = 0;
  let newTeams = 0;
  const ranked = [...teams].sort(
    (a, b) => Number(b.attributes.incidents_count ?? 0) - Number(a.attributes.incidents_count ?? 0)
  );
  for (const team of ranked) {
    const name = nameOf(team);
    const slug = name ? teamSlug(name) : '';
    if (!name || !slug) {
      continue;
    }
    // Rootly keeps retired teams around, named like "[Deprecated] ...".
    if (/^\[?\s*deprecated\b/i.test(name)) {
      skipped += 1;
      continue;
    }
    const owned = servicesByTeamId.get(team.id) ?? [];
    const known = knownTeamSlugs.has(slug);
    const active = Number(team.attributes.incidents_count ?? 0) > 0;
    if (!known && !active && owned.length === 0) {
      skipped += 1;
      continue;
    }
    if (!known) {
      if (newTeams >= maxNewTeams) {
        skipped += 1;
        continue;
      }
      newTeams += 1;
    }
    const teamUrl =
      asWebUrl(team.attributes.public_url) ?? asWebUrl(team.attributes.url) ?? ROOTLY_TEAMS_URL;
    plans.push({
      name,
      aliases: [`Rootly: ${name}`],
      services: [...new Set(owned)],
      url: teamUrl,
      service_links: Object.fromEntries(
        [...new Set(owned)].map((serviceName) => {
          const url = linkOf.get(serviceName) ?? ROOTLY_SERVICES_URL;
          return [
            serviceName,
            {
              url,
              evidence: `Rootly service: ${serviceName}, owner group ${name} ${url}`.slice(0, 500),
            },
          ];
        })
      ),
    });
  }
  return { plans, skipped };
};

/**
 * Service names an incident links to. Prefers `included` from the same read; falls back to the
 * space's full services list so a sparse include still resolves names for the wiki / graph.
 */
export const serviceNamesFor = (
  incident: RootlyResource,
  included: RootlyResource[],
  knownServices: RootlyResource[] = []
): string[] => {
  const byId = new Map(
    [...knownServices, ...included]
      .filter(({ type }) => type === 'services')
      .flatMap((row) => {
        const name = nameOf(row);
        return name ? [[row.id, name] as const] : [];
      })
  );
  return relatedIds(incident, 'services')
    .map((id) => byId.get(id))
    .filter((name): name is string => name !== undefined);
};

/** Names of the teams (Rootly groups) an incident was handled by, from `included`. */
export const teamNamesFor = (
  incident: RootlyResource,
  included: RootlyResource[],
  knownTeams: RootlyResource[] = []
): string[] => {
  const byId = new Map(
    [...knownTeams, ...included]
      .filter(({ type }) => type === 'groups')
      .flatMap((row) => {
        const name = nameOf(row);
        return name ? [[row.id, name] as const] : [];
      })
  );
  return relatedIds(incident, 'groups')
    .map((id) => byId.get(id))
    .filter((name): name is string => name !== undefined);
};

export { slugify as slugifyRootlyText };
