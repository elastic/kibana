/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { hasUnitChanges, summarizeUnitChanges } from './summarize_unit_changes';

type UnitConfiguration = StreamsUnit.Configuration;

const dropDebug: NonNullable<UnitConfiguration['processors']>[number] = {
  id: 'drop-debug',
  type: 'filter',
  supported_telemetry: ['logs'],
  config: [{ name: 'condition', value: 'log.severity_number < 9' }],
};

const before: UnitConfiguration = {
  sources: [
    { id: 'otlp-in', type: 'otlp', supported_telemetry: ['logs'] },
    { id: 'bulk-in', type: 'async_bulk', supported_telemetry: ['logs'] },
  ],
  processors: [dropDebug],
  destinations: [{ id: 'es-logs', type: 'elasticsearch', supported_telemetry: ['logs'] }],
  pipelines: [
    {
      id: 'logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in', 'bulk-in'] },
        { name: 'processors', value: ['drop-debug'] },
        { name: 'destinations', value: ['es-logs'] },
      ],
    },
  ],
};

describe('summarizeUnitChanges', () => {
  it('finds nothing between a unit and itself', () => {
    const changes = summarizeUnitChanges(before, structuredClone(before));

    expect(hasUnitChanges(changes)).toBe(false);
    expect(changes.sources).toEqual({ added: [], removed: [], changed: [] });
  });

  it('names what a draft adds, removes and changes, per kind', () => {
    const after: UnitConfiguration = {
      sources: [before.sources[0]],
      processors: [
        { ...dropDebug, config: [{ name: 'condition', value: 'log.severity_number < 13' }] },
      ],
      destinations: [
        ...before.destinations,
        { id: 'es-errors', type: 'elasticsearch', supported_telemetry: ['logs'] },
      ],
      pipelines: [
        {
          ...before.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'processors', value: ['drop-debug'] },
            { name: 'destinations', value: ['es-logs', 'es-errors'] },
          ],
        },
      ],
    };

    const changes = summarizeUnitChanges(before, after);

    expect(hasUnitChanges(changes)).toBe(true);
    expect(changes).toEqual({
      sources: { added: [], removed: ['bulk-in'], changed: [] },
      processors: { added: [], removed: [], changed: ['drop-debug'] },
      destinations: { added: ['es-errors'], removed: [], changed: [] },
      pipelines: { added: [], removed: [], changed: ['logs'] },
    });
  });

  it('treats a unit without processors like one with none', () => {
    const { sources, destinations, pipelines } = before;
    const withoutProcessors: UnitConfiguration = { sources, destinations, pipelines };

    expect(
      hasUnitChanges(
        summarizeUnitChanges(withoutProcessors, { ...withoutProcessors, processors: [] })
      )
    ).toBe(false);
    expect(summarizeUnitChanges(withoutProcessors, before).processors).toEqual({
      added: ['drop-debug'],
      removed: [],
      changed: [],
    });
  });
});
