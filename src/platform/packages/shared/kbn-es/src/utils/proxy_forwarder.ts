/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import net from 'net';
import type { Duplex } from 'stream';
import type { ToolingLog } from '@kbn/tooling-log';

export interface ProxyForwarder {
  host: string;
  port: number;
  close: () => Promise<void>;
}

const LOOPBACK = '127.0.0.1';
const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_HEADER_BYTES = 16 * 1024;

/**
 * Starts a local forward proxy that tunnels `CONNECT` requests through an upstream proxy that
 * requires basic authentication, adding the `Proxy-Authorization` header taken from the upstream
 * URL's credentials.
 *
 * Elasticsearch's inference proxy settings take a host and a port but no credentials, so a node
 * cannot use a proxy that answers `407 Proxy Authentication Required` on its own. Pointing the node
 * at this forwarder instead keeps the credentials out of Elasticsearch entirely.
 *
 * Only `CONNECT` is supported, which is all Elasticsearch sends for HTTPS inference providers. Any
 * other request gets `501`. The upstream's status line is passed on when it refuses the tunnel, so
 * the caller sees the real reason (e.g. 403 for a blocked destination).
 *
 * The forwarder only listens on the loopback interface, on a port chosen by the OS, and does not keep
 * the process alive.
 */
export const startProxyForwarder = async ({
  upstream,
  log,
}: {
  upstream: URL;
  log: ToolingLog;
}): Promise<ProxyForwarder> => {
  const credentials = Buffer.from(
    `${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`
  ).toString('base64');
  const upstreamPort = Number(upstream.port) || 80;
  const sockets = new Set<Duplex>();

  const track = (socket: Duplex) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  const server = http.createServer((req, res) => {
    res.writeHead(501, { 'Content-Type': 'text/plain' });
    res.end('Only CONNECT is supported');
  });

  server.on('connect', (req: http.IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    const target = req.url ?? '';
    track(clientSocket);
    clientSocket.on('error', () => clientSocket.destroy());

    if (!/^[^\s]+:\d+$/.test(target)) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }

    const upstreamSocket = net.connect({ host: upstream.hostname, port: upstreamPort });
    track(upstreamSocket);
    upstreamSocket.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
      log.debug(`proxy forwarder: timed out waiting for the upstream proxy for ${target}`);
      upstreamSocket.destroy();
      clientSocket.end('HTTP/1.1 504 Gateway Timeout\r\n\r\n');
    });
    upstreamSocket.on('error', (error) => {
      log.debug(`proxy forwarder: upstream proxy error for ${target}: ${error.message}`);
      upstreamSocket.destroy();
      clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    clientSocket.once('close', () => upstreamSocket.destroy());

    upstreamSocket.once('connect', () => {
      upstreamSocket.write(
        `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: Basic ${credentials}\r\n\r\n`
      );
    });

    let buffered = Buffer.alloc(0);
    const onUpstreamData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const headersEnd = buffered.indexOf('\r\n\r\n');
      if (headersEnd === -1) {
        if (buffered.length > MAX_RESPONSE_HEADER_BYTES) {
          upstreamSocket.destroy();
          clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        }
        return;
      }
      upstreamSocket.off('data', onUpstreamData);
      upstreamSocket.setTimeout(0);

      const statusLine = buffered.subarray(0, buffered.indexOf('\r\n')).toString('latin1');
      if (!/^HTTP\/1\.[01] 200\b/.test(statusLine)) {
        log.debug(`proxy forwarder: upstream proxy refused ${target}: ${statusLine}`);
        upstreamSocket.destroy();
        clientSocket.end(`${statusLine}\r\n\r\n`);
        return;
      }

      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      const early = buffered.subarray(headersEnd + 4);
      if (early.length) {
        clientSocket.write(early);
      }
      if (head.length) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    };
    upstreamSocket.on('data', onUpstreamData);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.unref();

  const { port } = server.address() as net.AddressInfo;
  log.debug(
    `proxy forwarder: listening on ${LOOPBACK}:${port}, forwarding to ${upstream.hostname}:${upstreamPort}`
  );

  return {
    host: LOOPBACK,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};
