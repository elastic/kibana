/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import type { IdentityEvent, IdentitySignal } from '../../../../common/identity';
import { baseSignal, event, member, withData } from './identity_fixtures';
import { resolveIdentity } from './resolve_identity';

const dismissal = { reason: 'expected', deactivated_at: '2026-12-01', values: { 'fp-1': 8 } };

describe('resolveIdentity', () => {
  describe('continue', () => {
    it.each<AlertEpisodeStatus>(['active', 'recovering'])('continues a %s event', (status) => {
      const open = event({ status });

      expect(resolveIdentity({ signal: baseSignal, events: [open], threshold: 4 })).toEqual({
        outcome: 'continue',
        event: open,
        patch: {
          value: 10,
          peak_value: 20,
          threshold: 4,
          last_seen: 1_000,
          evidence_esql: 'FROM logs-new',
        },
        activity: {
          step: 'identity',
          action: 'continued',
          message: `Edge Dependency Failure continues the open event ${open.event_id}.`,
          strategy: 'known_failures',
          signal_group_hash: 'series-1',
          event_id: open.event_id,
        },
      });
    });

    it('raises the peak and moves the latest fields when the bucket is newer', () => {
      const result = resolveIdentity({
        signal: withData({ value: 50, bucket_end: 600 }),
        events: [event()],
        threshold: 4,
      });

      expect(result).toMatchObject({
        outcome: 'continue',
        patch: { value: 50, peak_value: 50, last_seen: 600, threshold: 4 },
      });
    });

    it('takes the latest fields from a bucket at the member last_seen', () => {
      const result = resolveIdentity({
        signal: withData({ value: 7, bucket_end: 500 }),
        events: [event()],
        threshold: 4,
      });

      expect(result).toMatchObject({
        outcome: 'continue',
        patch: {
          value: 7,
          peak_value: 20,
          last_seen: 500,
          threshold: 4,
          evidence_esql: 'FROM logs-new',
        },
      });
    });

    it.each([
      ['raises the peak', 50, 50],
      ['keeps the peak', 3, 20],
    ])('only moves the peak of a bucket older than last_seen: %s', (_name, value, peak) => {
      const result = resolveIdentity({
        signal: withData({ value, bucket_end: 100 }),
        events: [event()],
        threshold: 4,
      });

      expect(result).toHaveProperty('patch', { peak_value: peak, last_seen: 500 });
      expect(result).not.toHaveProperty('patch.value');
      expect(result).not.toHaveProperty('patch.threshold');
      expect(result).not.toHaveProperty('patch.evidence_esql');
    });

    it('lets a supporting signal continue an open event', () => {
      expect(
        resolveIdentity({ signal: withData({ role: 'supporting' }), events: [event()] }).outcome
      ).toBe('continue');
    });

    it('continues the open event, not an inactive one with a later last_seen', () => {
      const open = event({ event_id: 'open', members: [member({ last_seen: 90 })] });
      const closed = event({
        event_id: 'closed',
        status: 'inactive',
        members: [member({ last_seen: 100 })],
      });

      expect(resolveIdentity({ signal: baseSignal, events: [closed, open] })).toMatchObject({
        outcome: 'continue',
        event: { event_id: 'open' },
      });
    });
  });

  describe('new_episode', () => {
    it('reopens an inactive event', () => {
      const closed = event({ status: 'inactive' });

      expect(resolveIdentity({ signal: baseSignal, events: [closed] })).toEqual({
        outcome: 'new_episode',
        event: closed,
        held: false,
      });
    });

    it('holds a dismissed event and carries a copy of the recorded values', () => {
      const dismissed = event({ status: 'inactive', dismissal });
      const result = resolveIdentity({ signal: baseSignal, events: [dismissed] });

      expect(result).toEqual({
        outcome: 'new_episode',
        event: dismissed,
        held: true,
        values: { 'fp-1': 8 },
      });
      expect(result.outcome === 'new_episode' && result.held && result.values).not.toBe(
        dismissal.values
      );
    });

    it('never reopens an inactive event the series moved on from', () => {
      const older = event({
        event_id: 'older',
        status: 'inactive',
        members: [member({ last_seen: 100 })],
      });
      const newer = event({
        event_id: 'newer',
        status: 'inactive',
        members: [member({ last_seen: 300 })],
      });

      expect(resolveIdentity({ signal: baseSignal, events: [older, newer] })).toMatchObject({
        outcome: 'new_episode',
        event: { event_id: 'newer' },
      });
    });
  });

  describe('none', () => {
    it('has no owner when no event holds the series', () => {
      expect(resolveIdentity({ signal: baseSignal, events: [] })).toEqual({
        outcome: 'none',
        reason: 'no_owner',
      });
    });

    it('has no owner when the event holds another series', () => {
      const events = [event({ members: [member({ group_hash: 'series-2' })] })];

      expect(resolveIdentity({ signal: baseSignal, events })).toEqual({
        outcome: 'none',
        reason: 'no_owner',
      });
    });

    it.each<IdentitySignal['status']>(['recovered', 'no_data'])('ignores a %s signal', (status) => {
      expect(resolveIdentity({ signal: { ...baseSignal, status }, events: [event()] })).toEqual({
        outcome: 'none',
        reason: 'not_breached',
      });
    });

    it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY])(
      'ignores a breached signal whose value is %s',
      (value) => {
        expect(resolveIdentity({ signal: withData({ value }), events: [event()] })).toEqual({
          outcome: 'none',
          reason: 'not_breached',
        });
      }
    );

    it('tells a pending owner apart from no owner', () => {
      expect(
        resolveIdentity({ signal: baseSignal, events: [event({ status: 'pending' })] })
      ).toEqual({ outcome: 'none', reason: 'pending_owner' });
    });

    it('does not reopen an inactive event while a pending one holds the series', () => {
      const pending = event({
        event_id: 'pending',
        status: 'pending',
        members: [member({ last_seen: 100 })],
      });
      const closed = event({
        event_id: 'closed',
        status: 'inactive',
        members: [member({ last_seen: 300 })],
      });

      expect(resolveIdentity({ signal: baseSignal, events: [closed, pending] })).toEqual({
        outcome: 'none',
        reason: 'pending_owner',
      });
    });

    it('does not reopen an event whose status is not classified', () => {
      // A status alerting v2 added, that the mapper cast to `AlertEpisodeStatus`.
      const unknown = event({ status: 'snoozed' as IdentityEvent['status'] });

      expect(resolveIdentity({ signal: baseSignal, events: [unknown] })).toEqual({
        outcome: 'none',
        reason: 'unknown_status',
      });
    });

    it('does not reopen an inactive event for a bucket older than its last observation', () => {
      expect(
        resolveIdentity({
          signal: withData({ bucket_end: 400 }),
          events: [event({ status: 'inactive', members: [member({ last_seen: 500 })] })],
        })
      ).toEqual({ outcome: 'none', reason: 'stale_bucket' });
    });

    it('reopens an inactive event for a bucket at its last observation', () => {
      const closed = event({ status: 'inactive', members: [member({ last_seen: 500 })] });

      expect(resolveIdentity({ signal: withData({ bucket_end: 500 }), events: [closed] })).toEqual({
        outcome: 'new_episode',
        event: closed,
        held: false,
      });
    });

    it('does not hold a dismissed event for a stale bucket', () => {
      expect(
        resolveIdentity({
          signal: withData({ bucket_end: 400 }),
          events: [event({ status: 'inactive', dismissal, members: [member({ last_seen: 500 })] })],
        })
      ).toEqual({ outcome: 'none', reason: 'stale_bucket' });
    });

    it('never lets a supporting signal reopen an inactive event', () => {
      expect(
        resolveIdentity({
          signal: withData({ role: 'supporting' }),
          events: [event({ status: 'inactive' })],
        })
      ).toEqual({ outcome: 'none', reason: 'supporting_cannot_reopen' });
    });

    it('lets a supporting signal win over a dismissal', () => {
      expect(
        resolveIdentity({
          signal: withData({ role: 'supporting' }),
          events: [event({ status: 'inactive', dismissal })],
        })
      ).toEqual({ outcome: 'none', reason: 'supporting_cannot_reopen' });
    });
  });
});
