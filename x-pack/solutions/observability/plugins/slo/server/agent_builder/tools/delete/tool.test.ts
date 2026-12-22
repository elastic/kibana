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
import { createSloDeleteTool } from './tool';

describe('SLO delete tool', () => {
  it('deletes the SLO', async () => {
    const sloClient = createSloClientMock();
    sloClient.delete.mockResolvedValue(undefined);
    const tool = createSloDeleteTool(createSloToolDeps(sloClient));

    const result = await tool.handler({ id: 'my-slo-id' }, createToolHandlerContext());

    expect(sloClient.delete).toHaveBeenCalledWith('my-slo-id');
    expect(result).toMatchObject({
      results: [{ type: 'other', data: { deleted: true, id: 'my-slo-id' } }],
    });
  });

  it('returns a not-found error for an unknown SLO', async () => {
    const sloClient = createSloClientMock();
    sloClient.delete.mockRejectedValue(new SLONotFound('SLO [missing-id] not found'));
    const tool = createSloDeleteTool(createSloToolDeps(sloClient));

    const result = await tool.handler({ id: 'missing-id' }, createToolHandlerContext());

    expect(result).toMatchObject({
      results: [
        { type: 'error', data: { message: 'Failed to delete SLO: SLO [missing-id] not found' } },
      ],
    });
  });

  it('always asks the user to confirm', async () => {
    const tool = createSloDeleteTool(createSloToolDeps(createSloClientMock()));

    expect(tool.annotations.destructiveHint).toBe(true);
    expect(tool.confirmation?.askUser).toBe('always');
  });

  it('asks the user to confirm with the SLO name and id', async () => {
    const sloClient = createSloClientMock();
    sloClient.getDefinition.mockResolvedValue(
      sloDefinitionResponseSchema.encode(createSLO({ id: 'my-slo-id', name: 'Checkout' }))
    );
    const tool = createSloDeleteTool(createSloToolDeps(sloClient));

    expect(tool.confirmation?.askUser).toBe('always');
    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: { id: 'my-slo-id' },
      context: createToolHandlerContext(),
    });

    expect(confirmation?.message).toContain('Delete the SLO "Checkout" (my\\-slo\\-id)?');
  });
});
