/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { LookupAddress } from 'dns';
import { lookup } from 'dns/promises';
import { createServer, request as httpRequest } from 'http';
import type { IncomingMessage, ServerResponse } from 'http';
import { connect } from 'net';
import type { LookupFunction, Socket } from 'net';
import { pipeline } from 'stream';
import { allowResolvedAddress } from './network_policy';
import type { NetworkPolicy } from './network_policy';

export interface NetworkGuard {
  /** Loopback port the browser uses as its proxy. */
  port: number;
  close(): Promise<void>;
}

interface NetworkGuardOptions {
  rules: NetworkPolicy['rules'];
  /** Called with `hostname:port`, as the browser asked for it, each time a connection is refused. */
  onDenial(target: string): void;
  /** Milliseconds to wait for the target to accept the connection. */
  connectTimeout: number;
  logger: Logger;
}

const LOOPBACK_HOST = '127.0.0.1';
const MAX_TARGET_LENGTH = 300;

// The browser tunnels `https:` and WebSocket connections with `CONNECT`, which does not say which of them it is, so
// a tunnel is only opened to an address that is allowed for all of them.
const TUNNEL_PROTOCOLS = ['https:', 'wss:', 'ws:'] as const;
const FORWARD_PROTOCOLS = ['http:'] as const;

// Headers that apply to a single hop and so must not be forwarded.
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

type Authorization = { lookup: LookupFunction } | { denied: true } | { unresolved: true };

const parseUrl = (url: string): URL | undefined => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

const stripBrackets = (hostname: string) => hostname.replace(/^\[(.*)\]$/, '$1');

const parseConnectTarget = (target: string): { hostname: string; port: number } | undefined => {
  if (target.length > MAX_TARGET_LENGTH) return undefined;
  const separator = target.lastIndexOf(':');
  if (separator < 1) return undefined;
  const hostname = stripBrackets(target.slice(0, separator));
  const port = Number(target.slice(separator + 1));
  if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return { hostname, port };
};

// Answers with the addresses that were checked, so the connection cannot go to an address the name resolves to
// later, and Node can still try each checked address in turn.
const pinnedLookup =
  (addresses: LookupAddress[]): LookupFunction =>
  (_hostname, options, callback) => {
    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  };

const withoutHopByHop = (headers: IncomingMessage['headers']) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP_HEADERS.has(name)));

const refuse = (socket: Socket, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
};

/**
 * Starts a loopback-only HTTP proxy for one browser. The browser hands it each hostname unresolved; the guard resolves
 * the name, refuses the connection when the host rules deny any of the addresses, and connects to an address it
 * checked.
 *
 * Trust boundary: the listener has no credential, so while it is open any process on the same host that finds its
 * ephemeral port can use it to reach addresses the host rules allow.
 */
export const startNetworkGuard = async ({
  rules,
  onDenial,
  connectTimeout,
  logger,
}: NetworkGuardOptions): Promise<NetworkGuard> => {
  let closed = false;
  const sockets = new Set<Socket>();

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  const authorize = async (
    hostname: string,
    port: number,
    protocols: readonly string[]
  ): Promise<Authorization> => {
    let addresses: LookupAddress[];
    try {
      addresses = await lookup(hostname, { all: true, verbatim: true });
    } catch {
      return { unresolved: true };
    }
    if (addresses.length === 0) return { unresolved: true };

    const denied = addresses.find(
      ({ address }) => !allowResolvedAddress(address, protocols, rules)
    );
    if (denied) {
      logger.warn(
        `Refused connection to ${hostname}:${port}: [${denied.address}] is denied by the network policy`
      );
      onDenial(`${hostname}:${port}`);
      return { denied: true };
    }
    return { lookup: pinnedLookup(addresses) };
  };

  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = parseUrl(req.url ?? '');
    if (url?.protocol !== 'http:') {
      res.writeHead(400, { Connection: 'close' }).end();
      return;
    }

    const hostname = stripBrackets(url.hostname);
    const port = Number(url.port || 80);
    const authorized = await authorize(hostname, port, FORWARD_PROTOCOLS);
    // The browser may have gone, or the guard closed, while the name was being resolved.
    if (closed || res.destroyed || req.socket.destroyed) {
      res.destroy();
      return;
    }
    if (!('lookup' in authorized)) {
      res.writeHead('denied' in authorized ? 403 : 502, { Connection: 'close' }).end();
      return;
    }

    const upstreamReq = httpRequest({
      host: hostname,
      lookup: authorized.lookup,
      port,
      method: req.method,
      path: `${url.pathname}${url.search}`,
      headers: withoutHopByHop(req.headers),
      timeout: connectTimeout,
      // Never the process-wide agent: its pooled sockets are keyed by name, so one could lead to an address that was
      // not checked here, and they would stay open after the guard is closed.
      agent: false,
    });
    upstreamReq.on('socket', track);
    upstreamReq.on('timeout', () => upstreamReq.destroy(new Error('connect timeout')));
    upstreamReq.on('error', () => {
      if (res.headersSent) {
        res.destroy();
      } else {
        res.writeHead(502, { Connection: 'close' }).end();
      }
    });
    upstreamReq.on('response', (upstreamRes) => {
      upstreamReq.setTimeout(0);
      // Nothing catches a throw from this listener, and Node refuses to relay some of what it accepts from a target,
      // such as a status code below 100.
      try {
        res.writeHead(upstreamRes.statusCode ?? 502, withoutHopByHop(upstreamRes.headers));
      } catch {
        upstreamRes.destroy();
        if (res.headersSent) {
          res.destroy();
        } else {
          res.writeHead(502, { Connection: 'close' }).end();
        }
        return;
      }
      // A response the target cuts short must cut the browser's response short too, not leave it waiting.
      pipeline(upstreamRes, res, (err) => {
        if (err) res.destroy();
      });
    });
    res.on('close', () => upstreamReq.destroy());
    req.pipe(upstreamReq);
  };

  const tunnel = (
    clientSocket: Socket,
    head: Buffer,
    target: { hostname: string; port: number },
    pinned: LookupFunction
  ) => {
    const upstream = connect({ host: target.hostname, port: target.port, lookup: pinned });
    track(upstream);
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
  };

  const server = createServer((req, res) => {
    forward(req, res).catch(() => {
      if (res.headersSent) {
        res.destroy();
      } else {
        res.writeHead(502, { Connection: 'close' }).end();
      }
    });
  });

  // Track every accepted socket, so that `close()` can drop a client that is still sending its headers.
  server.on('connection', (socket: Socket) => {
    track(socket);
    if (closed) socket.destroy();
  });

  server.on('connect', (req: IncomingMessage, clientSocket: Socket, head: Buffer) => {
    clientSocket.on('error', () => clientSocket.destroy());
    const target = parseConnectTarget(req.url ?? '');
    if (!target) {
      refuse(clientSocket, '400 Bad Request');
      return;
    }

    authorize(target.hostname, target.port, TUNNEL_PROTOCOLS)
      .then((authorized) => {
        if (closed || clientSocket.destroyed) {
          clientSocket.destroy();
        } else if ('lookup' in authorized) {
          tunnel(clientSocket, head, target, authorized.lookup);
        } else {
          refuse(clientSocket, 'denied' in authorized ? '403 Forbidden' : '502 Bad Gateway');
        }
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
    throw new Error('The network guard did not get a loopback port');
  }

  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        closed = true;
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};
