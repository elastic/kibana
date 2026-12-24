/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MAX_ENTRIES = 5000;

export interface StringCache {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  /** Writes the cache to local storage. Call it after a batch, not after every entry. */
  persist(): void;
}

const read = (storageKey: string): Map<string, string> => {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed === null || typeof parsed !== 'object') return new Map();
    return new Map(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    );
  } catch {
    return new Map();
  }
};

/**
 * A string-to-string cache kept in local storage. It starts over once it holds
 * `MAX_ENTRIES`, which is cheaper than tracking age for a cache that is cheap to refill.
 */
export const createStringCache = (storageKey: string): StringCache => {
  const entries = read(storageKey);
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      if (entries.size >= MAX_ENTRIES && !entries.has(key)) entries.clear();
      entries.set(key, value);
    },
    persist: () => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)));
      } catch {
        // Storage full or blocked: the in-memory entries still serve this session.
      }
    },
  };
};

export const TAG_CACHE_KEY = 'workflowsUi.graph.semanticTags.v1';
export const SUMMARY_CACHE_KEY = 'workflowsUi.graph.semanticSummaries.v1';
