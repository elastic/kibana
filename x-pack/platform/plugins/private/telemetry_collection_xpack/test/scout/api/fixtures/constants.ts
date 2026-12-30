/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const USAGE_STATS_PATH = '/internal/telemetry/clusters/_stats';

export const INTERNAL_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '2',
};

// These specs assert on cluster-wide state that only a local server guarantees.
export const LOCAL_ONLY_TAGS = ['@local-stateful-classic'];

export const MONITORING_ARCHIVES = {
  multicluster: {
    path: 'x-pack/platform/test/fixtures/es_archives/monitoring/multicluster',
    indices: [
      '.monitoring-alerts-6',
      '.monitoring-es-6-2017.08.15',
      '.monitoring-kibana-6-2017.08.15',
      '.monitoring-logstash-6-2017.08.15',
    ],
    from: '2017-08-15T21:00:00.000Z',
    to: '2017-08-16T00:00:00.000Z',
  },
  basicCluster: {
    path: 'x-pack/platform/test/fixtures/es_archives/monitoring/basic_6.3.x',
    indices: ['.monitoring-es-6-2018.07.23', '.monitoring-kibana-6-2018.07.23'],
    from: '2018-07-23T22:54:59.087Z',
    to: '2018-07-23T22:55:05.933Z',
  },
} as const;
