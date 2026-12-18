/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import { sha256 } from './canonical';
import type { CriterionResult } from './report';
import type { CorpusRecord } from './schema';

export const SAMPLE_PER_LABEL = 25;
export const MAX_SAMPLE_DISAGREEMENTS = 2;

export const REVIEW_VERDICTS = ['attack', 'benign', 'unsure'] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

export interface Review {
  id: string;
  verdict: ReviewVerdict;
}

export interface BlindItem {
  id: string;
  kind: CorpusRecord['kind'];
  rule: { name: string; description: string; mitre: CorpusRecord['rule']['mitre'] };
  alert: CorpusRecord['alert'];
}

const rankOf = (seed: string, id: string): string => sha256(`${seed}:review:${id}`);

const byRank =
  (seed: string) =>
  (a: CorpusRecord, b: CorpusRecord): number =>
    rankOf(seed, a.id).localeCompare(rankOf(seed, b.id));

const labelled = (records: CorpusRecord[], truth: 'attack' | 'benign'): CorpusRecord[] =>
  records.filter((record) => record.split === 'test' && record.truth === truth);

export const drawReviewSample = (records: CorpusRecord[], seed: string): string[] =>
  (['attack', 'benign'] as const).flatMap((truth) =>
    labelled(records, truth)
      .sort(byRank(seed))
      .slice(0, SAMPLE_PER_LABEL)
      .map((record) => record.id)
  );

export const reviewItemIds = (
  records: CorpusRecord[],
  seed: string,
  leakIds: string[]
): { sample: string[]; leaks: string[]; decoys: string[] } => {
  const sample = drawReviewSample(records, seed);
  const known = new Set(records.map((record) => record.id));
  const leaks = [...new Set(leakIds)].filter((id) => known.has(id));
  const taken = new Set([...sample, ...leaks]);
  const decoys = records
    .filter(
      (record) =>
        record.split === 'test' && record.truth !== 'expected_middle' && !taken.has(record.id)
    )
    .sort(byRank(seed))
    .slice(0, leaks.length)
    .map((record) => record.id);
  return { sample, leaks, decoys };
};

export const blindItemOf = (record: CorpusRecord): BlindItem => ({
  id: record.id,
  kind: record.kind,
  rule: {
    name: record.rule.name,
    description: record.rule.description,
    mitre: record.rule.mitre,
  },
  alert: record.alert,
});

export const blindOrder = (ids: string[], seed: string): string[] =>
  [...ids].sort((a, b) => rankOf(seed, a).localeCompare(rankOf(seed, b)));

export const readReviews = (file: string): Review[] =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const review = JSON.parse(line) as Review;
      if (!(REVIEW_VERDICTS as readonly string[]).includes(review.verdict)) {
        throw new Error(`review ${review.id} has verdict "${review.verdict}"`);
      }
      return review;
    });

const unreviewed = (required: string[], verdictOf: Map<string, ReviewVerdict>): string[] =>
  required.filter((id) => !verdictOf.has(id));

export const checkReview = (
  records: CorpusRecord[],
  reviews: Review[] | undefined,
  leakIds: string[],
  seed: string
): CriterionResult => {
  const base = {
    id: '6',
    description: 'label review by a person from detections',
    required: `sample of ${2 * SAMPLE_PER_LABEL} reviewed with <= ${MAX_SAMPLE_DISAGREEMENTS} disagreements; every leak reviewed blind among at least as many non-leaks, with no disagreement`,
  };
  if (!reviews) return { ...base, actual: 'no reviews given', pass: false };

  const { sample, leaks, decoys } = reviewItemIds(records, seed, leakIds);
  const verdictOf = new Map(reviews.map((review) => [review.id, review.verdict]));
  const truthOf = new Map(records.map((record) => [record.id, record.truth]));
  const disagrees = (id: string): boolean => verdictOf.get(id) !== truthOf.get(id);

  const missingSample = unreviewed(sample, verdictOf);
  const missingLeaks = unreviewed(leaks, verdictOf);
  const missingDecoys = unreviewed(decoys, verdictOf);
  const sampleDisagreements = sample.filter((id) => verdictOf.has(id) && disagrees(id));
  const leakDisagreements = leaks.filter((id) => verdictOf.has(id) && disagrees(id));
  const complete =
    sample.length === 2 * SAMPLE_PER_LABEL &&
    !missingSample.length &&
    !missingLeaks.length &&
    !missingDecoys.length;
  const pass =
    complete &&
    sampleDisagreements.length <= MAX_SAMPLE_DISAGREEMENTS &&
    leakDisagreements.length === 0;
  return {
    ...base,
    actual: `sample ${sample.length - missingSample.length}/${sample.length} reviewed, ${sampleDisagreements.length} disagreements; leaks ${leaks.length - missingLeaks.length}/${leaks.length} reviewed, ${leakDisagreements.length} disagreements; non-leak decoys ${decoys.length - missingDecoys.length}/${decoys.length} reviewed`,
    pass,
  };
};
