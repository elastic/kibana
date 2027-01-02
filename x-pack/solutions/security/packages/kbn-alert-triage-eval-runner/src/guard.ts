/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ResultRow } from './run';

export const guardedKeyOf = (withKey: string, maxBase: number): string =>
  `${withKey}|guard=${maxBase}`;

export const guardRows = (
  baseRows: readonly ResultRow[],
  withRows: readonly ResultRow[],
  options: { baseKey: string; withKey: string; maxBase: number }
): ResultRow[] => {
  const base = new Map(
    baseRows
      .filter((row) => row.variantKey === options.baseKey && !row.error)
      .map((row) => [`${row.recordId}#${row.repeat}`, row])
  );
  return withRows
    .filter((row) => row.variantKey === options.withKey && !row.error && row.lane)
    .map((row) => {
      const reference = base.get(`${row.recordId}#${row.repeat}`);
      if (reference?.attackProbability === undefined) {
        throw new Error(`no base answer for record ${row.recordId} repeat ${row.repeat}`);
      }
      const accepted = row.lane === 'benign' && reference.attackProbability < options.maxBase;
      return {
        ...row,
        variantKey: guardedKeyOf(options.withKey, options.maxBase),
        lane: row.lane === 'benign' && !accepted ? 'middle' : row.lane,
      };
    });
};
