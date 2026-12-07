/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';

/**
 * Investigation tags are literal `key:value` strings (e.g. `team:search`). One normaliser is used
 * by the server, the UI and the findings recorder so a tag means the same thing everywhere.
 */

export const DEFAULT_TAG_KEYS = ['team', 'service', 'env', 'component'] as const;

/** Other keys customers already use, mapped onto ours when a tag is read or written. */
export const DEFAULT_TAG_ALIASES: Record<string, string> = {
  owner: 'team',
  squad: 'team',
  app: 'service',
  svc: 'service',
  environment: 'env',
  stage: 'env',
  // Kibana's own rule tags and OTel resource attributes.
  'service.name': 'service',
  'service.environment': 'env',
  'deployment.environment': 'env',
};

export const MAX_TAGS_PER_INVESTIGATION = 20;
export const MAX_TAG_VALUE_LENGTH = 64;
export const MAX_TAG_INPUT_LENGTH = 128;

export interface TagVocabulary {
  keys: string[];
  aliases: Record<string, string>;
  /** Known values per key, for suggestions only. Never restricts what can be typed. */
  values?: Record<string, string[]>;
}

export const DEFAULT_TAG_VOCABULARY: TagVocabulary = {
  keys: [...DEFAULT_TAG_KEYS],
  aliases: DEFAULT_TAG_ALIASES,
};

/** Raw tag as typed or returned by a model; normalised later. */
export const tagInputSchema = z.string().min(1).max(MAX_TAG_INPUT_LENGTH);

/** Longest tag kept, so a pasted paragraph does not become a tag. */
export const MAX_TAG_LENGTH = 100;

const normalizeValue = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._/-]/g, '')
    .replace(/([._/-])\1+/g, '$1')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[^a-z0-9]+$/, '');

export type NormalizeTagResult = { tag: string } | { error: string };

/**
 * Any tag is allowed. Tags that follow the naming convention (`team:`, `service:`, `env:`,
 * `component:`, or an alias such as `owner:`) are tidied so the same team is always spelled the
 * same way: `Owner: Search Platform` becomes `team:search-platform`. Every other tag is kept as
 * typed, with surrounding spaces trimmed.
 */
export const normalizeTag = (
  raw: string,
  vocabulary: TagVocabulary = DEFAULT_TAG_VOCABULARY
): NormalizeTagResult => {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) {
    return { error: 'A tag cannot be empty.' };
  }
  if (trimmed.length > MAX_TAG_LENGTH) {
    return { error: `Tags can be at most ${MAX_TAG_LENGTH} characters.` };
  }
  const separator = trimmed.indexOf(':');
  if (separator > 0) {
    const rawKey = trimmed.slice(0, separator).trim().toLowerCase().replace(/\s+/g, '-');
    const key = vocabulary.aliases[rawKey] ?? rawKey;
    if (vocabulary.keys.includes(key)) {
      const value = normalizeValue(trimmed.slice(separator + 1));
      if (value.length === 0) {
        return { error: `Add a value after "${key}:", for example ${key}:search.` };
      }
      if (value.length > MAX_TAG_VALUE_LENGTH) {
        return { error: `The ${key} name can be at most ${MAX_TAG_VALUE_LENGTH} characters.` };
      }
      return { tag: `${key}:${value}` };
    }
  }
  return { tag: trimmed };
};

export interface NormalizeTagsResult {
  tags: string[];
  errors: Array<{ input: string; error: string }>;
}

/** Normalises, dedupes and sorts. Invalid inputs are reported, not thrown. */
export const normalizeTags = (
  raws: readonly string[] | undefined,
  vocabulary: TagVocabulary = DEFAULT_TAG_VOCABULARY
): NormalizeTagsResult => {
  const tags = new Set<string>();
  const errors: NormalizeTagsResult['errors'] = [];
  for (const input of raws ?? []) {
    const result = normalizeTag(input, vocabulary);
    if ('tag' in result) {
      tags.add(result.tag);
    } else {
      errors.push({ input, error: result.error });
    }
  }
  return { tags: [...tags].sort().slice(0, MAX_TAGS_PER_INVESTIGATION), errors };
};

/** The part before the first colon; empty for a tag without one. */
export const tagKey = (tag: string): string => {
  const separator = tag.indexOf(':');
  return separator > 0 ? tag.slice(0, separator) : '';
};

export const tagValue = (tag: string): string => {
  const separator = tag.indexOf(':');
  return separator > 0 ? tag.slice(separator + 1) : tag;
};

/**
 * The tags people see and filter by: what Nightshift inferred minus what a person removed, plus
 * what a person added. A removed tag stays removed even if the agent infers it again.
 */
export const computeEffectiveTags = ({
  agentTags = [],
  userTags = [],
  removedTags = [],
}: {
  agentTags?: readonly string[];
  userTags?: readonly string[];
  removedTags?: readonly string[];
}): string[] => {
  const removed = new Set(removedTags);
  return [...new Set([...agentTags.filter((tag) => !removed.has(tag)), ...userTags])]
    .sort()
    .slice(0, MAX_TAGS_PER_INVESTIGATION);
};

/** Tags grouped by key, the shape filter matching needs (same key: any; different keys: all). */
export const groupTagsByKey = (tags: readonly string[]): Record<string, string[]> => {
  const groups: Record<string, string[]> = {};
  for (const tag of tags) {
    const key = tagKey(tag);
    (groups[key] ??= []).push(tag);
  }
  return groups;
};

/** True when `tags` satisfies the filter: any value per key, all keys. */
export const matchesTagFilter = (
  tags: readonly string[],
  filterTags: readonly string[] | undefined
): boolean => {
  if (!filterTags || filterTags.length === 0) {
    return true;
  }
  const have = new Set(tags);
  return Object.values(groupTagsByKey(filterTags)).every((values) =>
    values.some((value) => have.has(value))
  );
};
