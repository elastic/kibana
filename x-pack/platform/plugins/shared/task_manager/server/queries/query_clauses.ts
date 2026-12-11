/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

export interface MustCondition {
  bool: Pick<estypes.QueryDslBoolQuery, 'must'>;
}
export interface MustNotCondition {
  bool: Pick<estypes.QueryDslBoolQuery, 'must_not'>;
}

export interface ScriptBasedSortClause {
  _script: {
    type: string;
    order: string;
    script: ScriptClause;
  };
}

export interface ScriptClause {
  source: string;
  lang: estypes.ScriptLanguage;
  params?: {
    [field: string]:
      | string
      | number
      | Date
      | string[]
      | { [field: string]: string | number | Date };
  };
}

export type PinnedQuery = Pick<NonNullable<estypes.QueryDslQueryContainer>, 'pinned'>;

type BoolClause = Pick<NonNullable<estypes.QueryDslQueryContainer>, 'bool'>;
// Keys whose clauses must all match, so two lists of them can be joined without changing the meaning.
const CONJUNCTIVE_KEYS = ['must', 'filter', 'must_not'] as const;
type ConjunctiveKey = (typeof CONJUNCTIVE_KEYS)[number];

const isConjunctiveKey = (key: string): key is ConjunctiveKey =>
  CONJUNCTIVE_KEYS.some((conjunctiveKey) => conjunctiveKey === key);

const toArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/**
 * Merges bool clauses into one, joining `must`, `filter` and `must_not` and rejecting any other key set more than once.
 */
export function matchesClauses(...clauses: Array<BoolClause | undefined>): BoolClause {
  const merged: estypes.QueryDslBoolQuery = {};
  for (const clause of clauses) {
    for (const [key, value] of Object.entries(clause?.bool ?? {})) {
      if (isConjunctiveKey(key)) {
        merged[key] = [...toArray(merged[key]), ...toArray(value)];
      } else if (key in merged) {
        // e.g. two `should` lists: joining them would widen the match instead of narrowing it
        throw new Error(`Unable to merge bool clauses: "${key}" is set by more than one clause`);
      } else {
        Object.assign(merged, { [key]: value });
      }
    }
  }
  return { bool: merged };
}

export function shouldBeOneOf(...should: estypes.QueryDslQueryContainer[]) {
  return {
    bool: {
      should,
    },
  };
}

export function mustBeAllOf(...must: estypes.QueryDslQueryContainer[]) {
  return {
    bool: {
      must,
    },
  };
}

export function filterDownBy(...filter: estypes.QueryDslQueryContainer[]) {
  return {
    bool: {
      filter,
    },
  };
}
