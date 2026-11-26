/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { WORKFLOWS_EXECUTIONS_IO_DATA_STREAM } from './constants';
import { registerExecutionsIoDataStream } from './executions_io_data_stream';

describe('registerExecutionsIoDataStream', () => {
  it('registers the executions IO data stream', () => {
    const coreSetup = coreMock.createSetup();

    registerExecutionsIoDataStream(coreSetup, '90d');

    expect(coreSetup.dataStreams.registerDataStream).toHaveBeenCalledTimes(1);
    expect(coreSetup.dataStreams.registerDataStream).toHaveBeenCalledWith(
      expect.objectContaining({
        name: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
        template: expect.objectContaining({ lifecycle: { data_retention: '90d' } }),
      })
    );
  });
});
