/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { teamSlug } from '../../common/ownership';
import { lintWikiContent } from '../wiki/lint_content';
import { sanitizeSummary, slugifyRootlyText } from '../rootly/map_rootly';
import type { ImportedPage } from '../import_common';
import type { PagerDutyResource } from './pagerduty_client';

const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 200;

const TEAM_CONTENT =
  '## Overview\nA team that owns services. Who it owns and how it is reached are kept in the ownership records.\n';

/** PagerDuty keeps retired services and teams around, named like "[DEPRECATED] ..." or "(deprecated) ...". */
export const isDeprecated = (name: string): boolean => /^[\s[(]*deprecated\b/i.test(name);

/**
 * A PagerDuty "service" that only exists to route an escalation (for example "Elasticsearch
 * Leadership Escalation") is a way to reach people, not software, so it is not a service here.
 */
export const isEscalationRoute = (name: string, type?: string): boolean =>
  /escalation/i.test(type ?? '') || /\bescalations?\b/i.test(name);

/** A web link from PagerDuty's own data, never one built from an id. */
const asWebUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

export type ServiceSkip = 'deprecated' | 'disabled' | 'escalation' | 'no_team' | 'lint';

export interface ServicePlan {
  service: PagerDutyResource;
  /** Teams PagerDuty lists for the service. */
  teamNames: string[];
}

/** Services worth a page: active, owned, not retired and not an escalation route. */
export const selectServices = (
  services: PagerDutyResource[]
): { selected: ServicePlan[]; skipped: Record<Exclude<ServiceSkip, 'lint'>, number> } => {
  const skipped = { deprecated: 0, disabled: 0, escalation: 0, no_team: 0 };
  const selected: ServicePlan[] = [];
  for (const service of services) {
    if (isDeprecated(service.name)) {
      skipped.deprecated += 1;
    } else if (service.status === 'disabled') {
      skipped.disabled += 1;
    } else if (isEscalationRoute(service.name, service.type)) {
      skipped.escalation += 1;
    } else {
      const teamNames = (service.teams ?? [])
        .map((team) => team.summary?.trim())
        .filter((name): name is string => Boolean(name) && !isDeprecated(name as string));
      if (teamNames.length === 0) {
        skipped.no_team += 1;
      } else {
        selected.push({ service, teamNames });
      }
    }
  }
  // The services that paged most recently first: they are the ones people will ask about.
  selected.sort(
    (a, b) =>
      Date.parse(b.service.last_incident_timestamp ?? '') -
        Date.parse(a.service.last_incident_timestamp ?? '') || 0
  );
  return { selected, skipped };
};

const lintBlocks = (page: ImportedPage) =>
  lintWikiContent([page.slug, page.title, page.description, page.content].join('\n')).some(
    ({ blocking }) => blocking
  );

/** A service page from the service's name, its (sanitised) description and its teams. */
export const planServicePage = ({ service, teamNames }: ServicePlan): ImportedPage | undefined => {
  const slug = slugifyRootlyText(service.name, 80);
  if (!slug) {
    return undefined;
  }
  const url = asWebUrl(service.html_url);
  for (const withSummary of [true, false]) {
    const summary = withSummary ? sanitizeSummary(service.description) : undefined;
    const page: ImportedPage = {
      entityType: 'service',
      slug,
      title: service.name.slice(0, MAX_TITLE_LENGTH),
      description: (summary ?? `PagerDuty service owned by ${teamNames[0]}`).slice(
        0,
        MAX_DESCRIPTION_LENGTH
      ),
      content: [
        `## Overview\n${summary ?? `Listed in PagerDuty as ${service.name}.`}`,
        `## Ownership\nPagerDuty lists ${teamNames.join(', ')} as the owner.`,
      ].join('\n\n'),
      evidence: [
        {
          label: `PagerDuty service: ${service.name}`.slice(0, 200),
          ...(url ? { url } : {}),
        },
      ],
    };
    if (!lintBlocks(page)) {
      return page;
    }
  }
  return undefined;
};

export interface PagerDutyTeamPlan {
  name: string;
  aliases: string[];
  services: string[];
  url?: string;
  /** Each service's own PagerDuty page and what was read, so its owner links to the service. */
  service_links?: Record<string, { url: string; evidence: string }>;
}

/**
 * Teams that own services, with the services they own. A team Nightshift already knows only gains
 * an alias; the number of new ones is capped, busiest first.
 */
export const planTeams = ({
  teams,
  selected,
  knownTeamSlugs,
  maxNewTeams = 40,
}: {
  teams: PagerDutyResource[];
  selected: ServicePlan[];
  knownTeamSlugs: ReadonlySet<string>;
  maxNewTeams?: number;
}): { plans: PagerDutyTeamPlan[]; skipped: number } => {
  const urlByName = new Map(
    teams.map((team) => [teamSlug(team.name), asWebUrl(team.html_url)] as const)
  );
  const servicesByTeam = new Map<
    string,
    { name: string; services: string[]; links: NonNullable<PagerDutyTeamPlan['service_links']> }
  >();
  for (const { service, teamNames } of selected) {
    const serviceUrl = asWebUrl(service.html_url);
    for (const name of teamNames) {
      const entry = servicesByTeam.get(teamSlug(name)) ?? { name, services: [], links: {} };
      entry.services.push(service.name);
      if (serviceUrl) {
        entry.links[service.name] = {
          url: serviceUrl,
          evidence: `PagerDuty service: ${service.name}, team ${name} ${serviceUrl}`.slice(0, 500),
        };
      }
      servicesByTeam.set(teamSlug(name), entry);
    }
  }
  const ranked = [...servicesByTeam.entries()].sort(
    ([, a], [, b]) => b.services.length - a.services.length
  );
  const plans: PagerDutyTeamPlan[] = [];
  let skipped = 0;
  let newTeams = 0;
  for (const [slug, { name, services, links }] of ranked) {
    const known = knownTeamSlugs.has(slug);
    if (!known) {
      if (newTeams >= maxNewTeams) {
        skipped += 1;
        continue;
      }
      newTeams += 1;
    }
    plans.push({
      name,
      aliases: [`PagerDuty: ${name}`],
      services: [...new Set(services)],
      service_links: links,
      ...(urlByName.get(slug) ? { url: urlByName.get(slug) } : {}),
    });
  }
  return { plans, skipped };
};

export const planTeamPage = ({ name, url }: PagerDutyTeamPlan): ImportedPage | undefined => {
  const slug = teamSlug(name);
  if (!slug) {
    return undefined;
  }
  return {
    entityType: 'team',
    slug,
    title: name.slice(0, MAX_TITLE_LENGTH),
    description: `Team ${name}.`.slice(0, MAX_DESCRIPTION_LENGTH),
    content: TEAM_CONTENT,
    evidence: [{ label: `PagerDuty team: ${name}`.slice(0, 200), ...(url ? { url } : {}) }],
  };
};
