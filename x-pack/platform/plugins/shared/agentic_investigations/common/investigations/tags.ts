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

const KEY_PATTERN = /^[a-z][a-z0-9_-]*$/;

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

export const normalizeTag = (
  raw: string,
  vocabulary: TagVocabulary = DEFAULT_TAG_VOCABULARY
): NormalizeTagResult => {
  const separator = raw.indexOf(':');
  if (separator < 1) {
    return { error: `"${raw}" must look like key:value, for example team:search` };
  }
  const rawKey = raw.slice(0, separator).trim().toLowerCase().replace(/\s+/g, '-');
  const key = vocabulary.aliases[rawKey] ?? rawKey;
  if (!KEY_PATTERN.test(key) || !vocabulary.keys.includes(key)) {
    return {
      error: `unknown key "${rawKey}" in "${raw}"; allowed keys: ${vocabulary.keys.join(', ')}`,
    };
  }
  const value = normalizeValue(raw.slice(separator + 1));
  if (value.length === 0) {
    return { error: `"${raw}" has no value after the colon` };
  }
  if (value.length > MAX_TAG_VALUE_LENGTH) {
    return { error: `the value in "${raw}" is longer than ${MAX_TAG_VALUE_LENGTH} characters` };
  }
  return { tag: `${key}:${value}` };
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

export const tagKey = (tag: string): string => tag.slice(0, tag.indexOf(':'));

export const tagValue = (tag: string): string => tag.slice(tag.indexOf(':') + 1);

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
