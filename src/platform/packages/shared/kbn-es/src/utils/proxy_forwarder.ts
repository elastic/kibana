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

/**
 * A local proxy that tunnels `CONNECT` requests through an upstream proxy requiring basic
 * authentication, adding `Proxy-Authorization` from the credentials in the upstream URL.
 *
 * Elasticsearch's inference proxy settings take no credentials, so a node cannot use a proxy that
 * answers `407 Proxy Authentication Required` on its own. Only `CONNECT` is supported (anything else
 * gets `501`), and the upstream's status line is passed on when it refuses the tunnel. It listens on
 * the loopback interface only and does not keep the process alive.
 */
export const startProxyForwarder = async ({
  upstream,
  log,
}: {
  upstream: URL;
  log: ToolingLog;
}): Promise<ProxyForwarder> => {
  const auth = Buffer.from(
    `${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`
  ).toString('base64');
  const sockets = new Set<Duplex>();

  const server = http.createServer((req, res) => {
    res.writeHead(501).end();
  });

  server.on('connect', (req, clientSocket: Duplex, head: Buffer) => {
    const upstreamSocket = net.connect(Number(upstream.port) || 80, upstream.hostname);
    for (const socket of [clientSocket, upstreamSocket]) {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
      socket.on('error', (error) => {
        log.debug(`proxy forwarder: ${req.url}: ${error.message}`);
        clientSocket.destroy();
        upstreamSocket.destroy();
      });
    }

    upstreamSocket.once('connect', () => {
      upstreamSocket.write(
        `CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`
      );
    });

    let reply = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      reply = Buffer.concat([reply, chunk]);
      const end = reply.indexOf('\r\n\r\n');
      if (end === -1) {
        return;
      }
      upstreamSocket.off('data', onData);

      const statusLine = reply.subarray(0, reply.indexOf('\r\n')).toString('latin1');
      if (!/^HTTP\/1\.[01] 200\b/.test(statusLine)) {
        log.debug(`proxy forwarder: upstream refused ${req.url}: ${statusLine}`);
        clientSocket.end(`${statusLine}\r\n\r\n`);
        upstreamSocket.destroy();
        return;
      }

      clientSocket.write(`HTTP/1.1 200 Connection Established\r\n\r\n`);
      clientSocket.write(reply.subarray(end + 4));
      upstreamSocket.write(head);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    };
    upstreamSocket.on('data', onData);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();

  return {
    host: '127.0.0.1',
    port: (server.address() as net.AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};
