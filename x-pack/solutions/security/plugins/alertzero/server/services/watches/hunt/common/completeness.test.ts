/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteness, HuntIncompleteReason } from '@kbn/alertzero-common';
import {
  completedSuccessfully,
  FINAL_WHEN_NOTHING_SEARCHABLE,
  huntCompletenessOf,
  retryableReasonsOf,
} from './completeness';

const gap = (reason: HuntIncompleteReason): HuntIncompleteness => ({ reason, detail: 'because' });

describe('huntCompletenessOf', () => {
  it('reports a run with no gaps as complete', () => {
    expect(huntCompletenessOf([])).toBe('complete');
  });

  it.each<HuntIncompleteReason>([
    'search_partial',
    'index_unavailable',
    'generation_failed',
    'execute_failed',
    'generation_budget',
    'catalog_unavailable',
    'extraction_pending',
  ])('treats %s as retryable, so the report stays eligible', (reason) => {
    expect(huntCompletenessOf([gap(reason)])).toBe('incomplete_retryable');
    expect(completedSuccessfully(huntCompletenessOf([gap(reason)]))).toBe(false);
  });

  it.each<HuntIncompleteReason>(['query_out_of_scope', 'query_ungrounded', 'quote_ungrounded'])(
    'treats %s as retryable, because the model may answer differently next run',
    (reason) => {
      // The gate that refused the output is deterministic; the output is not. Retiring the
      // report here would record a technique as hunted that was never searched for.
      expect(huntCompletenessOf([gap(reason)])).toBe('incomplete_retryable');
      expect(completedSuccessfully(huntCompletenessOf([gap(reason)]))).toBe(false);
    }
  );

  it.each<HuntIncompleteReason>([
    'collapsed',
    'unknown_technique_id',
    'rows_unclassifiable',
    'refs_unavailable',
    'unlinked_to_report',
    'nothing_searched',
    'input_truncated',
    'catalog_disabled',
  ])('treats %s as final, so the report is retired rather than re-swept', (reason) => {
    expect(huntCompletenessOf([gap(reason)])).toBe('incomplete_final');
    // Retired, because re-running reproduces the same gap and re-spends the run.
    expect(completedSuccessfully(huntCompletenessOf([gap(reason)]))).toBe(true);
  });

  it('treats no_data_for_technology as final: it retires the report and is not a clean verdict', () => {
    // A pin: the retryable set is an allowlist, so this passes before the reason is used.
    expect(huntCompletenessOf([gap('no_data_for_technology')])).toBe('incomplete_final');
    expect(completedSuccessfully(huntCompletenessOf([gap('no_data_for_technology')]))).toBe(true);
    expect(retryableReasonsOf([gap('no_data_for_technology')])).toEqual([]);
  });

  it('lets extraction_pending win over nothing_searched, so an unenriched report is not retired', () => {
    const completeness = huntCompletenessOf([gap('nothing_searched'), gap('extraction_pending')]);
    expect(completeness).toBe('incomplete_retryable');
    expect(completedSuccessfully(completeness)).toBe(false);
  });

  it('lets a retryable gap win over a collapsed one', () => {
    // The sibling that generation never ran for stays final on its own, but a report
    // that also hit a retryable gap elsewhere still gains from a later run.
    expect(huntCompletenessOf([gap('collapsed'), gap('execute_failed')])).toBe(
      'incomplete_retryable'
    );
  });

  it('treats an ungrounded query as final when the run had nothing searchable, so the report retires', () => {
    // Same text, same generation, same grounding failure: retrying only re-spends Tier 2.
    const completeness = huntCompletenessOf([gap('query_ungrounded')], {
      treatAsFinal: FINAL_WHEN_NOTHING_SEARCHABLE,
    });
    expect(completeness).toBe('incomplete_final');
    expect(completedSuccessfully(completeness)).toBe(true);
  });

  it('keeps other retryable gaps retryable under the nothing-searchable override', () => {
    expect(
      huntCompletenessOf([gap('query_ungrounded'), gap('execute_failed')], {
        treatAsFinal: FINAL_WHEN_NOTHING_SEARCHABLE,
      })
    ).toBe('incomplete_retryable');
  });

  describe('techniques a run gave up on', () => {
    const budgetGap = (technique_id: string): HuntIncompleteness => ({
      reason: 'generation_budget',
      technique_id,
      detail: 'because',
    });

    it('treats a retryable gap on a technique the run gave up on as final, so the report settles', () => {
      const completeness = huntCompletenessOf([budgetGap('T1059')], {
        finalTechniqueIds: new Set(['T1059']),
      });
      expect(completeness).toBe('incomplete_final');
      expect(completedSuccessfully(completeness)).toBe(true);
    });

    it('keeps the run retryable when another technique still has a retryable gap', () => {
      expect(
        huntCompletenessOf([budgetGap('T1059'), budgetGap('T1003')], {
          finalTechniqueIds: new Set(['T1059']),
        })
      ).toBe('incomplete_retryable');
    });

    it('does not touch a gap that names no technique', () => {
      expect(
        huntCompletenessOf([gap('catalog_unavailable')], { finalTechniqueIds: new Set(['T1059']) })
      ).toBe('incomplete_retryable');
    });

    it('behaves as before when no technique is given up on', () => {
      expect(huntCompletenessOf([budgetGap('T1059')], { finalTechniqueIds: new Set() })).toBe(
        'incomplete_retryable'
      );
    });
  });

  it('lets a retryable gap win over a deterministic one', () => {
    // Retrying still gains something: the next run closes the transient half and
    // reports the rest as final, so the report settles instead of cycling forever.
    expect(huntCompletenessOf([gap('nothing_searched'), gap('execute_failed')])).toBe(
      'incomplete_retryable'
    );
  });

  it('keeps a deterministic gap out of `completed_successfully` but not out of completeness', () => {
    // The whole point of the split: the report is retired, and the run still has to
    // say it never searched, so nothing downstream records a clean environment.
    const completeness = huntCompletenessOf([gap('nothing_searched')]);
    expect(completedSuccessfully(completeness)).toBe(true);
    expect(completeness).not.toBe('complete');
  });
});

describe('retryableReasonsOf', () => {
  it('lists each reason that keeps the run retryable once, and leaves out final ones', () => {
    expect(
      retryableReasonsOf([
        gap('search_partial'),
        gap('input_truncated'),
        gap('search_partial'),
        gap('query_ungrounded'),
      ])
    ).toEqual(['search_partial', 'query_ungrounded']);
  });

  it('is empty for a run that is not retryable', () => {
    expect(retryableReasonsOf([gap('input_truncated'), gap('collapsed')])).toEqual([]);
  });

  it('leaves out a reason this run treats as final', () => {
    expect(
      retryableReasonsOf([gap('query_ungrounded'), gap('search_partial')], {
        treatAsFinal: FINAL_WHEN_NOTHING_SEARCHABLE,
      })
    ).toEqual(['search_partial']);
  });

  it('leaves out the gap of a technique the run gave up on, even though its reason is retryable', () => {
    expect(
      retryableReasonsOf(
        [
          { reason: 'generation_budget', technique_id: 'T1059', detail: 'because' },
          gap('search_partial'),
        ],
        { finalTechniqueIds: new Set(['T1059']) }
      )
    ).toEqual(['search_partial']);
  });

  it('treats index_not_searched as final, and lets a retryable gap beside it win', () => {
    expect(huntCompletenessOf([gap('index_not_searched')])).toBe('incomplete_final');
    expect(huntCompletenessOf([gap('index_not_searched'), gap('execute_failed')])).toBe(
      'incomplete_retryable'
    );
  });
});
