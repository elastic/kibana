/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingSource } from '@kbn/apm-types';
import { ATTRIBUTE_MARGIN, AUTOMATIC_PREFERENCE_ORDER } from './constants';

/** What choosing the automatic strategy needs to know of each one. */
interface ScoredStrategy {
  source: ServiceGroupingSource;
  passes: boolean;
  score: number;
}

/**
 * The strategy the map shows automatically. Not simply the best score: the groups people made or
 * recognise come first when they read well.
 *
 * - Saved service groups, whenever they pass: the user made them.
 * - Otherwise the best-scoring attribute that passes and scores at least grouping by calls, less
 *   `ATTRIBUTE_MARGIN`. When grouping by calls fails, any attribute that passes qualifies.
 * - Otherwise grouping by calls, even when it fails: it's always there, and shows the calls.
 *
 * Attributes with exactly the same score go by `AUTOMATIC_PREFERENCE_ORDER`, not by the order
 * `strategies` lists them in. Throws when grouping by calls is missing, since it should always be
 * included.
 */
export function chooseAutomaticGroupingStrategy({
  strategies,
}: {
  strategies: readonly ScoredStrategy[];
}): ServiceGroupingSource {
  const calls = strategies.find(({ source }) => source === 'calls');
  if (!calls) {
    throw new Error('Grouping by calls is missing, so no strategy can be shown automatically');
  }

  const savedGroups = strategies.find(({ source }) => source === 'savedGroups');
  if (savedGroups?.passes) {
    return 'savedGroups';
  }

  const minScore = calls.passes ? calls.score - ATTRIBUTE_MARGIN : -Infinity;
  const [best] = strategies
    .filter(
      ({ source, passes, score }) =>
        source !== 'savedGroups' && source !== 'calls' && passes && score >= minScore
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        AUTOMATIC_PREFERENCE_ORDER.indexOf(a.source) - AUTOMATIC_PREFERENCE_ORDER.indexOf(b.source)
    );
  return best?.source ?? 'calls';
}
