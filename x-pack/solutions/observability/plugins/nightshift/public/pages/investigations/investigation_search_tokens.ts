/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** The columns the search can filter, by the key typed before the colon. */
export type ColumnFilterKey = 'responsible' | 'impactedTeam' | 'causal' | 'impactedService';

export interface ColumnFilters {
  responsible?: string[];
  impactedTeam?: string[];
  causal?: string[];
  impactedService?: string[];
}

export interface SearchKey {
  /** What is typed before the colon. */
  typed: string;
  key: ColumnFilterKey;
  kind: 'team' | 'service';
  label: string;
}

export const SEARCH_KEYS: readonly SearchKey[] = [
  {
    typed: 'responsible',
    key: 'responsible',
    kind: 'team',
    label: i18n.translate('xpack.nightshift.investigationSearch.responsible', {
      defaultMessage: 'Responsible team',
    }),
  },
  {
    typed: 'impacted-team',
    key: 'impactedTeam',
    kind: 'team',
    label: i18n.translate('xpack.nightshift.investigationSearch.impactedTeam', {
      defaultMessage: 'Impacted team',
    }),
  },
  {
    typed: 'causal',
    key: 'causal',
    kind: 'service',
    label: i18n.translate('xpack.nightshift.investigationSearch.causal', {
      defaultMessage: 'Causal service',
    }),
  },
  {
    typed: 'impacted-service',
    key: 'impactedService',
    kind: 'service',
    label: i18n.translate('xpack.nightshift.investigationSearch.impactedService', {
      defaultMessage: 'Impacted service',
    }),
  },
];

const keyByTyped = new Map(SEARCH_KEYS.map((entry) => [entry.typed, entry]));

const TOKEN = /(?:^|\s)([a-z-]+):("[^"]*"|\S+)/gi;

/**
 * Pulls `responsible:commerce`-style tokens out of what was typed. What is left is the text to
 * search for; unknown keys stay in the text.
 */
export const parseSearchTokens = (input: string): { text: string; filters: ColumnFilters } => {
  const filters: ColumnFilters = {};
  const text = input
    .replace(TOKEN, (whole, typed: string, raw: string) => {
      const entry = keyByTyped.get(typed.toLowerCase());
      const value = raw.replace(/^"|"$/g, '').trim();
      if (!entry || !value) {
        return whole;
      }
      filters[entry.key] = [...new Set([...(filters[entry.key] ?? []), value])];
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return { text, filters };
};

export interface SearchSuggestion {
  /** `key` fills in the key and waits for a value; `value` applies a filter. */
  type: 'key' | 'value';
  key: SearchKey;
  value?: string;
  label: string;
  /** The text shown beside it, such as the slug of a team. */
  hint?: string;
}

export interface SearchValue {
  value: string;
  label: string;
}

const MAX_SUGGESTIONS = 8;

const matches = (candidate: string, fragment: string): number => {
  const text = candidate.toLowerCase();
  if (text.startsWith(fragment)) {
    return 0;
  }
  return text.includes(fragment) ? 1 : -1;
};

const valuesFor = (
  fragment: string,
  values: readonly SearchValue[],
  taken: readonly string[]
): SearchValue[] =>
  values
    .filter(({ value }) => !taken.includes(value))
    .map((entry) => ({
      entry,
      rank: Math.min(
        ...[matches(entry.label, fragment), matches(entry.value, fragment)].filter((r) => r >= 0),
        9
      ),
    }))
    .filter(({ rank }) => rank < 9 || fragment === '')
    .sort((a, b) => a.rank - b.rank || a.entry.label.localeCompare(b.entry.label))
    .map(({ entry }) => entry);

/**
 * What to offer for the word being typed (the last one). Before a colon: keys that match, then
 * teams and services that match, each under the columns it can filter. After a colon: the values
 * of that key that match.
 */
export const buildSearchSuggestions = ({
  input,
  teams,
  services,
  active = {},
}: {
  input: string;
  teams: readonly SearchValue[];
  services: readonly SearchValue[];
  active?: ColumnFilters;
}): SearchSuggestion[] => {
  const word = input.match(/(\S*)$/)?.[1] ?? '';
  if (!word) {
    return [];
  }
  const colon = word.indexOf(':');
  if (colon >= 0) {
    const entry = keyByTyped.get(word.slice(0, colon).toLowerCase());
    if (!entry) {
      return [];
    }
    const fragment = word
      .slice(colon + 1)
      .replace(/^"/, '')
      .toLowerCase();
    return valuesFor(fragment, entry.kind === 'team' ? teams : services, active[entry.key] ?? [])
      .slice(0, MAX_SUGGESTIONS)
      .map(({ value, label }) => ({
        type: 'value',
        key: entry,
        value,
        label,
        ...(label !== value ? { hint: value } : {}),
      }));
  }

  const fragment = word.toLowerCase();
  const keys: SearchSuggestion[] = SEARCH_KEYS.filter(
    ({ typed, label }) =>
      typed.startsWith(fragment) ||
      label
        .toLowerCase()
        .split(' ')
        .some((w) => w.startsWith(fragment))
  ).map((entry) => ({ type: 'key', key: entry, label: `${entry.typed}:`, hint: entry.label }));

  const named: SearchSuggestion[] = [];
  for (const entry of SEARCH_KEYS) {
    const pool = entry.kind === 'team' ? teams : services;
    for (const { value, label } of valuesFor(fragment, pool, active[entry.key] ?? []).slice(0, 2)) {
      if (matches(label, fragment) >= 0 || matches(value, fragment) >= 0) {
        named.push({ type: 'value', key: entry, value, label, hint: entry.label });
      }
    }
  }
  return [...keys, ...named].slice(0, MAX_SUGGESTIONS);
};
