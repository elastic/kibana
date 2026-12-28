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
import { awsRegions } from './aws_regions';

const fixture = fs.readFileSync(
  path.join(__dirname, '../__fixtures__/aws_botocore_endpoints.json'),
  'utf8'
);

describe('awsRegions', () => {
  it('lists the regions served from amazonaws.com, as values of the region variable', () => {
    expect(awsRegions(fixture)).toEqual({
      hosts: [],
      values: [
        {
          variable: 'region',
          values: [
            'us-east-1',
            'eu-west-1',
            'ap-southeast-5',
            'mx-central-1',
            'us-gov-east-1',
            'us-gov-west-1',
          ],
        },
      ],
    });
  });

  it('reports a document that is not JSON', () => {
    expect(awsRegions('<html>')).toEqual({
      error: expect.stringContaining("The document didn't parse"),
    });
  });

  it('reports a document with no such partition', () => {
    expect(
      awsRegions('{"partitions":[{"dnsSuffix":"amazonaws.com.cn","regions":{"cn-north-1":{}}}]}')
    ).toEqual({
      error: 'No partition with the amazonaws.com suffix lists regions.',
    });
  });
});
