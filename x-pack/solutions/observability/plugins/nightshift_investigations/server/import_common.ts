/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { teamSlug, type Team } from '../common/ownership';
import type { WikiEntityType, WikiEvidence } from '../common/wiki';
import { toWikiPageId, type WikiPageStore } from './wiki/page_store';

export const describeError = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const aliasTarget = (alias: string) => alias.replace(/^[^:]+:\s*/, '');

/** Maps every slug a team answers to (its own and its aliases', e.g. "Rootly: Opex Team") to it. */
export const knownTeams = (teams: Team[]): Map<string, Team> => {
  const bySlug = new Map<string, Team>();
  for (const team of teams) {
    for (const key of [team.slug, ...team.aliases.map((alias) => teamSlug(aliasTarget(alias)))]) {
      if (key && !bySlug.has(key)) {
        bySlug.set(key, team);
      }
    }
  }
  return bySlug;
};

export interface ImportedPage {
  entityType: WikiEntityType;
  slug: string;
  title: string;
  description: string;
  content: string;
  /** What the page was read from; the connector id is added as each entry's source. */
  evidence: Array<{ label: string; url?: string }>;
}

export type WriteOutcome = 'created' | 'updated' | 'skipped';

/**
 * Writes an imported page. A page that is already there keeps its text and status, whoever wrote
 * or confirmed it, and only learns that this source knows it too and where to see it there.
 * Running it again changes nothing.
 */
export const writeImportedPage = async ({
  store,
  connectorId,
  page,
}: {
  store: WikiPageStore;
  connectorId: string;
  page: ImportedPage;
}): Promise<WriteOutcome> => {
  const evidence: WikiEvidence[] = page.evidence.map((entry) => ({
    source: connectorId,
    ...entry,
  }));
  const existing = await store.get(toWikiPageId(page.entityType, page.slug));
  if (existing) {
    const knownUrls = new Set(
      (existing.evidence ?? []).filter(({ source }) => source === connectorId).map(({ url }) => url)
    );
    const isNew = existing.sources?.includes(connectorId) !== true;
    const learnsSomething = evidence.some(({ url }) => !knownUrls.has(url));
    if (!isNew && !learnsSomething) {
      return 'skipped';
    }
    await store.upsert({
      entityType: page.entityType,
      slug: existing.slug,
      title: existing.title,
      description: existing.description,
      content: existing.content,
      status: existing.status,
      corroborations: existing.corroborations,
      sources: [connectorId],
      evidence,
    });
    return 'updated';
  }
  const created = await store.create({
    entityType: page.entityType,
    slug: page.slug,
    title: page.title,
    description: page.description,
    content: page.content,
    status: 'tentative',
    sources: [connectorId],
    evidence,
  });
  return created ? 'created' : 'skipped';
};

/** Adds a source and evidence to a page that exists; never creates one. */
export const addEvidenceToExistingPage = async ({
  store,
  connectorId,
  entityType,
  slug,
  evidence,
}: {
  store: WikiPageStore;
  connectorId: string;
  entityType: WikiEntityType;
  slug: string;
  evidence: Array<{ label: string; url?: string }>;
}): Promise<boolean> => {
  const existing = await store.get(toWikiPageId(entityType, slug));
  if (!existing) {
    return false;
  }
  const known = new Set(
    (existing.evidence ?? []).filter(({ source }) => source === connectorId).map(({ url }) => url)
  );
  if (existing.sources?.includes(connectorId) && evidence.every(({ url }) => known.has(url))) {
    return false;
  }
  await store.upsert({
    entityType,
    slug: existing.slug,
    title: existing.title,
    description: existing.description,
    content: existing.content,
    status: existing.status,
    corroborations: existing.corroborations,
    sources: [connectorId],
    evidence: evidence.map((entry) => ({ source: connectorId, ...entry })),
  });
  return true;
};
