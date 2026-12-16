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

/**
 * A stand-in for the authenticating upstream proxy. It records the `CONNECT` request it receives and,
 * when `status` is 200, echoes whatever is sent through the tunnel afterwards.
 */
const startUpstreamProxy = async (status: string) => {
  const connectRequests: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    let head = '';
    const onData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) {
        return;
      }
      socket.off('data', onData);
      connectRequests.push(head);
      socket.write(`${status}\r\n\r\n`);
      if (status.includes(' 200')) {
        socket.on('data', (data) => socket.write(data));
      } else {
        socket.end();
      }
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

/** Sends a CONNECT request to the forwarder and resolves with the socket and the response head */
const connectThroughForwarder = (forwarder: ProxyForwarder, target: string) =>
  new Promise<{ socket: net.Socket; responseHead: string }>((resolve, reject) => {
    const socket = net.connect({ host: forwarder.host, port: forwarder.port });
    socket.once('error', reject);
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    let responseHead = '';
    const onData = (chunk: Buffer) => {
      responseHead += chunk.toString('latin1');
      if (responseHead.includes('\r\n\r\n')) {
        socket.off('data', onData);
        resolve({ socket, responseHead });
      }
    };
    socket.on('data', onData);
  });

const nextData = (socket: net.Socket) =>
  new Promise<string>((resolve) => socket.once('data', (chunk) => resolve(chunk.toString())));

describe('startProxyForwarder', () => {
  const log = new ToolingLog();
  let forwarder: ProxyForwarder | undefined;
  let upstream: Awaited<ReturnType<typeof startUpstreamProxy>> | undefined;

  afterEach(async () => {
    await forwarder?.close();
    await upstream?.close();
    forwarder = undefined;
    upstream = undefined;
  });

  const start = async (status: string, credentials = 'user:token') => {
    upstream = await startUpstreamProxy(status);
    forwarder = await startProxyForwarder({
      upstream: new URL(`http://${credentials}@127.0.0.1:${upstream.port}`),
      log,
    });
    return forwarder;
  };

  it('listens on the loopback interface', async () => {
    expect((await start('HTTP/1.1 200 OK')).host).toBe('127.0.0.1');
  });

  it('tunnels a CONNECT through the upstream proxy, adding its credentials', async () => {
    const started = await start('HTTP/1.1 200 OK');

    const { socket, responseHead } = await connectThroughForwarder(started, 'example.com:443');
    expect(responseHead).toBe('HTTP/1.1 200 Connection Established\r\n\r\n');

    const upstreamRequest = upstream!.connectRequests[0];
    expect(upstreamRequest).toContain('CONNECT example.com:443 HTTP/1.1\r\n');
    expect(upstreamRequest).toContain(
      `Proxy-Authorization: Basic ${Buffer.from('user:token').toString('base64')}\r\n`
    );

    const echoed = nextData(socket);
    socket.write('hello through the tunnel');
    expect(await echoed).toBe('hello through the tunnel');
    socket.destroy();
  });

  it('decodes percent-encoded credentials from the upstream url', async () => {
    const started = await start('HTTP/1.1 200 OK', 'us%40er:to%3Aken');

    const { socket } = await connectThroughForwarder(started, 'example.com:443');
    expect(upstream!.connectRequests[0]).toContain(
      `Proxy-Authorization: Basic ${Buffer.from('us@er:to:ken').toString('base64')}\r\n`
    );
    socket.destroy();
  });

  it('passes on the upstream status when the tunnel is refused', async () => {
    const started = await start('HTTP/1.1 407 Proxy Authentication Required');

    const { socket, responseHead } = await connectThroughForwarder(started, 'example.com:443');
    expect(responseHead).toBe('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
    socket.destroy();
  });

  it('answers 502 when the upstream proxy cannot be reached', async () => {
    const unused = await startUpstreamProxy('HTTP/1.1 200 OK');
    const { port } = unused;
    await unused.close();
    forwarder = await startProxyForwarder({
      upstream: new URL(`http://user:token@127.0.0.1:${port}`),
      log,
    });

    const { socket, responseHead } = await connectThroughForwarder(forwarder, 'example.com:443');
    expect(responseHead).toBe('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    socket.destroy();
  });

  it('rejects a CONNECT target that is not host:port', async () => {
    const started = await start('HTTP/1.1 200 OK');

    const { socket, responseHead } = await connectThroughForwarder(started, 'example.com');
    expect(responseHead).toBe('HTTP/1.1 400 Bad Request\r\n\r\n');
    expect(upstream!.connectRequests).toHaveLength(0);
    socket.destroy();
  });

  it('does not support plain proxied requests', async () => {
    const started = await start('HTTP/1.1 200 OK');

    const status = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get({ host: started.host, port: started.port, path: 'http://example.com/' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    expect(status).toBe(501);
  });

  it('stops listening once closed', async () => {
    const started = await start('HTTP/1.1 200 OK');
    await started.close();
    forwarder = undefined;

    await expect(connectThroughForwarder(started, 'example.com:443')).rejects.toThrow();
  });
});
