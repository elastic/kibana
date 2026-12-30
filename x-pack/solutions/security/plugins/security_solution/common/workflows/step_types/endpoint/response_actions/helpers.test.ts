/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionDetails } from '../../../../endpoint/types/actions';
import { RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS } from './constants';
import {
  deriveStepStatus,
  InvalidWaitTimeoutError,
  parseWaitTimeoutMs,
  toEndpointResults,
} from './helpers';
import type { ResponseActionStepEndpointStatus } from './constants';
import { responseActionStepEndpointResultSchema } from './schemas';

type Details = Pick<ActionDetails, 'agents' | 'agentState' | 'hosts' | 'agentType'>;

const completedAt = '2026-11-30T10:01:00.000Z';

const buildDetails = (overrides: Partial<Details> = {}): Details => ({
  agents: ['a'],
  agentType: 'endpoint',
  hosts: { a: { name: 'host-a' } },
  agentState: {
    a: {
      isExpired: false,
      isCompleted: true,
      wasSuccessful: true,
      wasCanceled: false,
      errors: undefined,
      completedAt,
    },
  },
  ...overrides,
});

describe('response action step helpers', () => {
  describe('toEndpointResults', () => {
    it('should mark an id missing from agents as dropped', () => {
      expect(toEndpointResults(buildDetails(), ['a', 'b'])).toEqual([
        {
          endpoint_id: 'a',
          agent_type: 'endpoint',
          status: 'success',
          host_name: 'host-a',
          completed_at: completedAt,
        },
        { endpoint_id: 'b', agent_type: 'endpoint', status: 'dropped' },
      ]);
    });

    it('should join agent errors for a failed host', () => {
      const details = buildDetails({
        agentState: {
          a: {
            isExpired: false,
            isCompleted: true,
            wasSuccessful: false,
            wasCanceled: false,
            errors: ['e1', 'e2'],
            completedAt,
          },
        },
      });

      expect(toEndpointResults(details, ['a'])[0]).toMatchObject({
        status: 'failed',
        error: 'e1; e2',
      });
    });

    it('should report pending and canceled hosts', () => {
      const details = buildDetails({
        agents: ['a', 'b'],
        hosts: { a: { name: 'host-a' }, b: { name: 'host-b' } },
        agentState: {
          b: {
            isExpired: false,
            isCompleted: true,
            wasSuccessful: false,
            wasCanceled: true,
            errors: undefined,
            completedAt,
          },
        },
      });

      const [a, b] = toEndpointResults(details, ['a', 'b']);
      expect(a).toEqual({
        endpoint_id: 'a',
        agent_type: 'endpoint',
        status: 'pending',
        host_name: 'host-a',
      });
      expect(a).not.toHaveProperty('completed_at');
      expect(b).toMatchObject({ status: 'canceled', completed_at: completedAt });
    });

    it.each([
      ['2026-11-30T10:00:00.123456Z', '2026-11-30T10:00:00.123456Z'],
      ['2026-11-30T11:00:00+01:00', '2026-11-30T11:00:00+01:00'],
      ['9999-12-31T23:30:00-01:00', '9999-12-31T23:30:00-01:00'],
      ['2026-11-30', '2026-11-30T00:00:00Z'],
      ['2026-11-30T10:00:00', '2026-11-30T10:00:00Z'],
      ['2026-11-30T11:00:00+0100', '2026-11-30T11:00:00+01:00'],
      ['2026-11-30T11:00:00.5-0530', '2026-11-30T11:00:00.5-05:30'],
    ])('should report the completed timestamp %s as %s', (stored, expected) => {
      const [a] = toEndpointResults(
        buildDetails({
          agentState: {
            a: {
              isExpired: false,
              isCompleted: true,
              wasSuccessful: true,
              wasCanceled: false,
              errors: undefined,
              completedAt: stored,
            },
          },
        }),
        ['a']
      );
      expect(a.completed_at).toBe(expected);
      expect(responseActionStepEndpointResultSchema.safeParse(a).success).toBe(true);
    });

    it.each(['not a date', '2026-13-45', 'Mon, 30 Nov 2026 10:00:00 GMT'])(
      'should omit the completed timestamp %s',
      (stored) => {
        const [a] = toEndpointResults(
          buildDetails({
            agentState: {
              a: {
                isExpired: false,
                isCompleted: true,
                wasSuccessful: true,
                wasCanceled: false,
                errors: undefined,
                completedAt: stored,
              },
            },
          }),
          ['a']
        );
        expect(a).toMatchObject({ status: 'success' });
        expect(a).not.toHaveProperty('completed_at');
      }
    );

    it('should treat an incomplete agent state as pending', () => {
      const details = buildDetails({
        agentState: {
          a: {
            isExpired: false,
            isCompleted: false,
            wasSuccessful: false,
            wasCanceled: false,
            errors: undefined,
            completedAt: undefined,
          },
        },
      });

      expect(toEndpointResults(details, ['a'])[0].status).toBe('pending');
    });

    it('should cut long errors to 10000 characters and keep the host name', () => {
      const details = buildDetails({
        agentState: {
          a: {
            isExpired: false,
            isCompleted: true,
            wasSuccessful: false,
            wasCanceled: false,
            errors: ['x'.repeat(6000), 'y'.repeat(6000)],
            completedAt,
          },
        },
      });

      const [result] = toEndpointResults(details, ['a']);
      expect(result.host_name).toBe('host-a');
      expect(result.error).toHaveLength(10000);
    });

    it('should leave out error and host_name when unknown and never write undefined keys', () => {
      const details = buildDetails({
        hosts: {},
        agentState: {
          a: {
            isExpired: false,
            isCompleted: true,
            wasSuccessful: false,
            wasCanceled: false,
            errors: [],
            completedAt: undefined,
          },
        },
      });

      const [result] = toEndpointResults(details, ['a']);
      expect(result).toEqual({ endpoint_id: 'a', agent_type: 'endpoint', status: 'failed' });
      expect(Object.keys(result)).not.toContain('error');
    });

    it('should keep order and duplicates of the requested ids', () => {
      expect(toEndpointResults(buildDetails(), ['b', 'a', 'a']).map((r) => r.endpoint_id)).toEqual([
        'b',
        'a',
        'a',
      ]);
    });
  });

  describe('deriveStepStatus', () => {
    const statuses = (...s: ResponseActionStepEndpointStatus[]) => s.map((status) => ({ status }));

    it('should keep polling while a result is pending and the deadline has not passed', () => {
      expect(deriveStepStatus(statuses('success', 'pending'), false)).toBeUndefined();
    });

    it('should return success when all results succeed', () => {
      expect(deriveStepStatus(statuses('success', 'success'), false)).toBe('success');
    });

    it('should return partial with a dropped id', () => {
      expect(deriveStepStatus(statuses('success', 'dropped'), false)).toBe('partial');
    });

    it('should return partial at the deadline', () => {
      expect(deriveStepStatus(statuses('success', 'pending'), true)).toBe('partial');
    });

    it('should return timed_out when a result is still pending at the deadline', () => {
      expect(deriveStepStatus(statuses('failed', 'pending'), true)).toBe('timed_out');
    });

    it('should return failed when nothing succeeded or is pending', () => {
      expect(deriveStepStatus(statuses('failed', 'canceled', 'dropped'), false)).toBe('failed');
    });

    it('should never succeed on empty results', () => {
      expect(deriveStepStatus([], false)).toBe('failed');
      expect(deriveStepStatus([], true)).toBe('failed');
    });
  });

  describe('parseWaitTimeoutMs', () => {
    const limits = RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS.confirm;

    it('should return the default when undefined', () => {
      expect(parseWaitTimeoutMs(undefined, { defaultMs: 900000, maxMs: 3600000 })).toBe(900000);
    });

    it('should parse a compound duration', () => {
      expect(parseWaitTimeoutMs('1m30s', { defaultMs: 900000, maxMs: 3600000 })).toBe(90000);
    });

    it('should throw InvalidWaitTimeoutError over the cap', () => {
      expect.assertions(3);
      try {
        parseWaitTimeoutMs('2h', limits);
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidWaitTimeoutError);
        expect((e as InvalidWaitTimeoutError).code).toBe('INVALID_INPUT');
        expect((e as InvalidWaitTimeoutError).name).toBe('InvalidWaitTimeoutError');
      }
    });

    it.each(['0s', 'abc'])('should throw InvalidWaitTimeoutError for %s', (value) => {
      expect(() => parseWaitTimeoutMs(value, limits)).toThrow(InvalidWaitTimeoutError);
    });
  });
});
