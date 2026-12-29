/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { endpointsFileSchema } from '@kbn/connector-specs/server';
import { rejectedValues } from './compare_values';
import { describeEndpointsDrift } from './describe_endpoints_drift';
import { detectEndpointsDrift } from './check_endpoints';
import fs from 'fs';
import os from 'os';
import path from 'path';

const file = endpointsFileSchema.parse({
  variables: { region: { from: 'input', match: '^(?!cn-)[a-z]{2}(-[a-z]+)+-\\d$' } },
  servers: [{ id: 'api', url: 'https://ssm.{region}.amazonaws.com', purpose: 'api' }],
});

describe('rejectedValues', () => {
  it('lists the vendor values that the match pattern of the variable rejects', () => {
    expect(
      rejectedValues(file, [
        { variable: 'region', values: ['us-east-1', 'ap-southeast-10', 'cn-north-1'] },
      ])
    ).toEqual([
      {
        kind: 'value-rejected',
        key: 'ap-southeast-10',
        variable: 'region',
        declared: file.variables?.region?.match,
      },
      {
        kind: 'value-rejected',
        key: 'cn-north-1',
        variable: 'region',
        declared: file.variables?.region?.match,
      },
    ]);
  });

  it('skips a variable the file does not declare', () => {
    expect(rejectedValues(file, [{ variable: 'site', values: ['anything'] }])).toEqual([]);
  });
});

describe('a source that publishes values only', () => {
  const REGIONS =
    '{"partitions":[{"dnsSuffix":"amazonaws.com","regions":{"us-east-1":{},"ap-southeast-10":{}}}]}';
  let vendorApi: string;

  beforeEach(() => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'endpoints-values-'));
    vendorApi = path.join(directory, 'vendor_api');
    fs.mkdirSync(vendorApi);
    fs.writeFileSync(
      path.join(directory, 'endpoints.json'),
      JSON.stringify({
        variables: file.variables,
        servers: file.servers,
        source: { url: 'https://vendor.example.com/endpoints.json', extractor: 'aws-regions' },
      })
    );
  });

  it('reports a region the pattern rejects, and nothing else', async () => {
    const drift = await detectEndpointsDrift({
      vendorApiDirectory: vendorApi,
      fetchText: async () => REGIONS,
    });
    expect(drift?.status).toBe('changed');
    expect(drift?.added).toEqual([]);
    expect(drift?.review.map(({ key }) => key)).toEqual(['ap-southeast-10']);
    expect(describeEndpointsDrift(drift!)).toContain(
      'region "ap-southeast-10" is served by the vendor'
    );
  });

  it('is unchanged when every region matches', async () => {
    const drift = await detectEndpointsDrift({
      vendorApiDirectory: vendorApi,
      fetchText: async () =>
        '{"partitions":[{"dnsSuffix":"amazonaws.com","regions":{"us-east-1":{}}}]}',
    });
    expect(drift?.status).toBe('unchanged');
  });
});
