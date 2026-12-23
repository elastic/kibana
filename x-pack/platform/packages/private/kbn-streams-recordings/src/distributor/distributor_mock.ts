/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import type { DistributorRecording } from './recording';

// Port set in the `streams_v2` Scout server config set
export const DISTRIBUTOR_MOCK_PORT = 9100;

/**
 * Starts the strict distributor mock. msw is loaded here and not at the top of the module,
 * because it only ships as ES modules and a Jest integration config cannot parse it. A test that
 * only wants the stats helpers of this package then never loads it.
 */
export const startDistributorMock = async ({
  recording,
  port = DISTRIBUTOR_MOCK_PORT,
}: {
  recording: DistributorRecording;
  port?: number;
}): Promise<Server> => {
  const [{ createServer }, { createDistributorReplayHandlers }] = await Promise.all([
    import('@msw/serve'),
    import('./replay_handlers'),
  ]);
  return createServer(...createDistributorReplayHandlers(recording)).listen(port);
};

export const stopDistributorMock = (server: Server): Promise<void> =>
  new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
