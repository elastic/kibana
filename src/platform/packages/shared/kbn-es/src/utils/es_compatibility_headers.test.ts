/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { Client, HttpConnection } from '@elastic/elasticsearch';
import { version as esClientVersion } from '@elastic/elasticsearch/package.json';
import { getEsCompatibilityHeaders, withEsCompatibilityHeaders } from './es_compatibility_headers';

interface RecordedRequest {
  path?: string;
  accept?: string;
  contentType?: string;
}

const JSON_8 = 'application/vnd.elasticsearch+json; compatible-with=8';
const NDJSON_8 = 'application/vnd.elasticsearch+x-ndjson; compatible-with=8';

// A real client against a local HTTP server, so the tests see the headers that go over the wire.
const startFakeEs = async (versionNumber: string, buildFlavor: string = 'default') => {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    requests.push({
      path: req.url,
      accept: req.headers.accept,
      contentType: req.headers['content-type'],
    });
    req.resume();
    res.writeHead(200, {
      'content-type': 'application/json',
      'x-elastic-product': 'Elasticsearch',
    });
    const body =
      req.url === '/' ? { version: { number: versionNumber, build_flavor: buildFlavor } } : {};
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const client = new Client({ node: `http://127.0.0.1:${port}`, Connection: HttpConnection });
  const stop = async () => {
    await client.close();
    await new Promise((resolve) => server.close(resolve));
  };
  const lastRequest = (): RecordedRequest => requests[requests.length - 1];

  return { client, lastRequest, stop };
};

describe('getEsCompatibilityHeaders', () => {
  it('returns the media types of the node major when the node is one major behind the client', () => {
    expect(getEsCompatibilityHeaders('8.19.26', '9.5.1')).toEqual({
      jsonContentType: JSON_8,
      ndjsonContentType: NDJSON_8,
      accept: `${JSON_8},text/plain`,
    });
  });

  it('returns nothing when the node has the same major as the client', () => {
    expect(getEsCompatibilityHeaders('9.7.0-SNAPSHOT', '9.5.1')).toBeUndefined();
  });

  it('returns nothing when the node is ahead of the client', () => {
    expect(getEsCompatibilityHeaders('10.0.0', '9.5.1')).toBeUndefined();
  });

  it('returns nothing for a version it cannot read', () => {
    expect(getEsCompatibilityHeaders('unknown', '9.5.1')).toBeUndefined();
  });
});

describe('withEsCompatibilityHeaders', () => {
  describe('with a node one major behind the client', () => {
    let fakeEs: Awaited<ReturnType<typeof startFakeEs>>;
    let compatibleClient: Client;

    beforeAll(async () => {
      fakeEs = await startFakeEs('8.19.26');
      compatibleClient = await withEsCompatibilityHeaders(fakeEs.client);
    });

    afterAll(async () => {
      await fakeEs.stop();
    });

    it('returns a new client', () => {
      expect(compatibleClient).not.toBe(fakeEs.client);
    });

    it('asks for the node major on a request with a JSON body', async () => {
      await compatibleClient.indices.create({ index: 'test', mappings: { properties: {} } });

      expect(fakeEs.lastRequest()).toEqual({
        path: '/test',
        accept: JSON_8,
        contentType: JSON_8,
      });
    });

    it('keeps the newline delimited content type on a bulk request', async () => {
      await compatibleClient.bulk({ operations: [{ index: { _index: 'test' } }, { name: 'a' }] });

      expect(fakeEs.lastRequest()).toEqual({
        path: '/_bulk',
        accept: JSON_8,
        contentType: NDJSON_8,
      });
    });

    it('keeps accepting plain text on a request without a body', async () => {
      await compatibleClient.cat.indices();

      expect(fakeEs.lastRequest().accept).toBe(`${JSON_8},text/plain`);
    });

    it('leaves the given client untouched', async () => {
      await fakeEs.client.indices.create({ index: 'test', mappings: { properties: {} } });

      expect(fakeEs.lastRequest().contentType).not.toBe(JSON_8);
    });
  });

  it('returns the same client for a node with the major of the client', async () => {
    const { client, stop } = await startFakeEs(esClientVersion);

    expect(await withEsCompatibilityHeaders(client)).toBe(client);
    await stop();
  });

  it('returns the same client for a node ahead of the client', async () => {
    const { client, stop } = await startFakeEs('99.0.0');

    expect(await withEsCompatibilityHeaders(client)).toBe(client);
    await stop();
  });

  it('returns the same client for serverless', async () => {
    const { client, stop } = await startFakeEs('8.11.0', 'serverless');

    expect(await withEsCompatibilityHeaders(client)).toBe(client);
    await stop();
  });

  it('returns the same client and warns when the version cannot be read', async () => {
    const client = { info: jest.fn().mockRejectedValue(new Error('not ready')) };
    const log = { warning: jest.fn() };

    expect(await withEsCompatibilityHeaders(client as unknown as Client, log)).toBe(client);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('not ready'));
  });
});
