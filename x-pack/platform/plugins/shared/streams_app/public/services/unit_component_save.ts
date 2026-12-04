/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import { replaceUnit } from './unit_pipeline';
import type { Unit } from './unit_repository';

/**
 * The id the server gave the source when a write added it. A source deleted and written again
 * gets a new one, so Discard can tell it apart from its own.
 */
export const getSourceCreationId = (unit: Unit, sourceId: string): string | undefined => {
  const ids = unit.source_creation_ids;
  // `hasOwn`, so a source id such as `constructor` never reads the prototype.
  return ids && Object.hasOwn(ids, sourceId) ? ids[sourceId] : undefined;
};

/** Whether two units differ only in their creation ids, which the server assigns. */
export const isSameUnit = (left: Unit, right: Unit): boolean =>
  isEqual(omit(left, 'source_creation_ids'), omit(right, 'source_creation_ids'));

/**
 * `unit` with every creation id `listed` has, and the one of `held` for any other source. A PUT
 * answer lists only the sources its write added, so a listed id is always this tab's.
 */
const withCreationIds = (unit: Unit, held: Unit, listed: Unit): Unit => {
  const ids = unit.unit.sources.flatMap(({ id }) => {
    const creationId = getSourceCreationId(listed, id) ?? getSourceCreationId(held, id);
    return creationId === undefined ? [] : [[id, creationId] as const];
  });
  const next = ids.length > 0 ? Object.fromEntries(ids) : undefined;
  if (isEqual(next, unit.source_creation_ids)) {
    return unit;
  }
  const { source_creation_ids: _previous, ...rest } = unit;
  return next ? { ...rest, source_creation_ids: next } : rest;
};

/** `base` with the sources `sourceIds` taken from `created`, and every creation id `created` lists. */
export const applySourceCreate = (
  base: Unit,
  created: Unit,
  sourceIds: readonly string[]
): Unit => {
  const selected = new Set(sourceIds);
  const sources = new Map(base.unit.sources.map((source) => [source.id, source]));
  for (const source of created.unit.sources) {
    if (selected.has(source.id)) {
      sources.set(source.id, source);
    }
  }
  return withCreationIds(
    replaceUnit(base, { sources: Array.from(sources.values()) }),
    base,
    created
  );
};

/** The stored unit after a source create, with the ids of `held` for every source it does not list. */
export const withCreatedSourceIds = (stored: Unit, held: Unit): Unit =>
  withCreationIds(stored, held, stored);
