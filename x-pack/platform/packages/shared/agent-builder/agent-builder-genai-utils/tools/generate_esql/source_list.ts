/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { distance } from 'fastest-levenshtein';
import { isVisibleSearchSource } from '@kbn/agent-builder-common';
import type { ESQLCallbacks } from '@kbn/esql-types';
import { matchWildcardPattern } from '@kbn/std';

/** Above this many names, the prompt shows data streams by family instead of one by one. */
export const MAX_LISTED_SOURCES = 500;
/** How many names of the current source's family are listed one by one in any case. */
const MAX_LISTED_SIBLINGS = 100;
/** `{type}-{dataset}-{namespace}` data streams, grouped by type and the dataset's first word. */
const DATA_STREAM_FAMILY = /^((?:logs|metrics|traces|synthetics|profiling)-[^.-]+)/;
const NAME_END = /[^-._]*$/;
const NAME_WORD = /[a-z0-9]+/g;
/** Words this short say little about which data a request is about. */
const MIN_WORD_LENGTH = 3;
/** Shorter words must match exactly; longer ones may differ in ending ("metric", "metrics"). */
const MIN_PREFIX_LENGTH = 4;

/**
 * The names a query may switch to: visible sources (system dot-sources only when allow-listed)
 * on the local cluster, once each. The prompt lists the same names, so the model is never
 * accepted for a source it could not be shown.
 */
export const getSwitchableSources = (names: string[]): string[] => [
  ...new Set(names.filter((name) => !name.includes(':') && isVisibleSearchSource(name))),
];

/**
 * Lists the names of every source the user can query and the model may switch to: indices,
 * aliases, data streams, and views and datasets when included, filtered by
 * {@link getSwitchableSources}. Returns undefined when the sources cannot be listed.
 */
export const listSourceNames = async ({
  callbacks,
  includeViews,
  includeDatasets,
}: {
  callbacks?: Pick<ESQLCallbacks, 'getSources' | 'getViews' | 'getDatasets'>;
  includeViews: boolean;
  includeDatasets: boolean;
}): Promise<string[] | undefined> => {
  if (!callbacks?.getSources) {
    return undefined;
  }
  try {
    const [sources, views, datasets] = await Promise.all([
      callbacks.getSources(),
      includeViews && callbacks.getViews ? callbacks.getViews() : undefined,
      includeDatasets && callbacks.getDatasets ? callbacks.getDatasets() : undefined,
    ]);
    return getSwitchableSources([
      ...sources.map(({ name }) => name),
      ...(views?.views ?? []).map(({ name }) => name),
      ...(datasets?.datasets ?? []).map(({ name }) => name),
    ]);
  } catch {
    return undefined;
  }
};

/**
 * The prefixes that make up the family of the current sources: `logs-jan` → `logs-`, so that
 * `logs-feb` counts as a sibling; `logs-*` → `logs-`.
 */
const getFamilyPrefixes = (currentTarget: string): string[] =>
  currentTarget
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith('-'))
    .map((part) => {
      const [name] = part.split('::');
      return name.includes('*') ? name.slice(0, name.indexOf('*')) : name.replace(NAME_END, '');
    })
    .filter(Boolean);

/**
 * The pattern that reads exactly the members of a family among all visible names, e.g.
 * `logs-nginx.*-*` for `logs-nginx.access-default` and `logs-nginx.error-default`, which does not
 * read `logs-nginx_ingress_controller.*`. `familyNames` are the family's visible names, members
 * or not: only they can match `{family}-*` or `{family}.*-*`. Undefined when no such pattern exists.
 */
const getFamilyPattern = (
  family: string,
  members: string[],
  familyNames: string[]
): string | undefined => {
  const separators = new Set(members.map((member) => member[family.length]));
  if (separators.size !== 1) {
    return undefined;
  }
  const pattern = separators.has('.') ? `${family}.*-*` : `${family}-*`;
  const matches = (name: string) => matchWildcardPattern({ pattern, str: name });
  // The members are some of the family's names, so it is enough to compare the counts.
  return members.every(matches) && familyNames.filter(matches).length === members.length
    ? pattern
    : undefined;
};

