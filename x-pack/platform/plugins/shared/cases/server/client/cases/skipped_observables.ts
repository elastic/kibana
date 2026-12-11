/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import type { ObservablePost } from '../../../common/types/api';

/** The inputs of an add that it did not save, in request order. */
export interface SkippedObservables {
  /** The case already held the value in either store, or an earlier input had it. */
  duplicates: ObservablePost[];
  /** New values past the case's limit. */
  overLimit: ObservablePost[];
}

/**
 * Lists the inputs an add did not save. `saved` and `held` are dedupe keys: the values the add
 * saved, and the values either store held before the add. The first input with a value was saved,
 * a repeat when the case held it, or else over the limit; every later input with it is a repeat.
 */
export const getSkippedObservables = (
  observables: readonly ObservablePost[],
  { saved, held }: { saved: ReadonlySet<string>; held: ReadonlySet<string> }
): SkippedObservables => {
  const skipped: SkippedObservables = { duplicates: [], overLimit: [] };
  const seen = new Set<string>();

  for (const observable of observables) {
    const key = getObservableDedupeKey(observable.typeKey, observable.value);

    if (seen.has(key) || (!saved.has(key) && held.has(key))) {
      skipped.duplicates.push(observable);
    } else if (!saved.has(key)) {
      skipped.overLimit.push(observable);
    }

    seen.add(key);
  }

  return skipped;
};
