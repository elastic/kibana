/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { parseConfidence, recordConfidence } from './confidence';

const now = new Date('2026-12-08T00:00:00.000Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();

const team = (overrides: Partial<OwnershipTeam> = {}): OwnershipTeam => ({
  slug: 'checkout',
  name: 'Checkout',
  status: 'suggested',
  aliases: [],
  history: [],
  services: [],
  ...overrides,
});

const service = (overrides: Partial<ServiceRecord> = {}): ServiceRecord => ({
  id: 'cart',
  name: 'cart',
  status: 'suggested',
  ...overrides,
});

const observed = (source: string, value: string, days: number) => ({
  observation: { value, source, seen_at: daysAgo(days) },
});

describe('recordConfidence', () => {
  it('fresh, confirmed and seen by several sources is high', () => {
    const result = recordConfidence(
      team({
        status: 'accepted',
        slack_channel: '#checkout',
        accepted: { by: 'ro', via: 'ui', at: daysAgo(3) },
        meta: {
          slack_channel: observed('PagerDuty', '#checkout', 3),
          email: observed('Rootly', 'c@x.io', 5),
        },
        email: 'c@x.io',
      }),
      now
    );
    expect(result.level).toBe('high');
    expect(result.reasons).toEqual(
      expect.arrayContaining(['2 sources agree', 'last seen 3 days ago', 'confirmed by a person'])
    );
  });

  it('confirmed but six months old is low', () => {
    const result = recordConfidence(
      team({
        status: 'accepted',
        slack_channel: '#checkout',
        accepted: { by: 'ro', via: 'ui', at: daysAgo(180) },
        meta: {
          slack_channel: observed('PagerDuty', '#checkout', 180),
          email: observed('Rootly', 'c@x.io', 181),
        },
        email: 'c@x.io',
      }),
      now
    );
    expect(result.level).toBe('low');
  });

  it('ageing never reads high', () => {
    const result = recordConfidence(
      team({
        status: 'accepted',
        slack_channel: '#checkout',
        accepted: { by: 'ro', via: 'ui', at: daysAgo(60) },
        meta: {
          slack_channel: observed('PagerDuty', '#checkout', 60),
          email: observed('Rootly', 'c@x.io', 60),
        },
        email: 'c@x.io',
      }),
      now
    );
    expect(result.level).toBe('medium');
  });

  it('a suggested record from one source is low', () => {
    const result = recordConfidence(team({ source: 'GitHub', last_seen_at: daysAgo(2) }), now);
    expect(result.level).toBe('low');
    expect(result.reasons).toContain('1 source');
  });

  it('a suggested record from two recent sources is medium', () => {
    const result = recordConfidence(
      team({
        source: 'GitHub',
        last_seen_at: daysAgo(2),
        slack_channel: '#c',
        meta: { slack_channel: observed('PagerDuty', '#c', 2) },
      }),
      now
    );
    expect(result.level).toBe('medium');
  });

  it('a service seen in telemetry this week and recent is at least medium', () => {
    const result = recordConfidence(
      service({ source: 'GitHub', seen_in_data: { last_seen: daysAgo(1) } }),
      now
    );
    expect(result.level).toBe('medium');
    expect(result.reasons).toContain('in telemetry');
  });

  it('telemetry older than a week does not count', () => {
    const result = recordConfidence(service({ seen_in_data: { last_seen: daysAgo(20) } }), now);
    expect(result.reasons).not.toContain('in telemetry');
    expect(result.level).toBe('low');
  });

  it('a differing field lowers it', () => {
    const base = {
      status: 'accepted' as const,
      slack_channel: '#checkout',
      accepted: { by: 'ro', via: 'ui' as const, at: daysAgo(3) },
    };
    const agreeing = recordConfidence(
      team({ ...base, meta: { slack_channel: observed('PagerDuty', '#checkout', 3) } }),
      now
    );
    const differing = recordConfidence(
      team({ ...base, meta: { slack_channel: observed('PagerDuty', '#other', 3) } }),
      now
    );
    expect(differing.reasons).toContain('1 field differs');
    expect(['high', 'medium', 'low'].indexOf(differing.level)).toBeGreaterThan(
      ['high', 'medium', 'low'].indexOf(agreeing.level)
    );
  });

  it('a person is not a source, and nothing seen reads never seen', () => {
    const result = recordConfidence(team({ source: 'person' }), now);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['never seen by a source', 'no source has reported it'])
    );
    expect(result.level).toBe('low');
  });

  it('a service with an owner counts as complete', () => {
    const without = recordConfidence(service(), now).reasons;
    const withOwner = recordConfidence(
      service({ owner: { team: 'checkout', name: 'Checkout', status: 'suggested' } }),
      now
    ).reasons;
    expect(without).toContain('no owner');
    expect(withOwner).not.toContain('no owner');
  });
});

describe('parseConfidence', () => {
  it('keeps known levels from a comma list', () => {
    expect(parseConfidence('low,high,nope')).toEqual(['low', 'high']);
    expect(parseConfidence(null)).toEqual([]);
  });
});
