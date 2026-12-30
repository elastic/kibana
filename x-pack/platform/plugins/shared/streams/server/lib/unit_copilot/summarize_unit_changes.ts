/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { StreamsUnit } from '@kbn/streams-schema';

type UnitConfiguration = StreamsUnit.Configuration;

const KINDS = ['sources', 'processors', 'destinations', 'pipelines'] as const;
type UnitComponentKind = (typeof KINDS)[number];

export interface UnitChangeSummary {
  added: string[];
  removed: string[];
  changed: string[];
}

export type UnitChanges = Record<UnitComponentKind, UnitChangeSummary>;

const summarizeKind = (
  before: ReadonlyArray<{ id: string }>,
  after: ReadonlyArray<{ id: string }>
): UnitChangeSummary => {
  const beforeById = new Map(before.map((component) => [component.id, component]));
  const afterIds = new Set(after.map(({ id }) => id));
  return {
    added: after.filter(({ id }) => !beforeById.has(id)).map(({ id }) => id),
    removed: before.filter(({ id }) => !afterIds.has(id)).map(({ id }) => id),
    changed: after
      .filter((component) => {
        const previous = beforeById.get(component.id);
        return previous !== undefined && !isEqual(previous, component);
      })
      .map(({ id }) => id),
  };
};

/** The ids a draft adds, removes and changes, per kind of component. */
export const summarizeUnitChanges = (
  before: UnitConfiguration,
  after: UnitConfiguration
): UnitChanges => ({
  sources: summarizeKind(before.sources, after.sources),
  processors: summarizeKind(before.processors ?? [], after.processors ?? []),
  destinations: summarizeKind(before.destinations, after.destinations),
  pipelines: summarizeKind(before.pipelines, after.pipelines),
});

/** Whether a draft changes anything at all. */
export const hasUnitChanges = (changes: UnitChanges): boolean =>
  KINDS.some((kind) => {
    const { added, removed, changed } = changes[kind];
    return added.length + removed.length + changed.length > 0;
  });
