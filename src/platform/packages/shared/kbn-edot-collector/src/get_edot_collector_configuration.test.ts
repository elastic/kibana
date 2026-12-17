/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getEdotCollectorConfig,
  getEdotCollectorConfiguration,
} from './get_edot_collector_configuration';

const params = {
  elasticsearchEndpoint: 'http://localhost:9200',
  username: 'elastic',
  password: 'changeme',
};

describe('getEdotCollectorConfig', () => {
  it('omits the removed elasticsearch mapping.mode setting', () => {
    const config = getEdotCollectorConfig(params);
    const exporters = config.exporters as {
      elasticsearch: Record<string, unknown>;
    };

    expect(exporters.elasticsearch.endpoint).toBe(params.elasticsearchEndpoint);
    expect(exporters.elasticsearch.mapping).toBeUndefined();
    expect(getEdotCollectorConfiguration(params)).not.toMatch(/mapping:\s*\n\s*mode:/);
  });
});
