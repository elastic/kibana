/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_TAG_VOCABULARY,
  computeEffectiveTags,
  normalizeTag,
  tagKey,
  type TagVocabulary,
} from '@kbn/agentic-investigations-plugin/common';

/** More than this many affected services is a sprawl, not a useful filter. */
const MAX_SERVICE_TAGS = 5;
const MAX_EVIDENCE_LENGTH = 200;

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** A tag as the model returns it: a bare string is applied, an object says how sure it is. */
export type ModelTag =
  | string
  | { tag: string; status?: 'applied' | 'suggested'; evidence?: string };

export interface TagMetadata {
  agent_tags: string[];
  suggested_tags: string[];
  tag_evidence: string[];
  tags: string[];
}

const evidenceLine = (tag: string, evidence: string | undefined, fallback: string): string =>
  `${tag} <- ${(evidence?.trim() || fallback).replace(/\s+/g, ' ')}`.slice(0, MAX_EVIDENCE_LENGTH);

/**
 * The tag fields the final pass writes. `service:` tags come from the impact entities and the
 * alert's own service tag, so they do not depend on the model; the model adds what the agent's
 * answer supports. Applied tags count for filters; suggested ones wait for a person. Returns
 * nothing when the pass found no tags, so a follow-up that says nothing keeps what is stored.
 * What a person added, removed or already settled is respected.
 */
export const buildTagMetadata = ({
  modelTags,
  serviceNames,
  metadata,
  vocabulary = DEFAULT_TAG_VOCABULARY,
}: {
  modelTags?: readonly ModelTag[];
  serviceNames?: readonly string[];
  metadata?: Record<string, unknown>;
  vocabulary?: TagVocabulary;
}): TagMetadata | undefined => {
  const applied = new Map<string, string>();
  const suggested = new Map<string, string>();

  for (const name of (serviceNames ?? []).slice(0, MAX_SERVICE_TAGS)) {
    const result = normalizeTag(`service:${name}`, vocabulary);
    if ('tag' in result) {
      applied.set(result.tag, evidenceLine(result.tag, undefined, 'affected service'));
    }
  }
  for (const entry of modelTags ?? []) {
    const { tag: raw, status, evidence } = typeof entry === 'string' ? { tag: entry } : entry;
    const result = normalizeTag(raw, vocabulary);
    // People may add any tag; Nightshift only writes the convention keys (team, service, ...).
    if (!('tag' in result) || !vocabulary.keys.includes(tagKey(result.tag))) {
      continue;
    }
    const line = evidenceLine(result.tag, evidence, 'agent answer');
    if (status === 'suggested') {
      suggested.set(result.tag, line);
    } else {
      applied.set(result.tag, line);
      suggested.delete(result.tag);
    }
  }
  if (applied.size === 0 && suggested.size === 0) {
    return undefined;
  }

  const userTags = asList(metadata?.user_tags);
  const removedTags = asList(metadata?.removed_tags);
  const agentTags = [...applied.keys()].sort();
  const tags = computeEffectiveTags({ agentTags, userTags, removedTags });
  const suggestedTags = [...suggested.keys()]
    .filter((tag) => !tags.includes(tag) && !removedTags.includes(tag) && !applied.has(tag))
    .sort();
  const kept = new Set([...tags, ...suggestedTags]);
  const evidence = [...applied, ...suggested]
    .filter(([tag]) => kept.has(tag))
    .map(([, line]) => line);
  return { agent_tags: agentTags, suggested_tags: suggestedTags, tag_evidence: evidence, tags };
};

/**
 * Service names the alerts of an investigation carry on their own rule tags (`service.name:x`),
 * which is Kibana's own convention for APM and SLO rules.
 */
export const serviceNamesFromSubjects = (
  subjects: ReadonlyArray<{ snapshot?: { rule_tags?: readonly string[] | null } | null }>
): string[] => {
  const names = new Set<string>();
  for (const { snapshot } of subjects) {
    for (const tag of snapshot?.rule_tags ?? []) {
      const match = /^service\.name:(.+)$/.exec(tag);
      if (match) {
        names.add(match[1].trim());
      }
    }
  }
  return [...names];
};
