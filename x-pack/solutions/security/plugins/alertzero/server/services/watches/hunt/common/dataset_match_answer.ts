/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What an `empty` dataset-match answer meant. The result stays `{ status: 'empty' }` for all
 * three, which callers and tests pin, so the meaning travels beside it:
 *
 * - `named_nothing`: the model answered and named no dataset. The only one that supports "no data".
 * - `named_unusable`: the model named a dataset the code dropped (not in the list, or below the
 *   confidence floor).
 * - `no_datasets`: nothing was offered to choose from, so the model was never called.
 */
export type EmptyDatasetAnswer = 'named_nothing' | 'named_unusable' | 'no_datasets';

const answers = new WeakMap<object, EmptyDatasetAnswer>();

/** Records what `result` meant and returns it unchanged. */
export const withEmptyAnswer = <T extends object>(result: T, answer: EmptyDatasetAnswer): T => {
  answers.set(result, answer);
  return result;
};

/** What an `empty` result meant, or undefined for a result nothing recorded an answer for. */
export const emptyAnswerOf = (result: object): EmptyDatasetAnswer | undefined =>
  answers.get(result);
