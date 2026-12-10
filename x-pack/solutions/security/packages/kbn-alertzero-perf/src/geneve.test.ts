/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { DEFAULT_GENEVE_CHART, renderGeneveSpec } from './geneve';

describe('renderGeneveSpec', () => {
  it('renders the obc spec with explicit ports', () => {
    const spec = renderGeneveSpec({
      chart: DEFAULT_GENEVE_CHART,
      triggersPerSecond: 2,
      esUrl: 'https://az-perf.es.example.com',
      kibanaUrl: 'https://az-perf.kb.example.com:9243/',
      apiKeySecret: 'projects/123/secrets/geneve-key',
      finishWithin: '24h',
    });

    expect(parse(spec)).toEqual({
      chart: DEFAULT_GENEVE_CHART,
      action: 'alerts',
      inputs: {
        triggers_per_second: 2,
        target_es_url: 'https://az-perf.es.example.com:443',
        target_kibana_url: 'https://az-perf.kb.example.com:9243',
        target_api_key: 'projects/123/secrets/geneve-key',
      },
      finish_within: '24h',
    });
  });
});
