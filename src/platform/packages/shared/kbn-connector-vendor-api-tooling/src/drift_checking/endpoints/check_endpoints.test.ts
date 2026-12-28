/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { detectEndpointsDrift, refreshEndpoints } from './check_endpoints';
import { ENDPOINT_EXTRACTORS } from './extractors';

const PAGE = fs.readFileSync(
  path.join(__dirname, '__fixtures__/qualys_platform_identification.html'),
  'utf8'
);
const QUALYS_FILE = path.resolve(
  __dirname,
  '../../../../kbn-connector-specs/src/specs/qualys/endpoints.json'
);

const qualysHtml = ENDPOINT_EXTRACTORS['qualys-html'];

describe('qualys-html', () => {
  it('reads every platform with its API server host', () => {
    const result = qualysHtml(PAGE);
    if ('error' in result) throw new Error(result.error);
    expect(result.hosts).toHaveLength(14);
    expect(result.hosts[0]).toEqual({ key: 'US1', host: 'qualysapi.qualys.com' });
    expect(result.hosts.find(({ key }) => key === 'KSA1')?.host).toBe(
      'qualysapi.qg1.apps.qualysksa.com'
    );
  });

  it('reports a page without the table', () => {
    expect(qualysHtml('<html><table><tr><th>Name</th></tr></table></html>')).toEqual({
      error: 'No table with an "API Server URL" column and rows was found on the page.',
    });
  });
});

describe('openapi-servers', () => {
  const extract = ENDPOINT_EXTRACTORS['openapi-servers'];

  it('reads fixed server hosts from JSON or YAML and skips templated ones', () => {
    const yaml =
      'servers:\n  - url: https://api.vendor.com/v1\n  - url: https://{tenant}.vendor.com';
    expect(extract(yaml)).toEqual({ hosts: [{ key: 'api.vendor.com', host: 'api.vendor.com' }] });
    expect(extract('{"servers":[{"url":"https://eu.vendor.com"}]}')).toEqual({
      hosts: [{ key: 'eu.vendor.com', host: 'eu.vendor.com' }],
    });
  });

  it('reports a document without a fixed server', () => {
    expect(extract('{"servers":[{"url":"https://{a}.vendor.com"}]}')).toEqual({
      error: 'The document names no server with a fixed host.',
    });
  });
});

