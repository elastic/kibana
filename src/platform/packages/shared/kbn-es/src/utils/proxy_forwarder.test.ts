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
import { ToolingLog } from '@kbn/tooling-log';
import type { ProxyForwarder } from './proxy_forwarder';
import { startProxyForwarder } from './proxy_forwarder';

/** A stand-in for the upstream proxy: records the CONNECT it gets, then answers `status` and echoes */
const startUpstreamProxy = async (status: string) => {
  const connectRequests: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    let head = '';
    const onData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) {
        return;
      }
      socket.off('data', onData);
      connectRequests.push(head);
      socket.write(`${status}\r\n\r\n`);
      socket.on('data', (data) => socket.write(data));
    };
    socket.on('data', onData);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    connectRequests,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
};

const connectThrough = (forwarder: ProxyForwarder, target: string) =>
  new Promise<{ socket: net.Socket; reply: string }>((resolve, reject) => {
    const socket = net.connect({ host: forwarder.host, port: forwarder.port });
    socket.once('error', reject);
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    let reply = '';
    socket.on('data', function onData(chunk) {
      reply += chunk.toString('latin1');
      if (reply.includes('\r\n\r\n')) {
        socket.off('data', onData);
        resolve({ socket, reply });
      }
    });
  });

describe('startProxyForwarder', () => {
  let forwarder: ProxyForwarder;
  let upstream: Awaited<ReturnType<typeof startUpstreamProxy>>;

  const start = async (status: string) => {
    upstream = await startUpstreamProxy(status);
    forwarder = await startProxyForwarder({
      upstream: new URL(`http://us%40er:token@127.0.0.1:${upstream.port}`),
      log: new ToolingLog(),
    });
  };

  afterEach(async () => {
    await forwarder.close();
    await upstream.close();
  });

  it('tunnels a CONNECT through the upstream proxy, adding its credentials', async () => {
    await start('HTTP/1.1 200 OK');

    const { socket, reply } = await connectThrough(forwarder, 'example.com:443');
    expect(reply).toBe('HTTP/1.1 200 Connection Established\r\n\r\n');
    expect(upstream.connectRequests[0]).toContain('CONNECT example.com:443 HTTP/1.1\r\n');
    expect(upstream.connectRequests[0]).toContain(
      `Proxy-Authorization: Basic ${Buffer.from('us@er:token').toString('base64')}\r\n`
    );

    const echoed = new Promise((resolve) => socket.once('data', resolve));
    socket.write('hello');
    expect(String(await echoed)).toBe('hello');
    socket.destroy();
  });

  it('passes on the upstream status when the tunnel is refused', async () => {
    await start('HTTP/1.1 407 Proxy Authentication Required');

    const { socket, reply } = await connectThrough(forwarder, 'example.com:443');
    expect(reply).toBe('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
    socket.destroy();
  });

  it('does not support plain proxied requests', async () => {
    await start('HTTP/1.1 200 OK');

    const status = await new Promise((resolve, reject) => {
      http
        .get({ host: forwarder.host, port: forwarder.port, path: 'http://example.com/' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    expect(status).toBe(501);
  });
});
