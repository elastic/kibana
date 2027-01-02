/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import * as proxy from 'proxy';

/** Starts the server on a free local port and returns its URL. */
export const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

/** Closes the server and its open connections, if it is listening. */
export const close = async (server: Server | undefined): Promise<void> => {
  if (!server?.listening) {
    return;
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
};

export interface RecordingProxy {
  server: Server;
  /** The full target URL of each plain HTTP request the proxy forwarded. */
  requests: string[];
}

/** An HTTP proxy that records each request it forwards. Pass an https server for an https proxy. */
export const createRecordingProxy = (server: Server = createServer()): RecordingProxy => {
  proxy.createProxy(server);
  const requests: string[] = [];
  server.prependListener('request', (request) => {
    requests.push(request.url ?? '');
  });
  return { server, requests };
};
