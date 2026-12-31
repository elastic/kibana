/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import { buildProcessResultFieldsShape } from './process_target';
import {
  RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES,
  RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES,
  RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES,
  RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS,
} from './constants';
import {
  buildResponseActionStepCommonInputSchema,
  buildResponseActionStepOutputSchemaWithResultFields,
  responseActionStepOutputSchema,
  waitTimeoutErrorMessage,
} from './schemas';

const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => `id-${i}`);

describe('response action step schemas', () => {
  describe('buildResponseActionStepCommonInputSchema', () => {
    const confirm = buildResponseActionStepCommonInputSchema('confirm');
    const retrieve = buildResponseActionStepCommonInputSchema('retrieve');

    it('should accept minimal valid input', () => {
      expect(confirm.safeParse({ endpoint_ids: ['abc'] }).success).toBe(true);
    });

    it('should enforce endpoint id bounds', () => {
      expect(confirm.safeParse({ endpoint_ids: [] }).success).toBe(false);
      expect(confirm.safeParse({ endpoint_ids: ids(250) }).success).toBe(true);
      expect(confirm.safeParse({ endpoint_ids: ids(251) }).success).toBe(false);
      const single = buildResponseActionStepCommonInputSchema('confirm', { maxEndpointIds: 1 });
      expect(single.safeParse({ endpoint_ids: ['a'] }).success).toBe(true);
      expect(single.safeParse({ endpoint_ids: ['a', 'b'] }).success).toBe(false);
      expect(single.shape.endpoint_ids.description).toContain('Exactly one ID');
      expect(confirm.safeParse({ endpoint_ids: ['a'.repeat(256)] }).success).toBe(true);
      expect(confirm.safeParse({ endpoint_ids: ['a'.repeat(257)] }).success).toBe(false);
    });

    it('should enforce alert, case and comment bounds', () => {
      const base = { endpoint_ids: ['a'] };
      expect(confirm.safeParse({ ...base, alert_ids: [] }).success).toBe(false);
      expect(confirm.safeParse({ ...base, case_ids: [] }).success).toBe(false);
      expect(confirm.safeParse({ ...base, alert_ids: ids(50) }).success).toBe(true);
      expect(confirm.safeParse({ ...base, alert_ids: ids(51) }).success).toBe(false);
      expect(confirm.safeParse({ ...base, case_ids: ids(50) }).success).toBe(true);
      expect(confirm.safeParse({ ...base, case_ids: ids(51) }).success).toBe(false);
      expect(confirm.safeParse({ ...base, comment: 'c'.repeat(30000) }).success).toBe(true);
      expect(confirm.safeParse({ ...base, comment: 'c'.repeat(30001) }).success).toBe(false);
    });

    it('should reject whitespace-only ids', () => {
      expect(confirm.safeParse({ endpoint_ids: [' '] }).success).toBe(false);
      expect(confirm.safeParse({ endpoint_ids: ['a', '\t'] }).success).toBe(false);
      expect(confirm.safeParse({ endpoint_ids: ['a'], alert_ids: ['  '] }).success).toBe(false);
      expect(confirm.safeParse({ endpoint_ids: ['a'], case_ids: [' '] }).success).toBe(false);
    });

    it('should accept any agent_type string', () => {
      expect(confirm.safeParse({ endpoint_ids: ['a'], agent_type: 'sentinel_one' }).success).toBe(
        true
      );
    });

    it('should describe every field in at most 120 characters and have no timeout key', () => {
      [confirm, retrieve].forEach((schema) => {
        const entries = Object.entries(schema.shape);
        expect(entries.map(([key]) => key)).toEqual([
          'endpoint_ids',
          'agent_type',
          'comment',
          'alert_ids',
          'case_ids',
          'wait_timeout',
        ]);
        entries.forEach(([, field]) => {
          const description = (field as z.ZodType).description;
          expect(description).toEqual(expect.any(String));
          expect(description!.length).toBeLessThanOrEqual(120);
        });
        expect(schema.shape).not.toHaveProperty('timeout');
      });
    });

    describe('wait_timeout', () => {
      const parse = (schema: typeof confirm, wait_timeout: string) =>
        schema.safeParse({ endpoint_ids: ['a'], wait_timeout });

      it('should accept a compound duration', () => {
        expect(parse(confirm, '1m30s').success).toBe(true);
      });

      it('should reject a duration over the confirm cap with the contract message', () => {
        const result = parse(confirm, '2h');
        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.message)).toContain(
          waitTimeoutErrorMessage(3600000)
        );
      });

      it('should allow a longer wait for retrieve', () => {
        expect(parse(retrieve, '2h').success).toBe(true);
        expect(parse(retrieve, '25h').success).toBe(false);
      });

      it.each(['0s', '1m1h', 'soon', '1'.repeat(65)])('should reject %s without throwing', (v) => {
        expect(() => parse(confirm, v)).not.toThrow();
        expect(parse(confirm, v).success).toBe(false);
      });
    });
  });

  describe('responseActionStepOutputSchema', () => {
    const output = {
      status: 'partial',
      action_ids: ['action-1'],
      started_at: '2026-11-30T10:00:00.000Z',
      dropped_endpoint_ids: ['b'],
      results: [
        {
          endpoint_id: 'a',
          agent_type: 'endpoint',
          status: 'success',
          host_name: 'host-a',
          completed_at: '2026-11-30T10:01:00.000Z',
        },
        { endpoint_id: 'b', agent_type: 'endpoint', status: 'dropped' },
      ],
    };

    it('should extend per-host results without changing the common output schema', () => {
      const extended = buildResponseActionStepOutputSchemaWithResultFields(
        buildProcessResultFieldsShape()
      );
      const result = { ...output.results[0], pid: 42, entity_id: 'e-42', command: '/bin/x' };
      const withFields = { ...output, results: [result, output.results[1]] };
      expect(extended.parse(withFields)).toEqual(withFields);
      expect(responseActionStepOutputSchema.parse(withFields).results[0]).toEqual(
        output.results[0]
      );
      expect(extended.safeParse({ ...output, results: [{ ...result, pid: 0 }] }).success).toBe(
        false
      );
      expect(
        extended.safeParse({ ...output, results: Array.from({ length: 251 }, () => result) })
          .success
      ).toBe(false);
    });

    it('should parse a full output', () => {
      expect(responseActionStepOutputSchema.safeParse(output).success).toBe(true);
    });

    it('should accept a timestamp with a numeric offset', () => {
      expect(
        responseActionStepOutputSchema.safeParse({
          ...output,
          started_at: '2026-11-30T10:00:00+01:00',
        }).success
      ).toBe(true);
    });

    it.each(['yesterday', '2026-11-30', '2026-11-30 10:00:00'])(
      'should reject the non-ISO timestamp %s',
      (value) => {
        expect(
          responseActionStepOutputSchema.safeParse({ ...output, started_at: value }).success
        ).toBe(false);
        expect(
          responseActionStepOutputSchema.safeParse({
            ...output,
            results: [{ ...output.results[0], completed_at: value }],
          }).success
        ).toBe(false);
      }
    );

    it('should reject unknown enum values', () => {
      expect(responseActionStepOutputSchema.safeParse({ ...output, status: 'done' }).success).toBe(
        false
      );
      expect(
        responseActionStepOutputSchema.safeParse({ ...output, error_code: 'OTHER' }).success
      ).toBe(false);
    });
  });

  describe('contract constants', () => {
    it('should match the wait limits', () => {
      expect(RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS).toEqual({
        confirm: { defaultMs: 900000, maxMs: 3600000 },
        retrieve: { defaultMs: 1800000, maxMs: 86400000 },
      });
    });

    it('should match the error codes', () => {
      expect(RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES).toEqual([
        'DISPATCH_UNCONFIRMED',
        'ACTION_NOT_VISIBLE',
        'STATUS_UNREADABLE_FORBIDDEN',
        'RESULT_TOO_LARGE',
      ]);
      expect(RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES).toEqual([
        'INVALID_INPUT',
        'REQUEST_REJECTED',
        'UNSUPPORTED_AGENT_TYPE_COMMAND',
        'AGENTS_NOT_IN_SPACE',
        'MISSING_PRIVILEGE',
        'UNSUPPORTED_AGENT_CAPABILITY',
      ]);
      expect(RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES).not.toContain(
        'UNSUPPORTED_AGENT_CAPABILITY'
      );
    });
  });
});
