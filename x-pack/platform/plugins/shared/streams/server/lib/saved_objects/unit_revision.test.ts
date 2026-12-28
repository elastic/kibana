/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import YAML from 'yaml';
import { getUnitRevision } from './unit_revision';

const unit: StreamsUnit.Configuration = {
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [{ id: 'out', type: 'debug', supported_telemetry: ['logs'] }],
  pipelines: [
    {
      id: 'first',
      supported_telemetry: ['logs'],
      config: [{ name: 'sources', value: ['app'] }],
    },
    {
      id: 'second',
      supported_telemetry: ['logs'],
      config: [{ name: 'destinations', value: ['out'] }],
    },
  ],
};

describe('getUnitRevision', () => {
  it('returns a SHA-256 hex digest', () => {
    expect(getUnitRevision(unit)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores the order of object keys', () => {
    const [source] = unit.sources;
    const reorderedKeys: StreamsUnit.Configuration = {
      pipelines: unit.pipelines,
      destinations: unit.destinations,
      sources: [
        { supported_telemetry: source.supported_telemetry, type: source.type, id: source.id },
      ],
    };

    expect(getUnitRevision(reorderedKeys)).toBe(getUnitRevision(unit));
  });

  it('gives a parsed YAML alias the revision of its JSON round trip', () => {
    const aliased = YAML.parse(`
sources:
  - id: one
    type: otlp
    supported_telemetry: &signals [logs]
  - id: two
    type: otlp
    supported_telemetry: *signals
destinations: []
pipelines: []
`) as StreamsUnit.Configuration;

    expect(aliased.sources[0].supported_telemetry).toBe(aliased.sources[1].supported_telemetry);
    expect(getUnitRevision(aliased)).toBe(getUnitRevision(JSON.parse(JSON.stringify(aliased))));
  });

  it('changes when a source is renamed', () => {
    const renamedSource: StreamsUnit.Configuration = {
      ...unit,
      sources: [{ ...unit.sources[0], id: 'renamed' }],
    };

    expect(getUnitRevision(renamedSource)).not.toBe(getUnitRevision(unit));
  });

  it('changes when the pipelines are reordered', () => {
    const reversedPipelines: StreamsUnit.Configuration = {
      ...unit,
      pipelines: [...unit.pipelines].reverse(),
    };

    expect(getUnitRevision(reversedPipelines)).not.toBe(getUnitRevision(unit));
  });
});
