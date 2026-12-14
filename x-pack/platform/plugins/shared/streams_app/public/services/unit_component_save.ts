/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { replaceUnit } from './unit_pipeline';
import type { Unit } from './unit_repository';

/** `base` with the sources `sourceIds` taken from `created`, and nothing else from it. */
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
  return replaceUnit(base, { sources: Array.from(sources.values()) });
};
