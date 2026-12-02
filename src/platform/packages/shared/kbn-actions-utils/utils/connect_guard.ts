/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createServer } from 'http';
import type { IncomingMessage, Server } from 'http';
import { connect } from 'net';
import type { Socket } from 'net';
import type { Logger } from '@kbn/logging';

export interface ConnectGuard {
  /** Loopback port the driver sends its `CONNECT` requests to. */
  port: number;
  /** The reason the most recent connection was refused, if any. */
  getLastDenial(): string | undefined;
  close(): Promise<void>;
}

interface ConnectGuardOptions {
  /** Returns the reason a connection to `hostname:port` is not allowed, or undefined when it is. */
  getDenialReason(hostname: string, port: number): string | undefined;
  /** Milliseconds to wait for the target to accept the connection. */
  connectTimeout: number;
  logger: Logger;
}

const LOOPBACK_HOST = '127.0.0.1';
const MAX_TARGET_LENGTH = 300;

// The driver sends `CONNECT host:port` and does not bracket IPv6 literals, so the port is whatever follows the last
// colon.
const parseTarget = (target: string): { hostname: string; port: number } | undefined => {
  if (target.length > MAX_TARGET_LENGTH) return undefined;
  const separator = target.lastIndexOf(':');
  if (separator < 1) return undefined;
  const hostname = target.slice(0, separator).replace(/^\[(.*)\]$/, '$1');
  const port = Number(target.slice(separator + 1));
  if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return { hostname, port };
};

const refuse = (socket: Socket, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
};

/**
 * Starts a loopback-only HTTP `CONNECT` listener to use as a driver's HTTPS proxy, so that every address the driver
 * dials, including ones a server hands back such as Oracle listener redirects, is checked by `getDenialReason` before
 * a socket to it is opened.
 *
 * Trust boundary: the listener has no credential, so any process on the same host that finds its ephemeral port can
 * use it to reach targets that pass `getDenialReason`. The Oracle driver sends a bare `CONNECT` request with no
 * `Proxy-Authorization` header, so a shared secret cannot be added without changing the driver.
 */
export const startConnectGuard = async ({
  getDenialReason,
  connectTimeout,
  logger,
}: ConnectGuardOptions): Promise<ConnectGuard> => {
  let lastDenial: string | undefined;
  const sockets = new Set<Socket>();

  const server: Server = createServer((_req, res) => {
    res.writeHead(405, { Connection: 'close' }).end();
  });

  server.on('connect', (req: IncomingMessage, clientSocket: Socket, head: Buffer) => {
    sockets.add(clientSocket);
    clientSocket.once('close', () => sockets.delete(clientSocket));
    clientSocket.on('error', () => clientSocket.destroy());

    const target = parseTarget(req.url ?? '');
    if (!target) {
      refuse(clientSocket, '400 Bad Request');
      return;
    }

    const denial = getDenialReason(target.hostname, target.port);
    if (denial) {
      lastDenial = denial;
      logger.warn(
        `[connect-guard] Refused connection to ${target.hostname}:${target.port}: ${denial}`
      );
      refuse(clientSocket, '403 Forbidden');
      return;
    }

    const upstream = connect({ host: target.hostname, port: target.port });
    sockets.add(upstream);
    upstream.once('close', () => sockets.delete(upstream));
    let established = false;
    upstream.setTimeout(connectTimeout, () => upstream.destroy(new Error('connect timeout')));
    upstream.on('error', () => {
      if (established) {
        clientSocket.destroy();
      } else {
        refuse(clientSocket, '502 Bad Gateway');
      }
    });
    upstream.once('connect', () => {
      established = true;
      upstream.setTimeout(0);
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    clientSocket.once('close', () => upstream.destroy());
    upstream.once('close', () => clientSocket.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK_HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('The Oracle redirect guard did not get a loopback port');
  }

  return {
    port: address.port,
    getLastDenial: () => lastDenial,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};
