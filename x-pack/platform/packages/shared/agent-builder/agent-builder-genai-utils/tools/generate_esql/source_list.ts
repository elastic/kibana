/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { distance } from 'fastest-levenshtein';
import { isVisibleSearchSource } from '@kbn/agent-builder-common';
import type { ESQLCallbacks } from '@kbn/esql-types';

/** Above this many names, the prompt shows data streams by family instead of one by one. */
export const MAX_LISTED_SOURCES = 500;
/** How many names of the current source's family are listed one by one in any case. */
const MAX_LISTED_SIBLINGS = 100;
/** `{type}-{dataset}-{namespace}` data streams, grouped by type and the dataset's first word. */
const DATA_STREAM_FAMILY = /^((?:logs|metrics|traces|synthetics|profiling)-[^.-]+)/;
const NAME_END = /[^-._]*$/;

/**
 * Lists the names of every source the user can query: indices, aliases, data streams, and
 * views and datasets when included. Returns undefined when the sources cannot be listed.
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
    return [
      ...new Set([
        ...sources.map(({ name }) => name),
        ...(views?.views ?? []).map(({ name }) => name),
        ...(datasets?.datasets ?? []).map(({ name }) => name),
      ]),
    ];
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
  const visible = [
    ...new Set(names.filter((name) => !name.includes(':') && isVisibleSearchSource(name))),
  ].sort();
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

  const families = new Map<string, string[]>();
  const others: string[] = [];
  for (const name of visible.filter((candidate) => !siblingSet.has(candidate))) {
    const family = DATA_STREAM_FAMILY.exec(name)?.[1];
    if (family) {
      families.set(family, [...(families.get(family) ?? []), name]);
    } else {
      others.push(name);
    }
  }
  const collapsed = [...families.entries()].flatMap(([family, members]) =>
    members.length > 1 ? [`${family}* (${members.length} sources)`] : members
  );

  const listed = [...siblings, ...[...collapsed, ...others].sort()];
  return listed.length <= limit
    ? listed
    : [...listed.slice(0, limit), `[and ${listed.length - limit} more]`];
};
