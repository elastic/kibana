/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLONotFound } from '../../../errors';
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
});
