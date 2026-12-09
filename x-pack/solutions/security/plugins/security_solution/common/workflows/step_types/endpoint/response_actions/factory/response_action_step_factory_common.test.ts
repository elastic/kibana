/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { z } from '@kbn/zod/v4';
import { BaseActionRequestSchema } from '../../../../../api/endpoint/actions/common/base';
import { MAX_COMMENT_LENGTH } from '../../../../../constants';
import { RESPONSE_ACTION_STEP_KINDS } from '../constants';
import {
  buildResponseActionStepCommonInputSchema,
  RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS,
  responseActionStepEndpointResultSchema,
} from '../schemas';
import {
  buildResponseActionStepOutputSchema,
  isResponseActionStepRegistrationAllowed,
  RESPONSE_ACTION_STEPS_PRODUCT_FEATURE,
} from './response_action_step_factory_common';

const ids = (count: number): string[] => Array.from({ length: count }, (_, index) => `id-${index}`);

describe('response_action_step_factory_common', () => {
  describe('isResponseActionStepRegistrationAllowed', () => {
    it.each<[boolean | undefined, boolean]>([
      [true, true],
      [false, false],
      [undefined, false],
    ])(
      'should gate registration for feature=%s as %s',
      (productFeatureEnabled, expected) => {
        expect(isResponseActionStepRegistrationAllowed({ productFeatureEnabled })).toBe(expected);
      }
    );

    it('should gate the family on endpointResponseActions', () => {
      expect(RESPONSE_ACTION_STEPS_PRODUCT_FEATURE).toBe(
        ProductFeatureSecurityKey.endpointResponseActions
      );
    });
  });

  describe('buildResponseActionStepOutputSchema', () => {
    const outputSchema = buildResponseActionStepOutputSchema({
      item_count: z.number().int().min(0).optional(),
    });
    const result = { endpoint_id: 'a', agent_type: 'endpoint', status: 'pending' };
    const fallback = {
      status: 'failed',
      error_code: 'STATUS_UNREADABLE_FORBIDDEN',
      action_ids: ['action-1'],
      started_at: '2026-12-01T00:00:00.000Z',
      dropped_endpoint_ids: [],
      results: [result],
    };

    it('should accept a fallback output without extra result fields', () => {
      expect(outputSchema.parse(fallback)).toEqual(fallback);
    });

    it('should retain a correctly typed extra result field', () => {
      const output = { ...fallback, results: [{ ...result, item_count: 3 }] };
      expect(outputSchema.parse(output)).toEqual(output);
    });

    it('should reject a wrong-typed extra result field', () => {
      const parsed = outputSchema.safeParse({
        ...fallback,
        results: [{ ...result, item_count: '3' }],
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues).toEqual([
        expect.objectContaining({ path: ['results', 0, 'item_count'] }),
      ]);
    });

    it('should make every extra result field optional', () => {
      const requiredSchema = buildResponseActionStepOutputSchema({
        item_count: z.number().int().min(0),
      });
      expect(requiredSchema.parse(fallback)).toEqual(fallback);
    });

    it.each(RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS)(
      'should refuse an extra result field that redefines shared key %s',
      (key) => {
        expect(() => buildResponseActionStepOutputSchema({ [key]: z.string() })).toThrow(key);
      }
    );

    it('should list every shared result key', () => {
      expect([...RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS].sort()).toEqual(
        Object.keys(responseActionStepEndpointResultSchema.shape).sort()
      );
    });

    it('should preserve the shared result count bound', () => {
      expect(
        outputSchema.safeParse({ ...fallback, results: Array(250).fill(result) }).success
      ).toBe(true);
      expect(
        outputSchema.safeParse({ ...fallback, results: Array(251).fill(result) }).success
      ).toBe(false);
    });
  });

  describe('buildResponseActionStepCommonInputSchema boundary parity', () => {
    const routeSchema = schema.object(BaseActionRequestSchema);

    describe.each(RESPONSE_ACTION_STEP_KINDS)('%s', (kind) => {
      const stepSchema = buildResponseActionStepCommonInputSchema(kind);

      it.each([
        { label: '250 endpoint ids', fields: { endpoint_ids: ids(250) }, accepted: true },
        { label: '251 endpoint ids', fields: { endpoint_ids: ids(251) }, accepted: false },
        { label: '50 alert ids', fields: { alert_ids: ids(50) }, accepted: true },
        { label: '51 alert ids', fields: { alert_ids: ids(51) }, accepted: false },
        { label: '50 case ids', fields: { case_ids: ids(50) }, accepted: true },
        { label: '51 case ids', fields: { case_ids: ids(51) }, accepted: false },
        {
          label: 'at-limit comment',
          fields: { comment: 'c'.repeat(MAX_COMMENT_LENGTH) },
          accepted: true,
        },
        {
          label: 'over-limit comment',
          fields: { comment: 'c'.repeat(MAX_COMMENT_LENGTH + 1) },
          accepted: false,
        },
        ...(['endpoint_ids', 'alert_ids', 'case_ids'] as const).flatMap((field) => [
          {
            label: `256 character ${field}`,
            fields: { [field]: ['a'.repeat(256)] },
            accepted: true,
          },
          {
            label: `257 character ${field}`,
            fields: { [field]: ['a'.repeat(257)] },
            accepted: false,
          },
        ]),
        { label: 'empty alert ids', fields: { alert_ids: [] }, accepted: false },
      ])('should match route acceptance for $label', ({ fields, accepted }) => {
        const input = { endpoint_ids: ['a'], ...fields };
        expect(stepSchema.safeParse(input).success).toBe(accepted);
        if (accepted) {
          expect(() => routeSchema.validate(input)).not.toThrow();
        } else {
          expect(() => routeSchema.validate(input)).toThrow();
        }
      });
    });
  });
});
