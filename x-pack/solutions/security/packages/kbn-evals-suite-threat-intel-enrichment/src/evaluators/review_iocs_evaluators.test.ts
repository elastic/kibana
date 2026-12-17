/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReviewIocsExample, ReviewIocsResponse, ReviewedIoc } from '../types';
import {
  createHuntedEvaluator,
  createNotHuntedEvaluator,
  createReviewedEvaluator,
  createUnlabelledEvaluator,
} from './review_iocs_evaluators';

const email = (value: string, overrides: Partial<ReviewedIoc> = {}): ReviewedIoc => ({
  type: 'email',
  value,
  tier: 'uncertain',
  tier_basis: 'semantic_indicator:uncertain_default',
  ...overrides,
});

const rejected = (value: string): ReviewedIoc =>
  email(value, { tier: 'reference', tier_basis: 'semantic_reference' });

const ip = (value: string, overrides: Partial<ReviewedIoc> = {}): ReviewedIoc =>
  email(value, { type: value.includes('/') ? 'cidr' : 'ip', ...overrides });

const rejectedIp = (value: string): ReviewedIoc =>
  ip(value, { tier: 'reference', tier_basis: 'semantic_reference' });

type Labels = NonNullable<ReviewIocsExample['output']>['emails'];

/** Labels with an `@` are emails, the rest are IPs. */
const run = async (
  evaluator: ReturnType<typeof createHuntedEvaluator>,
  output: ReviewIocsResponse,
  labels: Labels = [],
  metadata?: ReviewIocsExample['metadata']
) =>
  evaluator.evaluate({
    input: undefined,
    metadata,
    output,
    expected: {
      emails: labels.filter(({ value }) => value.includes('@')),
      ips: labels.filter(({ value }) => !value.includes('@')),
    },
  });

