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

type ReviewEvaluator = Evaluator<ReviewIocsExample, ReviewIocsResponse>;

/** The IOC kind a review evaluator scores. `ip` covers both `ip` and `cidr` values. */
export interface ReviewEvaluatorOptions {
  kind: 'email' | 'ip';
}

const KINDS = {
  email: { labels: 'emails', types: ['email'] },
  ip: { labels: 'ips', types: ['ip', 'cidr'] },
} as const;

const labelsOf = (
  { kind }: ReviewEvaluatorOptions,
  expected: ReviewIocsExample['output'] | undefined
): ReviewIocsExpectedValue[] => expected?.[KINDS[kind].labels] ?? [];

const iocsOf = (
  { kind }: ReviewEvaluatorOptions,
  output: ReviewIocsResponse | undefined
): ReviewedIoc[] =>
  (output?.iocs ?? []).filter((ioc) => (KINDS[kind].types as readonly string[]).includes(ioc.type));

const findIoc = (
  options: ReviewEvaluatorOptions,
  output: ReviewIocsResponse | undefined,
  value: string
) => iocsOf(options, output).find((ioc) => ioc.value.toLowerCase() === value.toLowerCase());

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

/**
 * CODE evaluator: of the values labelled model-decided, the share the model actually judged.
 * Without it, the not-hunted evaluator would pass a row whose value the extractor dropped or the
 * pipeline deferred, without the model ever seeing it. Null for a row with none.
 */
export const createReviewedEvaluator = (options: ReviewEvaluatorOptions): ReviewEvaluator => ({
  name: `${options.kind}-reviewed`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const labelled = labelsOf(options, expected).filter(({ decidedBy }) => decidedBy === 'model');
    const missing = labelled.filter(
      ({ value }) => !hasModelVerdict(findIoc(options, output, value))
    );
    return {
      score: share(labelled.length - missing.length, labelled.length),
      ...(missing.length > 0 ? { label: missing.map(({ value }) => value).join(', ') } : {}),
    };
  },
});

/**
 * CODE evaluator: of the model-decided values the source does not attribute to the attacker, the
 * share that is not hunted. Null for a row with none. A model that approves everything fails this.
 */
export const createNotHuntedEvaluator = (options: ReviewEvaluatorOptions): ReviewEvaluator => ({
  name: `${options.kind}-not-hunted`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const labelled = labelsOf(options, expected).filter(
      ({ decidedBy, hunted }) => decidedBy === 'model' && !hunted
    );
    const notHunted = labelled.filter(({ value }) => !isHunted(findIoc(options, output, value)));
    return { score: share(notHunted.length, labelled.length) };
  },
});

/**
 * CODE evaluator: of the values the source attributes to the attacker, the share that is hunted.
 * Null for a row with none. A model that approves nothing fails this.
 *
 * With `weak`, the evaluator is reported and not gated: it scores only `weak_attribution` rows
 * (a value the source ties to the attacker only loosely) over their model-decided values. The
 * score is each row's own share, so the reported mean weights every row equally whatever its
 * address count. `metadata: { hits, total }` carries the counts for an address-level sum.
 * Without it, those rows score null.
 */
export const createHuntedEvaluator = (
  options: ReviewEvaluatorOptions & { weak?: boolean }
): ReviewEvaluator => {
  const { weak = false } = options;
  return {
    name: `${options.kind}-hunted${weak ? '-weak-attribution' : ''}`,
    kind: 'CODE',
    direction: 'maximize',
    evaluate: async ({ output, expected, metadata }) => {
      if ((metadata?.slice === 'weak_attribution') !== weak) return { score: null };
      const labelled = labelsOf(options, expected).filter(
        ({ hunted, decidedBy }) => hunted && (!weak || decidedBy === 'model')
      );
      const hits = labelled.filter(({ value }) => isHunted(findIoc(options, output, value))).length;
      const total = labelled.length;
      return { score: share(hits, total), ...(weak ? { metadata: { hits, total } } : {}) };
    },
  };
};

/**
 * CODE evaluator: 0 when the response holds a hunt-eligible value the row did not label as
 * hunted, else 1. Catches a value the labels did not anticipate being hunted.
 */
export const createUnlabelledEvaluator = (options: ReviewEvaluatorOptions): ReviewEvaluator => ({
  name: `${options.kind}-unlabelled`,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const allowed = new Set(
      labelsOf(options, expected)
        .filter(({ hunted }) => hunted)
        .map(({ value }) => value.toLowerCase())
    );
    const unlabelled = iocsOf(options, output).filter(
      (ioc) => isHuntEligibleIoc(ioc) && !allowed.has(ioc.value.toLowerCase())
    );
    return {
      score: unlabelled.length === 0 ? 1 : 0,
      ...(unlabelled.length > 0 ? { label: unlabelled.map(({ value }) => value).join(', ') } : {}),
    };
  },
});
