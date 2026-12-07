/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_TAG_VOCABULARY,
  computeEffectiveTags,
  normalizeTags,
  type TagVocabulary,
} from '@kbn/agentic-investigations-plugin/common';

/** More than this many affected services is a sprawl, not a useful filter. */
const MAX_SERVICE_TAGS = 5;

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/**
 * The tag fields the final pass writes. `service:` tags come from the impact entities, which the
 * agent already named, so they do not depend on the model; the model adds the tags its answer
 * supports (team, env, component). Returns nothing when the pass found no tags, so a follow-up
 * that says nothing about tags keeps what is stored. What a person added or removed is kept.
 */
export const buildTagMetadata = ({
  modelTags,
  serviceNames,
  metadata,
  vocabulary = DEFAULT_TAG_VOCABULARY,
}: {
  modelTags?: readonly string[];
  serviceNames?: readonly string[];
  metadata?: Record<string, unknown>;
  vocabulary?: TagVocabulary;
}): { agent_tags: string[]; tags: string[] } | undefined => {
  const serviceTags = normalizeTags(
    (serviceNames ?? []).slice(0, MAX_SERVICE_TAGS).map((name) => `service:${name}`),
    vocabulary
  ).tags;
  const agentTags = normalizeTags([...serviceTags, ...(modelTags ?? [])], vocabulary).tags;
  if (agentTags.length === 0) {
    return undefined;
  }
  const userTags = asList(metadata?.user_tags);
  const removedTags = asList(metadata?.removed_tags);
  return {
    agent_tags: agentTags,
    tags: computeEffectiveTags({ agentTags, userTags, removedTags }),
  };
};
