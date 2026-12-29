/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { huntResultSchema } from './hunt_result';

const baseResult = {
  has_confirmed_hit: true,
  hit_sources: ['tier1'] as Array<'tier1' | 'tier2'>,
  time_range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
  tier1: {
    status: 'environment_hits_found' as const,
    counts: { total_hits: 10, returned_hits: 5, affected_hosts: 2, affected_users: 1 },
    per_index: [{ index: 'logs-endpoint.events.process-default', hit_count: 10, required: true }],
    resolved_iocs: [{ type: 'ip' as const, value: '203.0.113.5' }],
  },
};

describe('huntResultSchema', () => {
  it('accepts a result with per_ioc (including field) and searched_ioc_count', () => {
    const result = huntResultSchema.safeParse({
      ...baseResult,
      tier1: {
        ...baseResult.tier1,
        searched_ioc_count: 3,
        per_ioc: [
          {
            type: 'ip',
            value: '203.0.113.5',
            field: 'destination.ip',
            count: 8,
            host_count: 2,
            user_count: 1,
            first_seen: '2026-01-01T01:00:00.000Z',
            last_seen: '2026-01-01T12:00:00.000Z',
          },
        ],
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tier1.searched_ioc_count).toBe(3);
      expect(result.data.tier1.per_ioc?.[0].field).toBe('destination.ip');
    }
  });

  it('accepts a result without resolved_iocs', () => {
    const { resolved_iocs: _omit, ...tier1WithoutResolved } = baseResult.tier1;
    const result = huntResultSchema.safeParse({
      ...baseResult,
      tier1: {
        ...tier1WithoutResolved,
        searched_ioc_count: 1,
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tier1.resolved_iocs).toBeUndefined();
    }
  });

  it('rejects per_ioc with more than 30 entries', () => {
    const result = huntResultSchema.safeParse({
      ...baseResult,
      tier1: {
        ...baseResult.tier1,
        counts: { ...baseResult.tier1.counts, total_hits: 100 },
        per_index: [
          { index: 'logs-endpoint.events.process-default', hit_count: 100, required: true },
        ],
        per_ioc: Array.from({ length: 31 }, (_, i) => ({
          type: 'ip' as const,
          value: `203.0.113.${i}`,
          field: 'destination.ip',
          count: 1,
        })),
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects per_ioc[].count greater than total_hits', () => {
    const result = huntResultSchema.safeParse({
      ...baseResult,
      tier1: {
        ...baseResult.tier1,
        per_ioc: [
          {
            type: 'ip',
            value: '203.0.113.5',
            field: 'destination.ip',
            count: 11,
          },
        ],
      },
    });

    expect(result.success).toBe(false);
  });

  it('accepts per_ioc[].count equal to total_hits', () => {
    const result = huntResultSchema.safeParse({
      ...baseResult,
      tier1: {
        ...baseResult.tier1,
        per_ioc: [
          {
            type: 'ip',
            value: '203.0.113.5',
            field: 'destination.ip',
            count: 10,
          },
        ],
      },
    });

    expect(result.success).toBe(true);
  });

  describe("a behavior's unlinked_match", () => {
    const unlinkedHit = (id: string) => ({
      id,
      index: 'logs-endpoint.events.process-default',
      host: 'build-host',
      fields: { 'process.name': 'schtasks.exe' },
    });
    const withUnlinkedMatch = (unlinkedMatch: unknown) => ({
      ...baseResult,
      tier2: {
        status: 'behaviors_proposed' as const,
        behaviors: [
          {
            technique_id: 'T1053.005',
            tactic_ids: ['TA0003'],
            confidence: 0.8,
            title: 'Hunt: Scheduled Task (T1053.005)',
            execution: {
              executed: true,
              row_count: 2,
              hit: false,
              inconclusive_reason: 'unlinked_to_report' as const,
            },
            unlinked_match: unlinkedMatch,
          },
        ],
      },
    });

    it('keeps the hosts, users and rows of a match', () => {
      const unlinkedMatch = {
        hosts: ['build-host', 'web-host'],
        users: ['svc-deploy'],
        hits: [unlinkedHit('doc-1'), unlinkedHit('doc-2')],
      };
      const result = huntResultSchema.parse(withUnlinkedMatch(unlinkedMatch));

      expect(result.tier2?.behaviors[0].unlinked_match).toEqual(unlinkedMatch);
    });

    it('keeps an inconclusive_reason this build does not name, so a later reason does not drop the finding', () => {
      const result = huntResultSchema.safeParse(
        withUnlinkedMatch({
          hosts: ['build-host'],
          hits: [unlinkedHit('doc-1')],
        })
      );
      expect(result.success).toBe(true);

      const withFutureReason = huntResultSchema.safeParse({
        ...withUnlinkedMatch({ hosts: ['build-host'] }),
        tier2: {
          status: 'behaviors_proposed' as const,
          behaviors: [
            {
              technique_id: 'T1053.005',
              tactic_ids: ['TA0003'],
              confidence: 0.8,
              title: 'Hunt: Scheduled Task (T1053.005)',
              execution: {
                executed: true,
                row_count: 2,
                hit: false,
                inconclusive_reason: 'future_reason_not_in_this_build',
              },
            },
          ],
        },
      });
      expect(withFutureReason.success).toBe(true);
      if (withFutureReason.success) {
        expect(withFutureReason.data.tier2?.behaviors[0].execution?.inconclusive_reason).toBe(
          'future_reason_not_in_this_build'
        );
      }
    });

    it.each([
      ['a host name over 512 characters', { hosts: ['h'.repeat(513)] }],
      ['a user name over 512 characters', { users: ['u'.repeat(513)] }],
      ['an empty host name', { hosts: [''] }],
      ['more than 20 hosts', { hosts: Array.from({ length: 21 }, (_, i) => `host-${i}`) }],
      ['more than 20 users', { users: Array.from({ length: 21 }, (_, i) => `user-${i}`) }],
      [
        'more than 10 rows',
        { hits: Array.from({ length: 11 }, (_, i) => unlinkedHit(`doc-${i}`)) },
      ],
    ])('rejects %s', (_label, unlinkedMatch) => {
      expect(huntResultSchema.safeParse(withUnlinkedMatch(unlinkedMatch)).success).toBe(false);
    });
  });
});
