/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeEntityName } from '../../common/ownership';
import { MIN_LIKELY_SCORE, findMatches, likelyMatch, matchPair } from './match';

const likely = (a: string, b: string) =>
  likelyMatch(normalizeEntityName(a), normalizeEntityName(b));

const pairsOf = (names: Record<string, string[]>, options = {}) =>
  findMatches(
    Object.entries(names).map(([id, list]) => ({ id, names: list })),
    options
  );

describe('exact tier', () => {
  it('matches the same service across GitHub, PagerDuty and the data', () => {
    const { exact, likely: maybe } = pairsOf({
      github: ['checkout-api'],
      pagerduty: ['Checkout API (prod)'],
      telemetry: ['prod-checkout-api'],
    });
    expect(exact.map(({ a, b }) => `${a}~${b}`).sort()).toEqual([
      'github~pagerduty',
      'github~telemetry',
      'pagerduty~telemetry',
    ]);
    expect(exact.every(({ tier, score }) => tier === 'exact' && score === 1)).toBe(true);
    expect(maybe).toEqual([]);
  });

  it('matches teams by name and org prefix', () => {
    const { exact } = pairsOf({
      a: ['Platform Billing'],
      b: ['platform-billing'],
      c: ['elastic/platform-billing'],
    });
    expect(exact).toHaveLength(3);
    expect(exact.find(({ a, b }) => a === 'a' && b === 'c')?.reason).toMatch(/org prefix/);
  });

  it('matches on an alias or telemetry name as well as the name', () => {
    const { exact } = pairsOf({
      one: ['payments', 'PagerDuty: Billing Gateway'.replace(/^[^:]*:\s*/, '')],
      two: ['billing-gateway'],
    });
    expect(exact).toEqual([expect.objectContaining({ a: 'one', b: 'two', tier: 'exact' })]);
  });

  it('matches words run together', () => {
    const { exact } = pairsOf({ a: ['check-out'], b: ['checkout'] });
    expect(exact).toHaveLength(1);
  });

  it('never matches on generic names alone', () => {
    const { exact, likely: maybe } = pairsOf({
      a: ['API'],
      b: ['api (prod)'],
      c: ['Web'],
      d: ['web-ui'],
      e: ['Platform'],
      f: ['platform team'],
    });
    expect(exact).toEqual([]);
    expect(maybe).toEqual([]);
  });
});

describe('likely tier', () => {
  const cross = { kind: 'service' as const, crossSource: true };

  it('suggests the same words in another order', () => {
    expect(likely('order search indexer', 'search indexer order team')?.reason).toBe(
      'Same words in another order'
    );
    expect(likely('orders search indexer api', 'orders search indexer')).toBeUndefined();
  });

  it('suggests names that differ by one letter (8 letters or more, same words), not by a digit', () => {
    expect(likely('payments', 'paymants')?.reason).toBe('Names differ by one letter');
    expect(likely('checkout-apis', 'checkout-api')?.reason).toBe('Names differ by one letter');
    expect(likely('payments-v1', 'payments-v2')).toBeUndefined();
    expect(likely('ingest', 'ingests')).toBeUndefined(); // too short
    expect(likely('core', 'kore')).toBeUndefined();
  });

  it('services from different sources: one name plus a qualifier word', () => {
    const match = likelyMatch(
      normalizeEntityName('checkout'),
      normalizeEntityName('checkout-gateway'),
      cross
    );
    expect(match?.reason).toBe('Same name plus "gateway", found in different sources');
    expect(match!.score).toBeGreaterThanOrEqual(MIN_LIKELY_SCORE);
  });

  it('never holds one name in the other within one source, or for teams', () => {
    expect(likely('checkout', 'checkout-gateway')).toBeUndefined();
    expect(
      likelyMatch(normalizeEntityName('checkout'), normalizeEntityName('checkout-gateway'), {
        kind: 'team',
        crossSource: true,
      })
    ).toBeUndefined();
  });

  it('never matches on short words or generic words', () => {
    const near = (a: string, b: string) =>
      likelyMatch(normalizeEntityName(a), normalizeEntityName(b), cross);
    expect(near('ops', 'ops-tools')).toBeUndefined();
    expect(near('cart', 'cart-api')).toBeUndefined(); // "cart" is under 8 letters and one word
    expect(near('web-api', 'web-api-v2')).toBeUndefined();
    expect(near('platform', 'platform-ui')).toBeUndefined();
  });

  it('does not suggest names that are only alike by chance', () => {
    expect(likely('checkout', 'payments')).toBeUndefined();
    expect(likely('authentication', 'authorization')).toBeUndefined();
  });
});

