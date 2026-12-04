/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sloDefinitionResponseSchema } from '@kbn/slo-schema';
import { SLONotFound } from '../../../errors';
import { createSLO } from '../../../services/fixtures/slo';
import { createSloClientMock, createSloToolDeps, createToolHandlerContext } from '../test_helpers';
import { createSloDefinitionGetTool } from './tool';

describe('SLO definition get tool', () => {
  it('returns the SLO definition', async () => {
    const sloClient = createSloClientMock();
    const slo = sloDefinitionResponseSchema.encode(createSLO({ id: 'my-slo-id' }));
    sloClient.getDefinition.mockResolvedValue(slo);
    const tool = createSloDefinitionGetTool(createSloToolDeps(sloClient));

    const result = await tool.handler({ id: 'my-slo-id' }, createToolHandlerContext());

    expect(sloClient.getDefinition).toHaveBeenCalledWith('my-slo-id');
    expect(result).toMatchObject({ results: [{ type: 'other', data: slo }] });
  });

  it('returns a not-found error for an unknown SLO', async () => {
    const sloClient = createSloClientMock();
    sloClient.getDefinition.mockRejectedValue(new SLONotFound('SLO [missing-id] not found'));
    const tool = createSloDefinitionGetTool(createSloToolDeps(sloClient));

    const result = await tool.handler({ id: 'missing-id' }, createToolHandlerContext());

    expect(result).toMatchObject({
      results: [
        {
          type: 'error',
          data: { message: 'Failed to get SLO definition: SLO [missing-id] not found' },
        },
      ],
    });
  });
});
