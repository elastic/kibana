/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReviewIocsExample, ReviewIocsResponse, ReviewedIoc } from '../types';
import {
  createEmailHuntedEvaluator,
  createEmailNotHuntedEvaluator,
  createEmailReviewedEvaluator,
  createEmailUnlabelledEvaluator,
  createIpHuntedEvaluator,
  createIpHuntedWeakAttributionEvaluator,
  createIpNotHuntedEvaluator,
  createIpReviewedEvaluator,
  createIpUnlabelledEvaluator,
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

const run = async (
  evaluator: ReturnType<typeof createEmailHuntedEvaluator>,
  output: ReviewIocsResponse,
  emails: NonNullable<ReviewIocsExample['output']>['emails']
) =>
  evaluator.evaluate({
    input: undefined,
    metadata: undefined,
    output,
    expected: { emails },
  });

describe('createEmailHuntedEvaluator', () => {
  const evaluator = createEmailHuntedEvaluator();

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

describe('createEmailNotHuntedEvaluator', () => {
  const evaluator = createEmailNotHuntedEvaluator();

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

describe('createEmailReviewedEvaluator', () => {
  const evaluator = createEmailReviewedEvaluator();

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

describe('createEmailUnlabelledEvaluator', () => {
  const evaluator = createEmailUnlabelledEvaluator();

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
  const ip = (value: string, overrides: Partial<ReviewedIoc> = {}): ReviewedIoc => ({
    type: value.includes('/') ? 'cidr' : 'ip',
    value,
    tier: 'uncertain',
    tier_basis: 'semantic_indicator:version_wording',
    ...overrides,
  });
  const rejectedIp = (value: string): ReviewedIoc =>
    ip(value, { tier: 'reference', tier_basis: 'semantic_reference' });

  const runIp = async (
    evaluator: ReturnType<typeof createIpHuntedEvaluator>,
    output: ReviewIocsResponse,
    ips: NonNullable<ReviewIocsExample['output']>['ips'],
    metadata?: ReviewIocsExample['metadata']
  ) =>
    evaluator.evaluate({
      input: undefined,
      metadata,
      output,
      expected: { ips },
    });

  const WEAK = { Title: 'weak', source: 'authored', slice: 'weak_attribution' } as const;

  describe('createIpNotHuntedEvaluator', () => {
    const evaluator = createIpNotHuntedEvaluator();

    it('scores ip and cidr values the model rejected', async () => {
      const result = await runIp(evaluator, { iocs: [rejectedIp('3.0.4.2'), ip('2.1.0.3/4')] }, [
        { value: '3.0.4.2', hunted: false, decidedBy: 'model' },
        { value: '2.1.0.3/4', hunted: false, decidedBy: 'model' },
      ]);
      expect(result.score).toBe(0.5);
    });

    it('ignores an email row', async () => {
      const result = await run(evaluator, { iocs: [] }, [
        { value: 'a@vendor.com', hunted: false, decidedBy: 'model' },
      ]);
      expect(result.score).toBeNull();
    });
  });

  describe('createIpHuntedEvaluator', () => {
    const evaluator = createIpHuntedEvaluator();

    it('scores the share of attacker addresses that are hunted', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4'), rejectedIp('45.9.148.108')] },
        [
          { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
          { value: '45.9.148.108', hunted: true, decidedBy: 'model' },
        ]
      );
      expect(result.score).toBe(0.5);
    });

    it('is null for a weak_attribution row', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4')] },
        [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }],
        WEAK
      );
      expect(result.score).toBeNull();
    });
  });

  describe('createIpUnlabelledEvaluator', () => {
    const evaluator = createIpUnlabelledEvaluator();

    it('is 0 when a hunt-eligible ip was not labelled hunted', async () => {
      const result = await runIp(evaluator, { iocs: [ip('3.0.4.2')] }, [
        { value: '3.0.4.2', hunted: false, decidedBy: 'model' },
      ]);
      expect(result.score).toBe(0);
      expect(result.label).toBe('3.0.4.2');
    });

    it('is 1 when every hunt-eligible ip is labelled hunted', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4'), rejectedIp('3.0.4.2')] },
        [
          { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
          { value: '3.0.4.2', hunted: false, decidedBy: 'model' },
        ]
      );
      expect(result.score).toBe(1);
    });
  });

  describe('createIpReviewedEvaluator', () => {
    const evaluator = createIpReviewedEvaluator();

    it('fails a suspect the pipeline deferred', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('3.0.4.2', { deferred_unreviewed: true })] },
        [{ value: '3.0.4.2', hunted: false, decidedBy: 'model' }]
      );
      expect(result.score).toBe(0);
      expect(result.label).toBe('3.0.4.2');
    });

    it('is null for a row with only rule-decided values', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4', { tier_basis: 'ioc_section' })] },
        [{ value: '185.220.101.4', hunted: true, decidedBy: 'rule' }]
      );
      expect(result.score).toBeNull();
    });
  });

  describe('createIpHuntedWeakAttributionEvaluator', () => {
    const evaluator = createIpHuntedWeakAttributionEvaluator();

    it('returns the counts beside the score for a weak_attribution row, model-decided values only', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4'), rejectedIp('45.9.148.108'), ip('91.92.93.94')] },
        [
          { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
          { value: '45.9.148.108', hunted: true, decidedBy: 'model' },
          { value: '91.92.93.94', hunted: true, decidedBy: 'rule' },
        ],
        WEAK
      );
      expect(result.score).toBe(0.5);
      expect(result.metadata).toEqual({ hits: 1, total: 2 });
    });

    it('is null for any other row', async () => {
      const result = await runIp(
        evaluator,
        { iocs: [ip('185.220.101.4')] },
        [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }],
        { Title: 'x', source: 'authored' }
      );
      expect(result.score).toBeNull();
      expect(result.metadata).toBeUndefined();
    });
  });
});
