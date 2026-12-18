/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import { createServer } from '@msw/serve';
import type { DistributorRecording } from './recording';
import { createDistributorReplayHandlers } from './replay_handlers';

// Port set in the `streams_v2` Scout server config set
export const DISTRIBUTOR_MOCK_PORT = 9100;

export const startDistributorMock = ({
  recording,
  port = DISTRIBUTOR_MOCK_PORT,
}: {
  recording: DistributorRecording;
  port?: number;
}): Server => createServer(...createDistributorReplayHandlers(recording)).listen(port);

export const stopDistributorMock = (server: Server): Promise<void> =>
  new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
