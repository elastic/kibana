/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { listTrafficSources } from './sources';

const unitWith = (sources: StreamsUnit.Configuration['sources']): StreamsUnit.Configuration => ({
  sources,
  destinations: [],
  pipelines: [],
});

describe('listTrafficSources', () => {
  it('keeps the managed source types with the signals they declare', () => {
    const unit = unitWith([
      { id: 'shop', type: 'otlp', supported_telemetry: ['logs', 'traces'] },
      { id: 'prom', type: 'prometheus_remote_write', supported_telemetry: ['metrics'] },
      { id: 'events', type: 'async_bulk', supported_telemetry: ['docs'] },
    ]);

    expect(listTrafficSources(unit)).toEqual([
      { id: 'shop', type: 'otlp', signals: ['logs', 'traces'] },
      { id: 'prom', type: 'prometheus_remote_write', signals: ['metrics'] },
      { id: 'events', type: 'async_bulk', signals: ['docs'] },
    ]);
  });

  it('leaves out source types the backend has no endpoint for, and signals nothing generates', () => {
    const unit = unitWith([
      { id: 'syslog', type: 'syslog', supported_telemetry: ['logs'] },
      { id: 'profiles', type: 'otlp', supported_telemetry: ['profiles'] },
    ]);

    expect(listTrafficSources(unit)).toEqual([]);
  });
});
