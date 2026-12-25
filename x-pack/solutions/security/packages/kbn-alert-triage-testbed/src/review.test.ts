/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  blindItemOf,
  checkReview,
  drawReviewSample,
  reviewItemIds,
  SAMPLE_PER_LABEL,
} from './review';
import type { Review, ReviewVerdict } from './review';
import type { CorpusRecord } from './schema';
import { attackRecord, twinRecord } from './test_helpers';

const SEED = 'seed';

const corpus = (perLabel = 40): CorpusRecord[] => [
  ...Array.from({ length: perLabel }, (_, index) =>
    attackRecord({ id: `a${index}`, scenarioId: `sa${index}`, split: 'test' })
  ),
  ...Array.from({ length: perLabel }, (_, index) =>
    twinRecord({ id: `b${index}`, scenarioId: `sb${index}`, split: 'test' })
  ),
  attackRecord({ id: 'dev-a', split: 'dev' }),
  twinRecord({ id: 'dev-b', split: 'dev' }),
];

const agree = (records: CorpusRecord[], ids: string[]): Review[] =>
  ids.map((id) => ({
    id,
    verdict: records.find((record) => record.id === id)?.truth as ReviewVerdict,
  }));

const flip = (reviews: Review[], count: number): Review[] =>
  reviews.map((review, index) =>
    index < count
      ? { ...review, verdict: review.verdict === 'attack' ? 'benign' : 'attack' }
      : review
  );

describe('drawReviewSample', () => {
  it('takes 25 attack and 25 benign records from the test split only', () => {
    const records = corpus();
    const ids = new Set(drawReviewSample(records, SEED));
    const drawn = records.filter((record) => ids.has(record.id));
    expect(drawn).toHaveLength(2 * SAMPLE_PER_LABEL);
    expect(drawn.filter((record) => record.truth === 'attack')).toHaveLength(SAMPLE_PER_LABEL);
    expect(drawn.every((record) => record.split === 'test')).toBe(true);
  });

  it('is fixed by the seed, and a different seed draws a different sample', () => {
    const records = corpus();
    expect(drawReviewSample(records, SEED)).toEqual(drawReviewSample(records, SEED));
    expect(drawReviewSample(records, 'other')).not.toEqual(drawReviewSample(records, SEED));
  });
});

describe('blindItemOf', () => {
  it('shows the reviewer the alert and the rule, and nothing that gives the label away', () => {
    const item = blindItemOf(attackRecord({ id: 'x', provenance: 'generated' }));
    expect(Object.keys(item).sort()).toEqual(['alert', 'id', 'kind', 'rule']);
    expect(Object.keys(item.rule).sort()).toEqual(['description', 'mitre', 'name']);
  });
});

describe('reviewItemIds', () => {
  it('pairs every leak with a non-leak record, outside the sample', () => {
    const records = corpus();
    const sample = new Set(drawReviewSample(records, SEED));
    const leakIds = records
      .filter((record) => record.truth === 'attack' && !sample.has(record.id))
      .slice(0, 3)
      .map((record) => record.id);
    const { leaks, decoys } = reviewItemIds(records, SEED, leakIds);
    expect(decoys).toHaveLength(leaks.length);
    expect(decoys.some((id) => leaks.includes(id) || sample.has(id))).toBe(false);
  });
});

describe('checkReview', () => {
  const records = corpus();
  const sample = drawReviewSample(records, SEED);

  it('misses when nobody has reviewed anything', () => {
    expect(checkReview(records, undefined, [], SEED).pass).toBe(false);
  });

  it('passes when the reviewer agrees with every label in the sample', () => {
    expect(checkReview(records, agree(records, sample), [], SEED).pass).toBe(true);
  });

  it('allows 2 disagreements in the sample and not 3', () => {
    expect(checkReview(records, flip(agree(records, sample), 2), [], SEED).pass).toBe(true);
    expect(checkReview(records, flip(agree(records, sample), 3), [], SEED).pass).toBe(false);
  });

  it('counts "unsure" as a disagreement, because the label was not confirmed', () => {
    const reviews = agree(records, sample).map((review, index) =>
      index < 3 ? { ...review, verdict: 'unsure' as const } : review
    );
    expect(checkReview(records, reviews, [], SEED).pass).toBe(false);
  });

  it('misses when part of the sample was not reviewed', () => {
    expect(checkReview(records, agree(records, sample.slice(1)), [], SEED).pass).toBe(false);
  });

  it('misses when the corpus is too small to draw the sample', () => {
    const small = corpus(10);
    const ids = drawReviewSample(small, SEED);
    expect(checkReview(small, agree(small, ids), [], SEED).pass).toBe(false);
  });

  describe('with leaks', () => {
    const outside = records
      .filter((record) => record.truth === 'attack' && !sample.includes(record.id))
      .slice(0, 2)
      .map((record) => record.id);
    const { decoys } = reviewItemIds(records, SEED, outside);

    it('passes when every leak and decoy is reviewed and the reviewer agrees', () => {
      const reviews = agree(records, [...sample, ...outside, ...decoys]);
      expect(checkReview(records, reviews, outside, SEED).pass).toBe(true);
    });

    it('fails on one disagreement about a leak even when the sample is clean', () => {
      const reviews = flip(agree(records, [...outside, ...decoys, ...sample]), 1);
      expect(checkReview(records, reviews, outside, SEED).pass).toBe(false);
    });

    it('fails when the leaks were reviewed without the non-leak decoys', () => {
      const reviews = agree(records, [...sample, ...outside]);
      expect(checkReview(records, reviews, outside, SEED).pass).toBe(false);
    });
  });
});