describe('endpoints drift of Qualys', () => {
  let directory: string;
  let vendorApi: string;

  const withPage = (page: string) => async () => page;
  const rowOf = (platform: string, host: string) =>
    `<tr><td>${platform}</td><td>https://${host}</td><td>https://gateway.${host}</td></tr>`;
  const withRows = (edit: (rows: string) => string) =>
    PAGE.replace(
      /(<tbody>)((?:(?!<\/tbody>)[\s\S])*qualysapi(?:(?!<\/tbody>)[\s\S])*)(<\/tbody>)/,
      (_, open, rows, close) => open + edit(rows) + close
    );

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'endpoints-drift-'));
    vendorApi = path.join(directory, 'vendor_api');
    fs.copyFileSync(QUALYS_FILE, path.join(directory, 'endpoints.json'));
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('finds no difference against the page it was written from', async () => {
    const drift = await detectEndpointsDrift({
      vendorApiDirectory: vendorApi,
      fetchText: withPage(PAGE),
    });
    expect(drift).toMatchObject({ status: 'unchanged', added: [], review: [] });
  });

  it('is undefined for a connector with no endpoints.json', async () => {
    fs.rmSync(path.join(directory, 'endpoints.json'));
    expect(
      await detectEndpointsDrift({ vendorApiDirectory: vendorApi, fetchText: withPage(PAGE) })
    ).toBeUndefined();
  });

  it('adds a platform on a known domain', async () => {
    const page = withRows((rows) => rows + rowOf('UK2', 'qualysapi.qg2.apps.qualys.co.uk'));
    const drift = await detectEndpointsDrift({
      vendorApiDirectory: vendorApi,
      fetchText: withPage(page),
    });
    expect(drift?.status).toBe('changed');
    expect(drift?.review).toEqual([]);
    expect(drift?.added).toEqual([
      {
        key: 'UK2',
        host: 'qualysapi.qg2.apps.qualys.co.uk',
        plan: { servers: ['shared'], values: { pod: 'qg2', domain: 'qualys.co.uk' } },
      },
    ]);

    expect(
      await refreshEndpoints({ vendorApiDirectory: vendorApi, fetchText: withPage(page) })
    ).toEqual(['UK2']);
    const written = JSON.parse(fs.readFileSync(path.join(directory, 'endpoints.json'), 'utf8'));
    expect(written.combinations.options.UK2).toEqual({
      servers: ['shared'],
      values: { pod: 'qg2', domain: 'qualys.co.uk' },
    });
    expect(written.$schema).toBe('../../endpoints/endpoints.schema.json');
    // Once written, the file agrees with the page.
    expect(
      await detectEndpointsDrift({ vendorApiDirectory: vendorApi, fetchText: withPage(page) })
    ).toMatchObject({ status: 'unchanged' });
  });

  it('leaves a new domain, a moved host and a dropped platform for review', async () => {
    const page = withRows((rows) =>
      rows
        .replace(/<tr><td>EU1<\/td>.*?<\/tr>/, rowOf('EU1', 'qualysapi.qg9.apps.qualys.eu'))
        .replace(/<tr><td>CA1<\/td>.*?<\/tr>/, '')
        .concat(rowOf('SA1', 'qualysapi.qg1.apps.qualys.sa'))
    );
    const drift = await detectEndpointsDrift({
      vendorApiDirectory: vendorApi,
      fetchText: withPage(page),
    });
    expect(drift?.added).toEqual([]);
    expect(drift?.review).toEqual(
      expect.arrayContaining([
        {
          kind: 'changed',
          key: 'EU1',
          declared: 'qualysapi.qualys.eu',
          vendor: 'qualysapi.qg9.apps.qualys.eu',
        },
        { kind: 'removed', key: 'CA1', declared: 'qualysapi.qg1.apps.qualys.ca' },
        { kind: 'new-domain', key: 'SA1', vendor: 'qualysapi.qg1.apps.qualys.sa' },
      ])
    );
    expect(
      await refreshEndpoints({ vendorApiDirectory: vendorApi, fetchText: withPage(page) })
    ).toEqual([]);
  });

  it('skips differences the file accepts', async () => {
    const file = JSON.parse(fs.readFileSync(path.join(directory, 'endpoints.json'), 'utf8'));
    file.source.accepted = {
      missing: ['qualysapi.qg1.apps.qualys.sa'],
      extra: ['qualysapi.qg1.apps.qualys.ca'],
      reason: 'Not yet available to customers.',
    };
    fs.writeFileSync(path.join(directory, 'endpoints.json'), JSON.stringify(file));
    const page = withRows((rows) =>
      rows
        .replace(/<tr><td>CA1<\/td>.*?<\/tr>/, '')
        .concat(rowOf('SA1', 'qualysapi.qg1.apps.qualys.sa'))
    );
    expect(
      await detectEndpointsDrift({ vendorApiDirectory: vendorApi, fetchText: withPage(page) })
    ).toMatchObject({ status: 'unchanged' });
  });

  it('reports a page that no longer has the table, and one that fails to load', async () => {
    expect(
      await detectEndpointsDrift({
        vendorApiDirectory: vendorApi,
        fetchText: withPage('<html>Moved</html>'),
      })
    ).toMatchObject({ status: 'unparsable' });
    expect(
      await detectEndpointsDrift({
        vendorApiDirectory: vendorApi,
        fetchText: async () => {
          throw new Error('HTTP 503');
        },
      })
    ).toMatchObject({ status: 'unreachable', error: 'HTTP 503' });
  });
});
