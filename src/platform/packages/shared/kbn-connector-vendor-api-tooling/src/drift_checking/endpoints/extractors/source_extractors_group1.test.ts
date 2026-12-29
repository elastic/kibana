/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import path from 'path';
import { googleDiscoveryRoot } from './google_discovery_root';
import { htmlBaseUrl } from './html_base_url';
import { openapiServersDescribed } from './openapi_servers_described';
import { swagger2Host } from './swagger2_host';

const fixture = (name: string): string =>
  fs.readFileSync(path.join(__dirname, '../__fixtures__', name), 'utf8');

describe('swagger2-host', () => {
  it('reads the https host', () => {
    expect(swagger2Host(fixture('swagger2_host.json'))).toEqual({
      hosts: [{ key: 'management.azure.com', host: 'management.azure.com' }],
    });
  });

  it('reports a document without a host or served over http', () => {
    expect(swagger2Host('{"swagger":"2.0"}')).toEqual({ error: 'The document names no host.' });
    expect(swagger2Host('{"host":"a.com","schemes":["http"]}')).toEqual({
      error: 'The document is not served over https.',
    });
  });
});

describe('google-discovery-root', () => {
  it('reads the global host and ignores regional and mTLS endpoints', () => {
    expect(googleDiscoveryRoot(fixture('google_discovery_root.json'))).toEqual({
      hosts: [{ key: 'bigquery.googleapis.com', host: 'bigquery.googleapis.com' }],
    });
  });

  it('reports a document without a rootUrl', () => {
    expect(googleDiscoveryRoot('{}')).toEqual({ error: 'The document has no rootUrl host.' });
  });
});

describe('openapi-servers-described', () => {
  it('names each fixed server by its description and skips templated ones', () => {
    expect(openapiServersDescribed(fixture('openapi_servers_described.json'))).toEqual({
      hosts: [
        { key: 'us', host: 'api.abnormalplatform.com' },
        { key: 'eu', host: 'eu.rest.abnormalsecurity.com' },
      ],
    });
  });

  it('reports a document without a described server', () => {
    expect(openapiServersDescribed('{"servers":[{"url":"https://a.com"}]}')).toEqual({
      error: 'The document names no described server with a fixed host.',
    });
  });
});

describe('html-base-url', () => {
  it('reads the base URL of the page', () => {
    expect(htmlBaseUrl(fixture('html_base_url.html'))).toEqual({
      hosts: [{ key: 'api.abuseipdb.com', host: 'api.abuseipdb.com' }],
    });
  });

  it('reports a page without a base URL', () => {
    expect(htmlBaseUrl('<p>nothing</p>')).toEqual({
      error: 'No "base URL" with a <code> URL was found on the page.',
    });
  });
});