describe("the user's real pairs", () => {
  // [a, a's sources, b, b's sources]
  const notTheSame: Array<[string, string[], string, string[]]> = [
    ['Cloud', ['pagerduty'], 'Cloud UI', ['pagerduty']],
    ['Cloud', ['pagerduty'], 'Emergency-Cloud', ['pagerduty']],
    ['Cloud', ['pagerduty'], 'Cloud Security Posture', ['pagerduty']],
    ['Elasticsearch', ['pagerduty'], 'Elasticsearch Search', ['pagerduty']],
    ['Cloud', ['rootly'], 'Cloud UI', ['pagerduty']],
    ['cloud', ['github'], 'cloud-delivery', ['pagerduty']],
    ['cloud', ['github'], 'cloud-security-posture', ['pagerduty']],
    ['Elasticsearch', ['github'], 'Elasticsearch Search', ['pagerduty']],
    ['billing', ['github'], 'platform-billing', ['pagerduty']],
    ['Checkout', ['pagerduty'], 'checkout-gateway', ['pagerduty']],
  ];

  it.each(notTheSame)('teams: %s (%j) is not %s (%j)', (a, as, b, bs) => {
    expect(
      matchPair({ id: 'a', names: [a], sources: as }, { id: 'b', names: [b], sources: bs }, 'team')
    ).toBeUndefined();
  });

  it.each(notTheSame)('services: %s (%j) is not %s (%j)', (a, as, b, bs) => {
    expect(
      matchPair({ id: 'a', names: [a], sources: as }, { id: 'b', names: [b], sources: bs })
    ).toBeUndefined();
  });

  it('finds no likely pairs among them in a run', () => {
    const entities = notTheSame.flatMap(([a, as, b, bs], i) => [
      { id: `a${i}`, names: [a], sources: as },
      { id: `b${i}`, names: [b], sources: bs },
    ]);
    expect(findMatches(entities, { kind: 'team' }).likely).toEqual([]);
    expect(findMatches(entities, { kind: 'service' }).likely).toEqual([]);
  });

  const theSame: Array<[string, string[], string, string[], 'exact' | 'likely']> = [
    ['Checkout API (prod)', ['pagerduty'], 'checkout-api', ['github'], 'exact'],
    ['Platform Billing', ['pagerduty'], 'platform-billing', ['github'], 'exact'],
    ['inventory', ['github'], 'Inventory Gateway', ['pagerduty'], 'likely'],
    ['payments ledger', ['github'], 'payments-ledger-api', ['pagerduty'], 'likely'],
    ['checkout', ['github'], 'checkout-service-api', ['elasticsearch'], 'likely'],
  ];

  it.each(theSame)('services: %s (%j) may be %s (%j): %s', (a, as, b, bs, tier) => {
    const match = matchPair(
      { id: 'a', names: [a], sources: as },
      { id: 'b', names: [b], sources: bs }
    );
    expect(match?.tier).toBe(tier);
    expect(match!.score).toBeGreaterThanOrEqual(MIN_LIKELY_SCORE);
  });

  it('accepts that some true pairs are left for a person to link', () => {
    // The extra word is a specific word, not a qualifier.
    expect(
      matchPair(
        { id: 'a', names: ['Control Plane Hosted'], sources: ['pagerduty'] },
        { id: 'b', names: ['control-plane-hosted-foundations'], sources: ['github'] }
      )
    ).toBeUndefined();
  });
});

describe('caps and blocking', () => {
  it('keeps the best 5 per record and flags what it left out', () => {
    const names = ['api', 'gateway', 'worker', 'web', 'ui', 'backend', 'frontend', 'server'];
    const entities = [
      { id: 'root', names: ['inventory'], sources: ['github'] },
      ...names.map((word, i) => ({
        id: `n${i}`,
        names: [`inventory-${word}`],
        sources: ['pagerduty'],
      })),
    ];
    const { likely: maybe, truncated } = findMatches(entities);
    expect(maybe.filter(({ a, b }) => a === 'root' || b === 'root')).toHaveLength(5);
    expect(truncated).toBe(true);
  });

  it('caps a run', () => {
    const names: Record<string, string[]> = {};
    for (let i = 0; i < 40; i++) {
      names[`a${i}`] = [`service${i}name`];
      names[`b${i}`] = [`service${i}names`];
    }
    const { likely: maybe, truncated } = pairsOf(names, { maxTotal: 10 });
    expect(maybe).toHaveLength(10);
    expect(truncated).toBe(true);
  });

  it('never pairs what canPair refuses', () => {
    const { exact } = pairsOf(
      { 't:a': ['checkout'], 't:b': ['Checkout'] },
      { canPair: (a: string, b: string) => !(a.startsWith('t:') && b.startsWith('t:')) }
    );
    expect(exact).toEqual([]);
  });

  it('handles 1,500 records quickly', () => {
    const words = [
      'checkout',
      'payments',
      'billing',
      'search',
      'indexer',
      'gateway',
      'orders',
      'inventory',
      'shipping',
      'catalog',
      'identity',
      'session',
      'metrics',
      'alerting',
      'fleet',
      'agent',
      'kibana',
      'beats',
      'ingest',
      'storage',
    ];
    const names: Record<string, string[]> = {};
    for (let i = 0; i < 1500; i++) {
      const a = words[i % words.length];
      const b = words[Math.floor(i / words.length) % words.length];
      const flavour = ['', ' (prod)', '-api', ' Service', '-staging'][i % 5];
      names[`r${i}`] = [`${a}-${b}-${i}${flavour}`, `elastic/${a}-${b}-${i}`];
    }
    const started = Date.now();
    const { likely: maybe } = pairsOf(names);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(maybe.length).toBeLessThanOrEqual(300);
  });
});
