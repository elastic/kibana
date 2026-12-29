/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveWorkerRunVerdict } from './resolve_worker_run_verdict';

const run = (overrides: Partial<Parameters<typeof resolveWorkerRunVerdict>[0]> = {}) =>
  resolveWorkerRunVerdict({
    item_label: 'generation batches',
    items_failed: 0,
    items_total: 0,
    results_produced: 0,
    source_read_failed: false,
    fail_on_partial: false,
    where_to_look: 'the executions this run started',
    ...overrides,
  });

describe('resolveWorkerRunVerdict', () => {
  it.each([
    ['produced', { items_total: 3, results_produced: 4 }, 'produced', 'none', false],
    ['no items', { items_total: 0 }, 'empty_nothing_pending', 'none', false],
    ['items, no results', { items_total: 2 }, 'empty_nothing_found', 'none', false],
    [
      'some items failed, results produced',
      { items_total: 3, items_failed: 1, results_produced: 2 },
      'degraded_partial',
      'dependency_unavailable',
      false,
    ],
    [
      'some items failed, no results',
      { items_total: 3, items_failed: 1 },
      'degraded_partial',
      'dependency_unavailable',
      false,
    ],
    [
      'every item failed',
      { items_total: 3, items_failed: 3 },
      'failed_all_items',
      'dependency_unavailable',
      true,
    ],
    [
      'more failures than items reported',
      { items_total: 2, items_failed: 5 },
      'failed_all_items',
      'dependency_unavailable',
      true,
    ],
    [
      'source unreadable',
      { source_read_failed: true },
      'failed_source_unavailable',
      'dependency_unavailable',
      true,
    ],
    [
      'source unreadable beats item counts',
      { source_read_failed: true, items_total: 3, results_produced: 1 },
      'failed_source_unavailable',
      'dependency_unavailable',
      true,
    ],
  ])('%s', (_name, input, runOutcome, degradedReason, shouldFail) => {
    expect(run(input)).toEqual(
      expect.objectContaining({
        run_outcome: runOutcome,
        degraded_reason: degradedReason,
        should_fail: shouldFail,
      })
    );
  });

  it('fails a partial run only when the Worker asks for it', () => {
    const partial = { items_total: 3, items_failed: 1, results_produced: 2 };

    expect(run(partial).should_fail).toBe(false);
    expect(run({ ...partial, fail_on_partial: true }).should_fail).toBe(true);
    expect(run({ ...partial, fail_on_partial: true }).run_outcome).toBe('degraded_partial');
  });

  // The failed executions on the Worker and runner carry only this message, so the hint must send
  // the reader to wherever the Worker actually keeps its per-item errors.
  it('points the reader to where the Worker keeps the per-item errors', () => {
    expect(
      run({
        items_total: 2,
        items_failed: 2,
        where_to_look: 'the batch_errors output of the Batched Generation execution',
      }).message
    ).toBe(
      'All generation batches failed (2 of 2), so this run produced nothing. See the batch_errors output of the Batched Generation execution for the cause.'
    );
  });

  it('names the failed items in the message of a failing run, and leaves it empty otherwise', () => {
    expect(run({ items_total: 3, items_failed: 3 }).message).toBe(
      'All generation batches failed (3 of 3), so this run produced nothing. See the executions this run started for the cause.'
    );
    expect(run({ items_total: 3, items_failed: 1, fail_on_partial: true }).message).toBe(
      '1 of 3 generation batches failed. See the executions this run started for the cause.'
    );
    expect(run({ source_read_failed: true }).message).toBe(
      'The work this run needed could not be read, so nothing was processed.'
    );
    expect(run({ items_total: 3, results_produced: 1 }).message).toBe('');
    expect(run({ items_total: 3, items_failed: 1 }).message).toBe('');
  });
});