const addToGroup = (groups: Map<string, string[]>, key: string, name: string): void => {
  const group = groups.get(key);
  if (group) {
    group.push(name);
  } else {
    groups.set(key, [name]);
  }
};

/**
 * The source names to show the model, so it can switch sources without inventing names. Every
 * visible local name is listed while there are at most {@link MAX_LISTED_SOURCES}. Above that,
 * the current source's family is listed one by one (the closest names first, e.g. `logs-feb` for
 * `logs-jan`), and other data streams are collapsed into a pattern per family
 * (`logs-nginx* (12 sources)`), which can itself be queried.
 */
export const listSourcesForPrompt = (
  names: string[],
  currentTarget: string,
  limit = MAX_LISTED_SOURCES
): string[] => {
  const visible = getSwitchableSources(names).sort();
  if (visible.length <= limit) {
    return visible;
  }

  const prefixes = getFamilyPrefixes(currentTarget);
  const currentNames = currentTarget.split(',').map((part) => part.trim());
  const closeness = (name: string) =>
    Math.min(...currentNames.map((current) => distance(name, current)));
  const siblings = visible
    .filter((name) => prefixes.some((prefix) => name.startsWith(prefix)))
    .sort((a, b) => closeness(a) - closeness(b) || a.localeCompare(b))
    .slice(0, MAX_LISTED_SIBLINGS);
  const siblingSet = new Set(siblings);

  // Every visible name by family, and the names to collapse: those not listed as siblings.
  const familyNames = new Map<string, string[]>();
  const families = new Map<string, string[]>();
  const others: string[] = [];
  for (const name of visible) {
    const family = DATA_STREAM_FAMILY.exec(name)?.[1];
    if (family) {
      addToGroup(familyNames, family, name);
    }
    if (siblingSet.has(name)) {
      continue;
    }
    if (family) {
      addToGroup(families, family, name);
    } else {
      others.push(name);
    }
  }
  const collapsed = [...families.entries()].flatMap(([family, members]) => {
    const pattern =
      members.length > 1
        ? getFamilyPattern(family, members, familyNames.get(family) ?? members)
        : undefined;
    return pattern ? [`${pattern} (${members.length} sources)`] : members;
  });

  const listed = [...siblings, ...[...collapsed, ...others].sort()];
  return listed.length <= limit
    ? listed
    : [...listed.slice(0, limit), `[and ${listed.length - limit} more]`];
};

const getNameWords = (text: string): string[] =>
  (text.toLowerCase().match(NAME_WORD) ?? []).filter((word) => word.length >= MIN_WORD_LENGTH);

const isSameWord = (a: string, b: string): boolean =>
  a === b ||
  (a.length >= MIN_PREFIX_LENGTH &&
    b.length >= MIN_PREFIX_LENGTH &&
    (a.startsWith(b) || b.startsWith(a)));

/**
 * Whether an instruction asks for the data of `switchedTarget` rather than of `currentTarget`:
 * it must contain a word of the new sources' names that the current sources' names lack. "now
 * show CPU" over `logs-jan` allows `metrics-system.cpu-default`; "only errors" does not allow
 * `logs-feb`.
 */
export const isSwitchRequested = ({
  instruction,
  currentTarget,
  switchedTarget,
}: {
  instruction: string;
  currentTarget: string;
  switchedTarget: string;
}): boolean => {
  const currentWords = new Set(getNameWords(currentTarget));
  const instructionWords = getNameWords(instruction);
  return getNameWords(switchedTarget)
    .filter((word) => !currentWords.has(word))
    .some((word) => instructionWords.some((instructionWord) => isSameWord(word, instructionWord)));
};
