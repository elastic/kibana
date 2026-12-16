/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { metricsConfigSchema } from './metrics_schema';

describe('metricsConfigSchema', () => {
  test('defaults the export interval to 30s and leaves the timeout unset', () => {
    const { interval, timeout } = metricsConfigSchema.validate({});
    expect(interval.asSeconds()).toBe(30);
    expect(timeout).toBeUndefined();
  });

  test('accepts a custom export interval', () => {
    const { interval } = metricsConfigSchema.validate({ interval: '10s' });
    expect(interval.asSeconds()).toBe(10);
  });
});
