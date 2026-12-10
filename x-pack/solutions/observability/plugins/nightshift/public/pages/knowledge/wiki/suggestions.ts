/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { CONFIDENCE_LEVELS, getConfidenceLabel } from './confidence';
import type { KnowledgeGraph, KnowledgeNodeKind } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { FILTER_KEYS, type FilterKey, type FilterValues } from './facets';
import { KIND_LABELS } from './learned_in';
import { ENTRY_STATES, entryStateLabel } from './entry_state';

/** Per key in the dropdown, so one busy key does not crowd out the rest. */
export const MAX_PER_KEY = 8;

export interface SuggestionValue {
  key: FilterKey;
  value: string;
  /** What people read: "Runbook", "Resilience", a connector's name. */
  label: string;
  kind?: KnowledgeNodeKind;
  /** When it happened, for keys that list the newest first (investigations). */
  recency?: string;
}

export interface Suggestion extends SuggestionValue {
  count: number;
}

export const getKeyLabel = (key: FilterKey): string => {
  switch (key) {
    case 'type':
      return i18n.translate('xpack.nightshift.knowledge.search.key.type', {
        defaultMessage: 'type',
      });
    case 'team':
      return i18n.translate('xpack.nightshift.knowledge.search.key.team', {
        defaultMessage: 'team',
      });
    case 'service':
      return i18n.translate('xpack.nightshift.knowledge.search.key.service', {
        defaultMessage: 'service',
      });
    case 'owner':
      return i18n.translate('xpack.nightshift.knowledge.search.key.owner', {
        defaultMessage: 'owner',
      });
    case 'source':
      return i18n.translate('xpack.nightshift.knowledge.search.key.source', {
        defaultMessage: 'source',
      });
    case 'connector':
      return i18n.translate('xpack.nightshift.knowledge.search.key.connector', {
        defaultMessage: 'connector',
      });
    case 'learned_in':
      return i18n.translate('xpack.nightshift.knowledge.search.key.learnedIn', {
        defaultMessage: 'Learned in',
      });
    case 'learn_method':
      return i18n.translate('xpack.nightshift.knowledge.search.key.learnMethod', {
        defaultMessage: 'learn method',
      });
    case 'learned_in_kind':
      return i18n.translate('xpack.nightshift.knowledge.search.key.learnedInKind', {
        defaultMessage: 'Learned in (kind)',
      });
    case 'confidence':
      return i18n.translate('xpack.nightshift.knowledge.search.key.confidence', {
        defaultMessage: 'confidence',
      });
    case 'status':
      return i18n.translate('xpack.nightshift.knowledge.search.key.status', {
        defaultMessage: 'status',
      });
    case 'tag':
      return i18n.translate('xpack.nightshift.knowledge.search.key.tag', { defaultMessage: 'tag' });
    case 'title':
      return i18n.translate('xpack.nightshift.knowledge.search.key.title', {
        defaultMessage: 'title contains',
      });
    case 'text':
      return i18n.translate('xpack.nightshift.knowledge.search.key.text', {
        defaultMessage: 'text',
      });
    case 'related':
      return i18n.translate('xpack.nightshift.knowledge.search.key.related', {
        defaultMessage: 'related',
      });
    case 'record':
      return i18n.translate('xpack.nightshift.knowledge.search.key.record', {
        defaultMessage: 'record',
      });
    case 'state':
      return i18n.translate('xpack.nightshift.knowledge.search.key.state', {
        defaultMessage: 'State',
      });
  }
};

/** Every key and value the data has, so suggestions only offer what exists. */
export const buildVocabulary = (
  graph: KnowledgeGraph,
  teams: Team[],
  resolveSource: (id: string) => string,
  resolveInvestigation: (id: string) => string = (id) => id,
  investigationRecency: (id: string) => string | undefined = () => undefined
): Map<FilterKey, SuggestionValue[]> => {
  const vocabulary = new Map<FilterKey, SuggestionValue[]>();
  const add = (entry: SuggestionValue) => {
    const list = vocabulary.get(entry.key) ?? [];
    if (!list.some((existing) => existing.value === entry.value)) {
      list.push(entry);
    }
    vocabulary.set(entry.key, list);
  };
  for (const node of graph.nodes) {
    add({ key: 'type', value: node.kind, label: getKindSingularLabel(node.kind), kind: node.kind });
    if (node.kind === 'service') {
      add({
        key: 'service',
        value: node.service ?? node.label,
        label: node.label,
        kind: 'service',
      });
    }
    for (const source of node.sources ?? []) {
      add({ key: 'source', value: source, label: resolveSource(source) });
    }
    for (const connector of node.connectors ?? []) {
      add({ key: 'connector', value: connector, label: resolveSource(connector) });
    }
    for (const id of node.foundIn ?? []) {
      add({
        key: 'learned_in',
        value: id,
        label: resolveInvestigation(id),
        recency: investigationRecency(id),
      });
    }
    for (const run of [
      ...(node.learnedInChanges ?? []),
      ...(node.learnedIn ? [node.learnedIn] : []),
    ]) {
      add({ key: 'learned_in', value: run.id, label: run.label, recency: run.at });
      add({ key: 'learned_in_kind', value: run.kind, label: KIND_LABELS[run.kind].one });
    }
    for (const tag of node.tags ?? []) {
      add({ key: 'tag', value: tag, label: tag });
    }
    // `related:` suggests entries by title; the teams and services come from their own keys.
    add({ key: 'related', value: node.id, label: node.label, kind: node.kind });
  }
  add({
    key: 'record',
    value: 'none',
    label: i18n.translate('xpack.nightshift.knowledge.search.recordNone', {
      defaultMessage: 'Not in Teams or Services yet',
    }),
  });
  for (const state of ENTRY_STATES) {
    add({ key: 'state', value: state, label: entryStateLabel(state) });
  }
  for (const team of teams) {
    add({ key: 'team', value: team.slug, label: team.name, kind: 'team' });
    if (team.services.length > 0) {
      add({ key: 'owner', value: team.slug, label: team.name, kind: 'team' });
    }
  }
  for (const level of CONFIDENCE_LEVELS) {
    add({ key: 'confidence', value: level, label: getConfidenceLabel(level) });
  }
  for (const status of ['confirmed', 'tentative']) {
    add({ key: 'status', value: status, label: status });
  }
  return vocabulary;
};

