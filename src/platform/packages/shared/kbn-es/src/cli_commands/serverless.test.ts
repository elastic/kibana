/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { assertValidClusterName } from './serverless';

describe('assertValidClusterName()', () => {
  test.each(['../x', 'linked', 'x-linked', ''])('rejects the name "%s"', (name) => {
    expect(() => assertValidClusterName({ name, port: 9201 })).toThrow('Invalid --name');
  });

  test.each([undefined, 0, 9200])('rejects port %s', (port) => {
    expect(() => assertValidClusterName({ name: 'wt2', port })).toThrow('--name requires --port');
  });

  test('accepts a valid name with a non-default port', () => {
    expect(() => assertValidClusterName({ name: 'wt_2-a', port: 9201 })).not.toThrow();
  });
});