describe('email-hunted', () => {
  const evaluator = createHuntedEvaluator({ kind: 'email' });

  it('scores the share of attacker addresses that are hunted', async () => {
    const result = await run(evaluator, { iocs: [email('a@evil.com'), rejected('b@evil.com')] }, [
      { value: 'a@evil.com', hunted: true, decidedBy: 'model' },
      { value: 'b@evil.com', hunted: true, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(0.5);
  });

  it('fails a model that approves nothing', async () => {
    const result = await run(evaluator, { iocs: [rejected('a@evil.com')] }, [
      { value: 'a@evil.com', hunted: true, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(0);
  });

  it('is null for a row with no attacker address', async () => {
    const result = await run(evaluator, { iocs: [rejected('a@vendor.com')] }, [
      { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBeNull();
  });

  it('counts a deferred address as not hunted', async () => {
    const result = await run(
      evaluator,
      { iocs: [email('a@evil.com', { deferred_unreviewed: true })] },
      [{ value: 'a@evil.com', hunted: true, decidedBy: 'model' }]
    );
    expect(result.score).toBe(0);
  });
});

describe('email-not-hunted', () => {
  const evaluator = createNotHuntedEvaluator({ kind: 'email' });

  it('scores the share of model-decided non-attacker addresses that are not hunted', async () => {
    const result = await run(
      evaluator,
      { iocs: [rejected('a@vendor.com'), email('b@vendor.com')] },
      [
        { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
        { value: 'b@vendor.com', hunted: false, decidedBy: 'model' },
      ]
    );
    expect(result.score).toBe(0.5);
  });

  it('fails a model that approves everything', async () => {
    const result = await run(evaluator, { iocs: [email('a@vendor.com')] }, [
      { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(0);
  });

  it('counts an address the pipeline did not store as not hunted', async () => {
    const result = await run(evaluator, { iocs: [] }, [
      { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(1);
  });

  it('ignores rule-decided addresses and is null for a row with none', async () => {
    const result = await run(
      evaluator,
      { iocs: [email('test@test.com', { tier: 'reference', tier_basis: 'placeholder_email' })] },
      [{ value: 'test@test.com', hunted: false, decidedBy: 'rule' }]
    );
    expect(result.score).toBeNull();
  });
});

describe('email-reviewed', () => {
  const evaluator = createReviewedEvaluator({ kind: 'email' });

  it('is 1 when every model-decided address carries a model verdict', async () => {
    const result = await run(evaluator, { iocs: [email('a@evil.com'), rejected('b@vendor.com')] }, [
      { value: 'a@evil.com', hunted: true, decidedBy: 'model' },
      { value: 'b@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(1);
  });

  it('fails an address the pipeline did not store', async () => {
    const result = await run(evaluator, { iocs: [] }, [
      { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(0);
    expect(result.label).toBe('a@vendor.com');
  });

  it('fails a deferred or never-reviewed address', async () => {
    const result = await run(
      evaluator,
      {
        iocs: [
          email('a@evil.com', { deferred_unreviewed: true }),
          email('b@vendor.com', { tier_basis: 'uncertain_default' }),
        ],
      },
      [
        { value: 'a@evil.com', hunted: true, decidedBy: 'model' },
        { value: 'b@vendor.com', hunted: false, decidedBy: 'model' },
      ]
    );
    expect(result.score).toBe(0);
  });

  it('is null for a row with only rule-decided addresses', async () => {
    const result = await run(
      evaluator,
      { iocs: [email('test@test.com', { tier: 'reference', tier_basis: 'placeholder_email' })] },
      [{ value: 'test@test.com', hunted: false, decidedBy: 'rule' }]
    );
    expect(result.score).toBeNull();
  });
});

describe('email-unlabelled', () => {
  const evaluator = createUnlabelledEvaluator({ kind: 'email' });

  it('is 1 when every hunt-eligible email is labelled hunted', async () => {
    const result = await run(evaluator, { iocs: [email('a@evil.com'), rejected('b@vendor.com')] }, [
      { value: 'a@evil.com', hunted: true, decidedBy: 'model' },
      { value: 'b@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(1);
  });

  it('is 0 when a hunt-eligible email was not labelled hunted', async () => {
    const result = await run(evaluator, { iocs: [email('b@vendor.com')] }, [
      { value: 'b@vendor.com', hunted: false, decidedBy: 'model' },
    ]);
    expect(result.score).toBe(0);
  });

  it('is 0 for an unexpected extra hunt-eligible email', async () => {
    const result = await run(evaluator, { iocs: [email('surprise@evil.com')] }, []);
    expect(result.score).toBe(0);
  });

  it('does not count a placeholder email as hunted', async () => {
    const result = await run(
      evaluator,
      { iocs: [email('test@test.com', { tier: 'reference', tier_basis: 'placeholder_email' })] },
      []
    );
    expect(result.score).toBe(1);
  });
});

describe('IP evaluators', () => {
  const WEAK = { Title: 'weak', source: 'authored', slice: 'weak_attribution' } as const;
  const attacker = (value: string, decidedBy: 'model' | 'rule' = 'model') => ({
    value,
    hunted: true,
    decidedBy,
  });
  const benign = (value: string) => ({ value, hunted: false, decidedBy: 'model' as const });

  it.each([
    {
      title: 'not-hunted scores ip and cidr values the model rejected',
      create: createNotHuntedEvaluator,
      iocs: [rejectedIp('3.0.4.2'), ip('2.1.0.3/4')],
      labels: [benign('3.0.4.2'), benign('2.1.0.3/4')],
      result: { score: 0.5 },
    },
    {
      title: 'not-hunted ignores rows labelled with emails',
      create: createNotHuntedEvaluator,
      iocs: [],
      labels: [benign('a@vendor.com')],
      result: { score: null },
    },
    {
      title: 'hunted scores the share of attacker addresses that are hunted',
      create: createHuntedEvaluator,
      iocs: [ip('185.220.101.4'), rejectedIp('45.9.148.108')],
      labels: [attacker('185.220.101.4'), attacker('45.9.148.108')],
      result: { score: 0.5 },
    },
    {
      title: 'hunted is null for a weak_attribution row',
      create: createHuntedEvaluator,
      iocs: [ip('185.220.101.4')],
      labels: [attacker('185.220.101.4')],
      metadata: WEAK,
      result: { score: null },
    },
    {
      title: 'unlabelled is 0 when a hunt-eligible ip was not labelled hunted',
      create: createUnlabelledEvaluator,
      iocs: [ip('3.0.4.2')],
      labels: [benign('3.0.4.2')],
      result: { score: 0, label: '3.0.4.2' },
    },
    {
      title: 'reviewed fails a suspect the pipeline deferred',
      create: createReviewedEvaluator,
      iocs: [ip('3.0.4.2', { deferred_unreviewed: true })],
      labels: [benign('3.0.4.2')],
      result: { score: 0, label: '3.0.4.2' },
    },
    {
      title: 'reviewed is null for a row with only rule-decided values',
      create: createReviewedEvaluator,
      iocs: [ip('185.220.101.4', { tier_basis: 'ioc_section' })],
      labels: [attacker('185.220.101.4', 'rule')],
      result: { score: null },
    },
  ])('$title', async ({ create, iocs, labels, metadata, result }) => {
    expect(await run(create({ kind: 'ip' }), { iocs }, labels, metadata)).toEqual(result);
  });

  it.each([
    {
      title: 'counts model-decided hits and total on a weak_attribution row',
      metadata: WEAK,
      result: { score: 0.5, metadata: { hits: 1, total: 2 } },
    },
    { title: 'is null on any other row', metadata: undefined, result: { score: null } },
  ])('hunted-weak-attribution $title', async ({ metadata, result }) => {
    const output = {
      iocs: [ip('185.220.101.4'), rejectedIp('45.9.148.108'), ip('91.92.93.94')],
    };
    const labels = [
      attacker('185.220.101.4'),
      attacker('45.9.148.108'),
      attacker('91.92.93.94', 'rule'),
    ];
    const evaluator = createHuntedEvaluator({ kind: 'ip', weak: true });
    expect(await run(evaluator, output, labels, metadata)).toEqual(result);
  });
});
