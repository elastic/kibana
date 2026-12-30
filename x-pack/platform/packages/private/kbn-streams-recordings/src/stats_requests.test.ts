/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamsUnitStatsRequestSchema } from '@kbn/streams-schema';
import { readdirSync } from 'fs';
import { RECORDINGS_DIR } from './distributor/load_recording';
import { loadRecordingFiles } from './recordings';
import { componentsWithAllIncludes } from './stats_requests';

describe('componentsWithAllIncludes', () => {
  it('names every component and asks for the series of destinations and sources', () => {
    expect(
      componentsWithAllIncludes({
        sources: [{ id: 'input', type: 'otlp', supported_telemetry: ['logs'] }],
        destinations: [{ id: 'es-prod', type: 'elasticsearch', supported_telemetry: ['logs'] }],
        processors: [{ id: 'upper', type: 'transform', supported_telemetry: ['logs'] }],
      })
    ).toStrictEqual([
      { kind: 'destination', id: 'es-prod', include: { delivery_series: true } },
      { kind: 'processor', id: 'upper' },
      { kind: 'source', id: 'input', include: { requests_series: true } },
    ]);
  });

  it('names nothing for a unit without components', () => {
    expect(componentsWithAllIncludes({})).toStrictEqual([]);
  });

  it.each(readdirSync(RECORDINGS_DIR))('builds a valid stats request for %s', (name) => {
    const { unit } = loadRecordingFiles(name);

    expect(
      streamsUnitStatsRequestSchema.safeParse({ components: componentsWithAllIncludes(unit) })
        .success
    ).toBe(true);
  });
});