/** Spellings people type for a key: `learned-in:`, `learned_in:` and the older `investigation:`. */
const KEY_ALIASES: Record<string, FilterKey> = {
  'learned-in': 'learned_in',
  learned: 'learned_in',
  investigation: 'learned_in',
  'learned-in-kind': 'learned_in_kind',
};

/** "type:", "team: resil", "learned-in: github" — a known key typed before a colon narrows to it. */
export const parseKeyPrefix = (input: string): { key?: FilterKey; text: string } => {
  const match = /^\s*([a-z_-]+)\s*:\s*(.*)$/i.exec(input);
  const typed = match?.[1].toLowerCase();
  const key = (typed ? (KEY_ALIASES[typed] ?? typed) : undefined) as FilterKey | undefined;
  return key && (FILTER_KEYS as readonly string[]).includes(key)
    ? { key, text: match![2].trim() }
    : { text: input.trim() };
};

/**
 * Suggestions for what is typed: values whose name contains the text, every value of a key whose
 * name starts with it, "title contains" and a plain text search. Each comes with the number of
 * results it would give; those that would give nothing go last.
 */
export const buildSuggestions = ({
  input,
  vocabulary,
  active,
  countWith,
}: {
  input: string;
  vocabulary: Map<FilterKey, SuggestionValue[]>;
  active: FilterValues;
  countWith: (key: FilterKey, value: string) => number;
}): Suggestion[] => {
  const { key: onlyKey, text } = parseKeyPrefix(input);
  const needle = text.toLowerCase();
  if (!onlyKey && needle.length === 0) {
    return [];
  }
  const suggestions: Suggestion[] = [];
  for (const key of FILTER_KEYS) {
    if (onlyKey && key !== onlyKey) {
      continue;
    }
    if ((key === 'related' || key === 'record') && !onlyKey) {
      continue;
    }
    if (key === 'title' || key === 'text') {
      if (text.length > 0) {
        suggestions.push({ key, value: text, label: text, count: countWith(key, text) });
      }
      continue;
    }
    const keyMatches = !onlyKey && needle.length > 0 && key.startsWith(needle);
    const values = (vocabulary.get(key) ?? [])
      .filter((entry) => !(active[key] ?? []).includes(entry.value))
      .filter((entry) =>
        onlyKey !== undefined
          ? needle.length === 0 ||
            entry.label.toLowerCase().includes(needle) ||
            entry.value.toLowerCase().includes(needle)
          : keyMatches ||
            entry.label.toLowerCase().includes(needle) ||
            entry.value.toLowerCase().includes(needle)
      )
      .map((entry) => ({ ...entry, count: countWith(key, entry.value) }))
      .sort((a, b) => {
        const startsA = Number(a.label.toLowerCase().startsWith(needle));
        const startsB = Number(b.label.toLowerCase().startsWith(needle));
        return (
          Number(b.count > 0) - Number(a.count > 0) ||
          (key === 'learned_in' ? (b.recency ?? '').localeCompare(a.recency ?? '') : 0) ||
          startsB - startsA ||
          b.count - a.count ||
          a.label.localeCompare(b.label)
        );
      })
      .slice(0, MAX_PER_KEY);
    suggestions.push(...values);
  }
  // Keys with results first; within the dropdown each key stays a group.
  const best = new Map<FilterKey, number>();
  for (const suggestion of suggestions) {
    best.set(suggestion.key, Math.max(best.get(suggestion.key) ?? 0, suggestion.count));
  }
  const order = (key: FilterKey) =>
    key === 'text' ? Number.MAX_SAFE_INTEGER : key === 'title' ? Number.MAX_SAFE_INTEGER - 1 : 0;
  const keys = [...new Set(suggestions.map((suggestion) => suggestion.key))].sort(
    (a, b) =>
      order(a) - order(b) ||
      Number((best.get(b) ?? 0) > 0) - Number((best.get(a) ?? 0) > 0) ||
      FILTER_KEYS.indexOf(a) - FILTER_KEYS.indexOf(b)
  );
  return keys.flatMap((key) => suggestions.filter((suggestion) => suggestion.key === key));
};
