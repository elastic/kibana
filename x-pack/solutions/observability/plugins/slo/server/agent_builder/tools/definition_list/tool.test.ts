/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLO } from '../../../services/fixtures/slo';
import { sloDefinitionResponseSchema } from '@kbn/slo-schema';
import { createSloClientMock, createSloToolDeps, createToolHandlerContext } from '../test_helpers';
import { createSloDefinitionListTool } from './tool';

describe('SLO definition list tool', () => {
  it('lists the SLO definitions with the given filters', async () => {
    const sloClient = createSloClientMock();
    const slo = sloDefinitionResponseSchema.encode(
      createSLO({ id: 'my-slo-id', name: 'checkout latency', tags: ['prod'] })
    );
    sloClient.findDefinitions.mockResolvedValue({
      page: 2,
      perPage: 10,
      total: 11,
      results: [slo],
    });
    const tool = createSloDefinitionListTool(createSloToolDeps(sloClient));

    const result = await tool.handler(
      { search: 'checkout', tags: ['prod', 'eu'], page: 2, perPage: 10 },
      createToolHandlerContext()
    );

    expect(sloClient.findDefinitions).toHaveBeenCalledWith({
      search: 'checkout',
      tags: 'prod,eu',
      page: '2',
      perPage: '10',
    });
    expect(result).toMatchObject({
      results: [
        {
          type: 'other',
          data: {
            page: 2,
            perPage: 10,
            total: 11,
            results: [
              expect.objectContaining({
                id: 'my-slo-id',
                name: 'checkout latency',
                indicatorType: slo.indicator.type,
                tags: ['prod'],
              }),
            ],
          },
        },
      ],
    });
  });

  it('does not filter by tag when the tag list is empty', async () => {
    const sloClient = createSloClientMock();
    sloClient.findDefinitions.mockResolvedValue({ page: 1, perPage: 25, total: 0, results: [] });
    const tool = createSloDefinitionListTool(createSloToolDeps(sloClient));

    await tool.handler({ tags: [] }, createToolHandlerContext());

    expect(sloClient.findDefinitions).toHaveBeenCalledWith({ perPage: '25' });
    expect(tool.schema.safeParse({ tags: [''] }).success).toBe(false);
  });

  it('returns an error result and logs a warning when the client fails unexpectedly', async () => {
    const sloClient = createSloClientMock();
    sloClient.findDefinitions.mockRejectedValue(new Error('boom'));
    const deps = createSloToolDeps(sloClient);
    const tool = createSloDefinitionListTool(deps);

    const result = await tool.handler({}, createToolHandlerContext());

    expect(sloClient.findDefinitions).toHaveBeenCalledWith({ perPage: '25' });
    expect(result).toMatchObject({
      results: [{ type: 'error', data: { message: 'Failed to list SLO definitions: boom' } }],
    });
    expect(deps.logger.warn).toHaveBeenCalledWith('Failed to list SLO definitions: boom');
  });
});
