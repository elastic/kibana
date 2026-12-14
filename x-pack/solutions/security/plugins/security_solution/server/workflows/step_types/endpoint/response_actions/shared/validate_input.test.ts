/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ExecutionError } from '@kbn/workflows/server';
import { buildResponseActionStepCommonInputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import { validateResponseActionInput } from './validate_input';

const inputSchema = buildResponseActionStepCommonInputSchema('confirm').extend({
  pid: z.string().transform(Number),
});
const options = { inputSchema, kind: 'confirm' as const, stepId: 'test' };
const input = { endpoint_ids: ['a'], pid: '42' };

describe('request parameters seam', () => {
  it('should map parsed data into parameters', () => {
    const toParameters = jest.fn(({ pid }: z.infer<typeof inputSchema>) => ({ pid }));
    expect(validateResponseActionInput(input, { ...options, toParameters })).toMatchObject({
      body: { endpoint_ids: ['a'], agent_type: 'endpoint', parameters: { pid: 42 } },
    });
    expect(toParameters).toHaveBeenCalledWith({ endpoint_ids: ['a'], pid: 42 });
  });

  it('should omit parameters when no mapper is given', () => {
    expect(validateResponseActionInput(input, options)).not.toHaveProperty('body.parameters');
  });

  it.each([
    { ...input, pid: null },
    { ...input, agent_type: 'sentinel_one' },
    { ...input, wait_timeout: '2h' },
  ])('should validate before mapping %p', (invalid) => {
    const toParameters = jest.fn(() => ({ pid: 42 }));
    expect(validateResponseActionInput(invalid, { ...options, toParameters })).toBeInstanceOf(
      ExecutionError
    );
    expect(toParameters).not.toHaveBeenCalled();
  });

  it('should propagate mapper errors before dispatch', () => {
    const error = new Error('mapper failed');
    expect(() =>
      validateResponseActionInput(input, {
        ...options,
        toParameters: () => {
          throw error;
        },
      })
    ).toThrow(error);
  });
});
