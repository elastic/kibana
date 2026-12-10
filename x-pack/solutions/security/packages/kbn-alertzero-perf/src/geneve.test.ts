/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  DEFAULT_GENEVE_CHART,
  assertFinishWithin,
  parseObcLabels,
  renderGeneveSpec,
} from './geneve';

const labels = { division: 'engineering', org: 'security', team: 'alertzero', project: 'perf' };

describe('renderGeneveSpec', () => {
  it('renders the obc request with labels and explicit ports', () => {
    const spec = renderGeneveSpec({
      chart: DEFAULT_GENEVE_CHART,
      labels,
      triggersPerSecond: 2,
      esUrl: 'https://az-perf.es.example.com',
      kibanaUrl: 'https://az-perf.kb.example.com:9243/',
      apiKeySecret: 'projects/123/secrets/geneve-key',
      finishWithin: '24h',
    });

    expect(parse(spec)).toEqual({
      chart: DEFAULT_GENEVE_CHART,
      action: 'alerts',
      labels,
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

describe('parseObcLabels', () => {
  it('parses all four labels', () => {
    expect(
      parseObcLabels('division=engineering, org=security,team=alertzero,project=perf')
    ).toEqual(labels);
  });

  it('rejects a missing label', () => {
    expect(() => parseObcLabels('division=engineering,org=security,team=alertzero')).toThrow(
      'obc label "project"'
    );
  });

  it('rejects a label obc would refuse', () => {
    expect(() =>
      parseObcLabels('division=Engineering,org=security,team=alertzero,project=perf')
    ).toThrow('obc label "division"');
  });
});

describe('assertFinishWithin', () => {
  it.each(['30s', '45m', '24h', '20d', '1h30m', 'never'])('accepts %s', (value) => {
    expect(() => assertFinishWithin(value)).not.toThrow();
  });

  it.each(['', '24', '1 day', 'forever'])('rejects "%s"', (value) => {
    expect(() => assertFinishWithin(value)).toThrow('finish within');
  });
});
