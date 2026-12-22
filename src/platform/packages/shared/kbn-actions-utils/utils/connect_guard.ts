/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LookupAddress } from 'dns';
import { lookup } from 'dns/promises';
import { createServer, request as httpRequest } from 'http';
import type { IncomingMessage, Server, ServerResponse } from 'http';
import { connect } from 'net';
import type { LookupFunction, Socket } from 'net';
import type { Logger } from '@kbn/logging';

export interface ConnectGuard {
  /** Loopback port the driver sends its `CONNECT` requests to. */
  port: number;
  /** The reason the most recent connection was refused, if any. */
  getLastDenial(): string | undefined;
  /** The most recent failure to reach an allowed target, such as a refused connection or an unknown host. */
  getLastUpstreamError(): (Error & { code?: string }) | undefined;
  close(): Promise<void>;
}

interface ConnectGuardOptions {
  /** Returns the reason a connection to `hostname:port` is not allowed, or undefined when it is. */
  getDenialReason(hostname: string, port: number): string | undefined;
  /**
   * Returns the reason the resolved `address` of an allowed host is not allowed, or undefined when it is. When set,
   * the guard resolves each hostname itself, refuses it if any resolved address is denied, and connects to the
   * address it checked, so the name cannot resolve to something else between the check and the connection.
   */
  getAddressDenialReason?(address: string, port: number): string | undefined;
  /** Called each time a connection is refused, with the target as the client asked for it. */
  onDenial?(hostname: string, port: number, reason: string): void;
  /** Also forwards plain `http:` proxy requests (absolute-URI `GET http://host/...`), not only `CONNECT` tunnels. */
  forwardHttp?: boolean;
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

// Headers that apply to a single hop and so must not be forwarded to the target.
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

interface DialOptions {
  host: string;
  lookup?: LookupFunction;
}

// A lookup that answers with the addresses that were already checked, so that the connection cannot go to an address
// the name resolves to later, and Node can still try each checked address in turn.
const pinnedLookup =
  (addresses: LookupAddress[]): LookupFunction =>
  (_hostname, options, callback) => {
    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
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
  getAddressDenialReason,
  onDenial,
  forwardHttp = false,
  connectTimeout,
  logger,
}: ConnectGuardOptions): Promise<ConnectGuard> => {
  let lastDenial: string | undefined;
  let lastUpstreamError: (Error & { code?: string }) | undefined;
  let closed = false;
  const sockets = new Set<Socket>();

  /**
   * Applies the hostname check, then the resolved-address check when configured. Returns the host to dial: the
   * checked address when addresses are resolved, so no second lookup can change the target.
   */
  const authorize = async (
    hostname: string,
    port: number
  ): Promise<{ dial: DialOptions } | { denial: string } | { error: Error & { code?: string } }> => {
    const denial = getDenialReason(hostname, port);
    if (denial) return { denial };
    if (!getAddressDenialReason) return { dial: { host: hostname } };

    let addresses: LookupAddress[];
    try {
      addresses = await lookup(hostname, { all: true, verbatim: true });
    } catch (err) {
      return { error: err as Error & { code?: string } };
    }
    for (const { address } of addresses) {
      const addressDenial = getAddressDenialReason(address, port);
      if (addressDenial) return { denial: addressDenial };
    }
    return addresses.length > 0
      ? { dial: { host: hostname, lookup: pinnedLookup(addresses) } }
      : { error: Object.assign(new Error(`no address for ${hostname}`), { code: 'ENOTFOUND' }) };
  };

  const recordDenial = (hostname: string, port: number, denial: string) => {
    lastDenial = denial;
    logger.warn(`[connect-guard] Refused connection to ${hostname}:${port}: ${denial}`);
    onDenial?.(hostname, port, denial);
  };

  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      res.writeHead(400, { Connection: 'close' }).end();
      return;
    }
    if (url.protocol !== 'http:') {
      res.writeHead(400, { Connection: 'close' }).end();
      return;
    }

    const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
    const port = Number(url.port || 80);
    const target = await authorize(hostname, port);
    if ('denial' in target) {
      recordDenial(hostname, port, target.denial);
      res.writeHead(403, { Connection: 'close' }).end();
      return;
    }
    if ('error' in target) {
      lastUpstreamError = target.error;
      res.writeHead(502, { Connection: 'close' }).end();
      return;
    }

    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => !HOP_BY_HOP_HEADERS.has(name))
    );
    const upstreamReq = httpRequest({
      ...target.dial,
      port,
      method: req.method,
      path: `${url.pathname}${url.search}`,
      headers,
      timeout: connectTimeout,
      // Never the process-wide agent: its pooled sockets are keyed by name, so one could lead to an address that was
      // not checked here, and they would stay open after the guard is closed.
      agent: false,
    });
    upstreamReq.on('socket', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    upstreamReq.on('timeout', () =>
      upstreamReq.destroy(Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' }))
    );
    upstreamReq.on('error', (err: Error & { code?: string }) => {
      lastUpstreamError = err;
      if (res.headersSent) {
        res.destroy();
      } else {
        res.writeHead(502, { Connection: 'close' }).end();
      }
    });
    upstreamReq.on('response', (upstreamRes) => {
      upstreamReq.setTimeout(0);
      const responseHeaders = Object.fromEntries(
        Object.entries(upstreamRes.headers).filter(([name]) => !HOP_BY_HOP_HEADERS.has(name))
      );
      res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
      upstreamRes.pipe(res);
    });
    res.on('close', () => upstreamReq.destroy());
    req.pipe(upstreamReq);
  };

  const server: Server = createServer((req, res) => {
    if (!forwardHttp) {
      res.writeHead(405, { Connection: 'close' }).end();
      return;
    }
    forward(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502, { Connection: 'close' });
      res.end();
    });
  });

  // Track every accepted socket, not only those that have sent a complete CONNECT request, so that `close()` can drop
  // a client that is still sending its headers instead of waiting for the HTTP header timeout.
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    if (closed) socket.destroy();
  });

  const tunnel = (clientSocket: Socket, head: Buffer, dial: DialOptions, port: number): void => {
    const upstream = connect({ ...dial, port });
    sockets.add(upstream);
    upstream.once('close', () => sockets.delete(upstream));
    let established = false;
    upstream.setTimeout(connectTimeout, () =>
      upstream.destroy(Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' }))
    );
    upstream.on('error', (err: Error & { code?: string }) => {
      if (established) {
        clientSocket.destroy();
      } else {
        lastUpstreamError = err;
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
  };

  server.on('connect', (req: IncomingMessage, clientSocket: Socket, head: Buffer) => {
    clientSocket.on('error', () => clientSocket.destroy());
    if (closed) {
      clientSocket.destroy();
      return;
    }

    const target = parseTarget(req.url ?? '');
    if (!target) {
      refuse(clientSocket, '400 Bad Request');
      return;
    }

    authorize(target.hostname, target.port)
      .then((authorized) => {
        if (closed || clientSocket.destroyed) {
          clientSocket.destroy();
          return;
        }
        if ('denial' in authorized) {
          recordDenial(target.hostname, target.port, authorized.denial);
          refuse(clientSocket, '403 Forbidden');
          return;
        }
        if ('error' in authorized) {
          lastUpstreamError = authorized.error;
          refuse(clientSocket, '502 Bad Gateway');
          return;
        }
        tunnel(clientSocket, head, authorized.dial, target.port);
      })
      .catch(() => refuse(clientSocket, '502 Bad Gateway'));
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
    getLastUpstreamError: () => lastUpstreamError,
    close: () =>
      new Promise<void>((resolve) => {
        closed = true;
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};
