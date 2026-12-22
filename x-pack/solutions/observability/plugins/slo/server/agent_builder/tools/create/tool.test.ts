/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLOParamsSchema } from '@kbn/slo-schema';
import { SecurityException } from '../../../errors';
import { createSloClientMock, createSloToolDeps, createToolHandlerContext } from '../test_helpers';
import { createSloCreateTool } from './tool';

const input = {
  name: 'checkout availability',
  description: 'Checkout requests that succeed',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'logs-*',
      good: 'http.response.status_code < 500',
      total: 'service.name: checkout',
      timestampField: '@timestamp',
    },
  },
  timeWindow: { duration: '30d', type: 'rolling' },
  budgetingMethod: 'occurrences',
  objective: { target: 0.99 },
};

describe('SLO create tool', () => {
  it('accepts a valid SLO definition and rejects one without an indicator', () => {
    const tool = createSloCreateTool(createSloToolDeps(createSloClientMock()));

    expect(tool.schema.safeParse(input).success).toBe(true);
    expect(tool.schema.safeParse({ ...input, indicator: undefined }).success).toBe(false);
  });

  it('parses its own output, as Agent Builder parses the params twice', () => {
    const tool = createSloCreateTool(createSloToolDeps(createSloClientMock()));
    const parsedOnce = tool.schema.parse(input);

    expect(tool.schema.parse(parsedOnce)).toEqual(input);
  });

  it('creates the SLO with the decoded params', async () => {
    const sloClient = createSloClientMock();
    sloClient.create.mockResolvedValue({ id: 'my-slo-id' });
    const tool = createSloCreateTool(createSloToolDeps(sloClient));

    const result = await tool.handler(tool.schema.parse(input), createToolHandlerContext());

    expect(sloClient.create).toHaveBeenCalledWith(createSLOParamsSchema.shape.body.parse(input));
    expect(result).toMatchObject({ results: [{ type: 'other', data: { id: 'my-slo-id' } }] });
  });

  it('returns an error result when the params cannot be decoded', async () => {
    const sloClient = createSloClientMock();
    const tool = createSloCreateTool(createSloToolDeps(sloClient));

    const result = await tool.handler(
      tool.schema.parse({ ...input, timeWindow: { duration: '30x', type: 'rolling' } }),
      createToolHandlerContext()
    );

    expect(sloClient.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      results: [
        {
          type: 'error',
          data: { message: expect.stringContaining('Invalid duration: 30x') },
        },
      ],
    });
  });

  it('returns an error result when the user cannot create SLOs', async () => {
    const sloClient = createSloClientMock();
    sloClient.create.mockRejectedValue(
      new SecurityException('Missing the [slo_write] privilege for SLOs in space [default]')
    );
    const tool = createSloCreateTool(createSloToolDeps(sloClient));

    const result = await tool.handler(tool.schema.parse(input), createToolHandlerContext());

    expect(result).toMatchObject({
      results: [
        {
          type: 'error',
          data: {
            message:
              'Failed to create SLO: Missing the [slo_write] privilege for SLOs in space [default]',
          },
        },
      ],
    });
  });

  it('asks the user to confirm with the SLO name and indicator type', async () => {
    const tool = createSloCreateTool(createSloToolDeps(createSloClientMock()));

    expect(tool.confirmation?.askUser).toBe('always');
    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: tool.schema.parse(input),
      context: createToolHandlerContext(),
    });

    expect(confirmation).toMatchObject({
      title: 'Create SLO',
      message: 'Create the SLO "checkout availability" with a sli\\.kql\\.custom indicator?',
    });
  });

  it('escapes the markdown in the SLO name of the confirmation', async () => {
    const tool = createSloCreateTool(createSloToolDeps(createSloClientMock()));

    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: tool.schema.parse({ ...input, name: '[checkout](https://example.com)' }),
      context: createToolHandlerContext(),
    });

    expect(confirmation?.message).toContain('"\\[checkout\\]\\(https://example\\.com\\)"');
  });

  it('builds the confirmation from params that are not validated yet', async () => {
    const tool = createSloCreateTool(createSloToolDeps(createSloClientMock()));
    const toolParams = { name: 'checkout availability' } as ReturnType<typeof tool.schema.parse>;

    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams,
      context: createToolHandlerContext(),
    });

    expect(confirmation).toMatchObject({
      message: 'Create the SLO "checkout availability" with a  indicator?',
    });
  });
});
