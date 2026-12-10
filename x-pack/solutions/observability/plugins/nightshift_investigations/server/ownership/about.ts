/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WikiEntityType, WikiPage } from '../../common/wiki';
import type { About, OwnedService, ServiceRecord, Team } from '../../common/ownership';
import type { LearnedIn } from '../../common/learned_in';
import type { WikiPageStore } from '../wiki/page_store';
import { toWikiPageId } from '../wiki/page_store';

const list = (items: string[]): string => items.map((item) => `- ${item}`).join('\n');

const sourceLine = (source: string | undefined): string | undefined =>
  source && source !== 'person' ? `Found by ${source}.` : undefined;

/** The short text a team's page starts with, from what is already known about it. */
export const teamAbout = (team: Team): { description: string; content: string } => {
  const owned = team.services
    .filter(({ status }) => status !== 'dismissed')
    .map(({ name }) => name);
  const reach = [
    team.slack_channel && `Slack ${team.slack_channel}`,
    team.email && `email ${team.email}`,
    team.pagerduty && `PagerDuty ${team.pagerduty}`,
  ].filter(Boolean) as string[];
  const description =
    owned.length > 0
      ? `${team.name} owns ${owned.length} service${owned.length === 1 ? '' : 's'}: ${owned
          .slice(0, 5)
          .join(', ')}${owned.length > 5 ? ' and more' : ''}.`
      : `${team.name} is a team Nightshift found. No services are linked to it yet.`;
  const sections = [
    sourceLine(team.source),
    owned.length > 0 ? `## Services owned\n\n${list(owned)}` : undefined,
    reach.length > 0 ? `## How to reach them\n\n${list(reach)}` : undefined,
    team.aliases.length > 0 ? `## Also known as\n\n${list(team.aliases)}` : undefined,
  ].filter(Boolean);
  return { description, content: sections.join('\n\n') };
};

const ownedService = (service: OwnedService | ServiceRecord) => service;

/** The short text a service's page starts with. */
export const serviceAbout = (
  service: OwnedService | ServiceRecord
): { description: string; content: string } => {
  const record = ownedService(service);
  const owner = 'owner' in record && record.owner ? record.owner.name : undefined;
  const telemetry = record.telemetry_names ?? [];
  const places = (record.locations ?? [])
    .map(({ cluster, namespace, region }) =>
      [cluster, namespace, region].filter(Boolean).join(' / ')
    )
    .filter(Boolean);
  const description = owner
    ? `${record.name} is a service owned by ${owner}.`
    : `${record.name} is a service Nightshift found. Nobody owns it yet.`;
  const sections = [
    sourceLine(record.source),
    owner ? `## Owner\n\n${owner}` : undefined,
    telemetry.length > 0 ? `## Telemetry\n\nSends data as ${telemetry.join(', ')}.` : undefined,
    places.length > 0 ? `## Where it runs\n\n${list(places)}` : undefined,
    (record.aliases?.length ?? 0) > 0
      ? `## Also known as\n\n${list(record.aliases ?? [])}`
      : undefined,
  ].filter(Boolean);
  return { description, content: sections.join('\n\n') };
};

const toAbout = (page: WikiPage): About => ({
  description: page.description,
  content: page.content,
  updated_at: page.updated_at,
  learned_in: page.learned_in,
  status: page.status,
});

/**
 * The About of a team or service: the wiki page its finder wrote. A record found before pages were
 * written for them gets one now from what is known, credited to the same finder, so About is
 * never missing. An existing page is never overwritten, and a store that cannot write (no
 * privilege, wiki off) still returns the text so the flyout has it.
 */
export const aboutFor = async ({
  store,
  entityType,
  slug,
  title,
  learnedIn,
  source,
  seed,
}: {
  store: WikiPageStore | undefined;
  entityType: Extract<WikiEntityType, 'team' | 'service'>;
  slug: string;
  title: string;
  learnedIn?: LearnedIn;
  source?: string;
  seed: { description: string; content: string };
}): Promise<About> => {
  const fallback: About = { ...seed, learned_in: learnedIn, status: 'tentative' };
  if (!store) {
    return fallback;
  }
  try {
    const existing = await store.get(toWikiPageId(entityType, slug));
    if (existing) {
      return toAbout(existing);
    }
    const created = await store.create({
      entityType,
      slug,
      title,
      description: seed.description,
      content: seed.content,
      status: 'tentative',
      corroborations: 0,
      ...(source ? { sources: [source] } : {}),
      ...(learnedIn ? { learnedIn } : {}),
    });
    return created ? toAbout(created) : fallback;
  } catch {
    return fallback;
  }
};
