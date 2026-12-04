/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import { STREAMS_UNIT_SOURCE_CREATIONS_METADATA_KEY as SOURCE_CREATIONS_KEY } from '@kbn/streams-schema';
import { replaceUnit } from './unit_pipeline';
import type { Unit } from './unit_repository';

// A Map, so a source id such as `constructor` or `__proto__` never reads or writes the prototype.
type SourceCreationTokens = Map<string, string>;

const creationTokensOf = (unit: Unit): SourceCreationTokens => {
  const value: unknown = unit.ui_metadata?.[SOURCE_CREATIONS_KEY];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return new Map();
  }
  return new Map(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
};

const withCreationTokens = (unit: Unit, tokens: SourceCreationTokens): Unit => {
  const present = new Set(unit.unit.sources.map(({ id }) => id));
  const kept: SourceCreationTokens = new Map(Array.from(tokens).filter(([id]) => present.has(id)));
  if (isEqual(kept, creationTokensOf(unit))) {
    return unit;
  }
  const { [SOURCE_CREATIONS_KEY]: _previous, ...uiMetadata } = unit.ui_metadata ?? {};
  return {
    ...unit,
    ui_metadata:
      kept.size > 0
        ? { ...uiMetadata, [SOURCE_CREATIONS_KEY]: Object.fromEntries(kept) }
        : uiMetadata,
  };
};

/**
 * The token written when the source was created. A source deleted and created again under the
 * same id gets a new one, so Discard can tell it apart from its own.
 */
export const getSourceCreationToken = (unit: Unit, sourceId: string): string | undefined =>
  creationTokensOf(unit).get(sourceId);

export const withNewSourceCreationToken = (unit: Unit, sourceId: string): Unit =>
  withCreationTokens(unit, new Map(creationTokensOf(unit)).set(sourceId, uuidv4()));

/** `base` with the sources `sourceIds` and their creation tokens taken from `created`, and nothing else. */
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
  const tokens = creationTokensOf(base);
  const createdTokens = creationTokensOf(created);
  for (const id of selected) {
    const token = createdTokens.get(id);
    if (token === undefined) {
      tokens.delete(id);
    } else {
      tokens.set(id, token);
    }
  }
  return withCreationTokens(replaceUnit(base, { sources: Array.from(sources.values()) }), tokens);
};
