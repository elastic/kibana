/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sloDefinitionResponseSchema } from '@kbn/slo-schema';
import { Duration } from '../../../domain/models';
import { createSLO } from '../../../services/fixtures/slo';
import { createSloClientMock, createSloToolDeps, createToolHandlerContext } from '../test_helpers';
import { createSloUpdateTool } from './tool';

describe('SLO update tool', () => {
  it('updates only the given fields of the SLO', async () => {
    const sloClient = createSloClientMock();
    const updated = sloDefinitionResponseSchema.encode(
      createSLO({ id: 'my-slo-id', name: 'new name' })
    );
    sloClient.update.mockResolvedValue(updated);
    const tool = createSloUpdateTool(createSloToolDeps(sloClient));

    const result = await tool.handler(
      { id: 'my-slo-id', changes: { name: 'new name' } },
      createToolHandlerContext()
    );

    expect(sloClient.update).toHaveBeenCalledWith('my-slo-id', { name: 'new name' });
    expect(result).toMatchObject({ results: [{ type: 'other', data: updated }] });
  });

  it('decodes the time window after Agent Builder parsed the params twice', async () => {
    const sloClient = createSloClientMock();
    const tool = createSloUpdateTool(createSloToolDeps(sloClient));
    const input = { id: 'my-slo-id', changes: { timeWindow: { duration: '7d', type: 'rolling' } } };

    await tool.handler(tool.schema.parse(tool.schema.parse(input)), createToolHandlerContext());

    expect(sloClient.update).toHaveBeenCalledWith('my-slo-id', {
      timeWindow: { duration: Duration.fromString('7d'), type: 'rolling' },
    });
  });

  it('rejects params without a field to change', () => {
    const tool = createSloUpdateTool(createSloToolDeps(createSloClientMock()));

    expect(tool.schema.safeParse({ id: 'my-slo-id', changes: {} }).success).toBe(false);
  });

  it('asks the user to confirm with the changed fields', async () => {
    const tool = createSloUpdateTool(createSloToolDeps(createSloClientMock()));

    expect(tool.confirmation?.askUser).toBe('always');
    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: { id: 'my-slo-id', changes: { name: 'new name', tags: ['prod'] } },
      context: createToolHandlerContext(),
    });

    expect(confirmation).toMatchObject({
      message: 'Update the name, tags of the SLO "my\\-slo\\-id"?',
    });
  });

  it('builds the confirmation from params that are not validated yet', async () => {
    const tool = createSloUpdateTool(createSloToolDeps(createSloClientMock()));
    const toolParams = { id: 'my-slo-id' } as ReturnType<typeof tool.schema.parse>;

    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams,
      context: createToolHandlerContext(),
    });

    expect(confirmation).toMatchObject({
      message: 'Update the  of the SLO "my\\-slo\\-id"?',
    });
  });

  it('names the SLO and warns that changing the objective resets its data', async () => {
    const sloClient = createSloClientMock();
    sloClient.getDefinition.mockResolvedValue(
      sloDefinitionResponseSchema.encode(createSLO({ id: 'my-slo-id', name: 'Checkout' }))
    );
    const tool = createSloUpdateTool(createSloToolDeps(sloClient));

    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: { id: 'my-slo-id', changes: { objective: { target: 0.995 } } },
      context: createToolHandlerContext(),
    });

    expect(confirmation?.message).toBe(
      'Update the objective of the SLO "Checkout" (my\\-slo\\-id)? This change resets the SLO: its SLI and summary data are deleted and recomputed from the source data.'
    );
  });
});
