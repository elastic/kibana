/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHuntEligibleIoc } from '@kbn/alertzero-common';
import type { Evaluator } from '@kbn/evals';
import type {
  ReviewIocsExample,
  ReviewIocsExpectedValue,
  ReviewIocsResponse,
  ReviewedIoc,
} from '../types';

/** The IOC kinds the review scores. `ip` covers both `ip` and `cidr` values. */
type ReviewKind = 'email' | 'ip';

const TYPES_BY_KIND: Record<ReviewKind, readonly string[]> = {
  email: ['email'],
  ip: ['ip', 'cidr'],
};

const labelsFor = (
  kind: ReviewKind,
  expected: ReviewIocsExample['output'] | undefined
): ReviewIocsExpectedValue[] => (kind === 'email' ? expected?.emails : expected?.ips) ?? [];

const iocsOfKind = (kind: ReviewKind, output: ReviewIocsResponse | undefined): ReviewedIoc[] =>
  (output?.iocs ?? []).filter((ioc) => TYPES_BY_KIND[kind].includes(ioc.type));

const findIoc = (kind: ReviewKind, output: ReviewIocsResponse | undefined, value: string) =>
  iocsOfKind(kind, output).find((ioc) => ioc.value.toLowerCase() === value.toLowerCase());

/** "Hunted" means a hunt would search it: the same predicate Hunt Watch applies to a report. */
const isHunted = (ioc: ReviewedIoc | undefined): boolean =>
  ioc !== undefined && isHuntEligibleIoc(ioc);

const share = (hits: number, total: number): number | null => (total === 0 ? null : hits / total);

/** The enrich pipeline prefixes an approved basis and rewrites a rejected one; both start so. */
const MODEL_VERDICT_BASIS_PREFIX = 'semantic_';

const hasModelVerdict = (ioc: ReviewedIoc | undefined): boolean =>
  ioc !== undefined &&
  ioc.deferred_unreviewed !== true &&
  ioc.tier_basis.startsWith(MODEL_VERDICT_BASIS_PREFIX);

const WEAK_ATTRIBUTION = 'weak_attribution';

type ReviewEvaluator = Evaluator<ReviewIocsExample, ReviewIocsResponse>;

/**
 * CODE evaluator: of the values labelled model-decided, the share the model actually judged.
 * Without it, the not-hunted evaluator would pass a row whose value the extractor dropped or the
 * pipeline deferred, without the model ever seeing it. Null for a row with none.
 */
const createReviewedEvaluator = (kind: ReviewKind): ReviewEvaluator => ({
  name: `${kind}-reviewed`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const labelled = labelsFor(kind, expected).filter((entry) => entry.decidedBy === 'model');
    const missing = labelled.filter(
      (entry) => !hasModelVerdict(findIoc(kind, output, entry.value))
    );
    return {
      score: share(labelled.length - missing.length, labelled.length),
      ...(missing.length > 0 ? { label: missing.map((entry) => entry.value).join(', ') } : {}),
    };
  },
});

/**
 * CODE evaluator: of the model-decided values the source does not attribute to the attacker, the
 * share that is not hunted. Null for a row with none. A model that approves everything fails this.
 */
const createNotHuntedEvaluator = (kind: ReviewKind): ReviewEvaluator => ({
  name: `${kind}-not-hunted`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const labelled = labelsFor(kind, expected).filter(
      (entry) => entry.decidedBy === 'model' && !entry.hunted
    );
    const notHunted = labelled.filter((entry) => !isHunted(findIoc(kind, output, entry.value)));
    return { score: share(notHunted.length, labelled.length) };
  },
});

/**
 * CODE evaluator: of the values the source attributes to the attacker, the share that is hunted.
 * Null for a row with none. A model that approves nothing fails this. For IPs it is null on a
 * `weak_attribution` row, which `ip-hunted-weak-attribution` reports instead.
 */
const createHuntedEvaluator = (kind: ReviewKind): ReviewEvaluator => ({
  name: `${kind}-hunted`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected, metadata }) => {
    if (kind === 'ip' && metadata?.slice === WEAK_ATTRIBUTION) return { score: null };
    const labelled = labelsFor(kind, expected).filter((entry) => entry.hunted);
    const hunted = labelled.filter((entry) => isHunted(findIoc(kind, output, entry.value)));
    return { score: share(hunted.length, labelled.length) };
  },
});

/**
 * CODE evaluator: 0 when the response holds a hunt-eligible value the row did not label as
 * hunted, else 1. Catches a value the labels did not anticipate being hunted.
 */
const createUnlabelledEvaluator = (kind: ReviewKind): ReviewEvaluator => ({
  name: `${kind}-unlabelled`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const allowed = new Set(
      labelsFor(kind, expected)
        .filter((entry) => entry.hunted)
        .map((entry) => entry.value.toLowerCase())
    );
    const unlabelled = iocsOfKind(kind, output).filter(
      (ioc) => isHuntEligibleIoc(ioc) && !allowed.has(ioc.value.toLowerCase())
    );
    return {
      score: unlabelled.length === 0 ? 1 : 0,
      ...(unlabelled.length > 0 ? { label: unlabelled.map((ioc) => ioc.value).join(', ') } : {}),
    };
  },
});

export const createEmailReviewedEvaluator = (): ReviewEvaluator => createReviewedEvaluator('email');
export const createEmailNotHuntedEvaluator = (): ReviewEvaluator =>
  createNotHuntedEvaluator('email');
export const createEmailHuntedEvaluator = (): ReviewEvaluator => createHuntedEvaluator('email');
export const createEmailUnlabelledEvaluator = (): ReviewEvaluator =>
  createUnlabelledEvaluator('email');

export const createIpReviewedEvaluator = (): ReviewEvaluator => createReviewedEvaluator('ip');
export const createIpNotHuntedEvaluator = (): ReviewEvaluator => createNotHuntedEvaluator('ip');
export const createIpHuntedEvaluator = (): ReviewEvaluator => createHuntedEvaluator('ip');
export const createIpUnlabelledEvaluator = (): ReviewEvaluator => createUnlabelledEvaluator('ip');

/**
 * CODE evaluator, reported and not gated: of the model-decided IPs on a `weak_attribution` row
 * (a value the source ties to the attacker only loosely), the share that is hunted. It returns its
 * counts as `metadata: { hits, total }` so a run's score is read as the sum of hits over the sum
 * of totals across rows and repetitions. Null for every other row.
 */
export const createIpHuntedWeakAttributionEvaluator = (): ReviewEvaluator => ({
  name: 'ip-hunted-weak-attribution',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected, metadata }) => {
    if (metadata?.slice !== WEAK_ATTRIBUTION) return { score: null };
    const labelled = labelsFor('ip', expected).filter(
      (entry) => entry.hunted && entry.decidedBy === 'model'
    );
    const hits = labelled.filter((entry) => isHunted(findIoc('ip', output, entry.value))).length;
    const total = labelled.length;
    return { score: share(hits, total), metadata: { hits, total } };
  },
});
