/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { WORKFLOW_EXECUTIONS_DATA_STREAM_DEFINITION } from './workflow_executions';
import { WORKFLOWS_EXECUTIONS_DATA_STREAM } from '../constants';
import { DataStreamEntityLifecycle } from '../data_stream_entity_lifecycle';

describe('WORKFLOW_EXECUTIONS_DATA_STREAM_DEFINITION', () => {
  it('registers version 6 so existing v5 data streams receive the quotaKey mapping', async () => {
    const coreSetup = coreMock.createSetup();
    const lifecycle = new DataStreamEntityLifecycle<{ id: string; createdAt: string }>({
      logger: loggerMock.create(),
      dataRetention: '90d',
      definition: WORKFLOW_EXECUTIONS_DATA_STREAM_DEFINITION,
      dateField: 'createdAt',
      additionalIndexesToQuery: [],
    });

    await lifecycle.initSetup(coreSetup as never);

    expect(WORKFLOW_EXECUTIONS_DATA_STREAM_DEFINITION.version).toBe(6);
    expect(coreSetup.dataStreams.registerDataStream).toHaveBeenCalledTimes(1);
    expect(coreSetup.dataStreams.registerDataStream).toHaveBeenCalledWith(
      expect.objectContaining({
        name: WORKFLOWS_EXECUTIONS_DATA_STREAM,
        version: 6,
        template: expect.objectContaining({
          lifecycle: { data_retention: '90d' },
          mappings: expect.objectContaining({
            properties: expect.objectContaining({
              quotaKey: { type: 'keyword', ignore_above: 1024 },
              effectiveIdentity: {
                type: 'object',
                dynamic: false,
                properties: {
                  type: { type: 'keyword', ignore_above: 1024 },
                  id: { type: 'keyword', ignore_above: 1024 },
                  mode: { type: 'keyword', ignore_above: 1024 },
                  profileUid: { type: 'keyword', ignore_above: 1024 },
                  activationId: { type: 'keyword', ignore_above: 1024 },
                },
              },
            }),
          }),
        }),
      })
    );
  });
});
