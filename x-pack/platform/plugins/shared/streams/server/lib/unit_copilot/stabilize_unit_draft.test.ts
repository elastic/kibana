/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { stabilizeUnitDraft } from './stabilize_unit_draft';

type UnitConfiguration = StreamsUnit.Configuration;

const current: UnitConfiguration = {
  sources: [
    { id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs', 'traces'] },
    { id: 'prom-in', type: 'prometheus_remote_write', supported_telemetry: ['metrics'] },
  ],
  processors: [
    {
      id: 'drop-health',
      type: 'filter',
      supported_telemetry: ['traces'],
      config: [{ name: 'conditions', value: [{ conditions: ['span.name == "health"'] }] }],
    },
  ],
  destinations: [
    {
      id: 'es-logs',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'index', telemetry: ['logs'], value: 'logs-app.otel-default' },
        { name: 'api_key', value: { credential: 'es-logs-api-key' } },
      ],
    },
    { id: 'es-traces', type: 'elasticsearch', supported_telemetry: ['traces'] },
  ],
  pipelines: [
    {
      id: 'logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'destinations', value: ['es-logs'] },
      ],
    },
    {
      id: 'traces',
      supported_telemetry: ['traces'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'processors', value: ['drop-health'] },
        { name: 'destinations', value: ['es-traces'] },
      ],
    },
  ],
};

describe('stabilizeUnitDraft', () => {
  it('returns a copy of the unit on the Map as the unit on the Map', () => {
    const copy: UnitConfiguration = JSON.parse(JSON.stringify(current));

    expect(stabilizeUnitDraft({ unit: copy, currentUnit: current })).toEqual(current);
  });

  it('puts back components whose config entries only changed order', () => {
    const [logs, traces] = current.pipelines;
    const [esLogs, esTraces] = current.destinations;
    const reordered: UnitConfiguration = {
      ...current,
      destinations: [{ ...esLogs, config: [...(esLogs.config ?? [])].reverse() }, esTraces],
      pipelines: [logs, { ...traces, config: [...traces.config].reverse() }],
    };

    const stable = stabilizeUnitDraft({ unit: reordered, currentUnit: current });

    expect(stable).toEqual(current);
    expect(stable.pipelines[1]).toBe(traces);
    expect(stable.destinations[0]).toBe(esLogs);
  });

  it('keeps the order of the Map and appends what the draft adds', () => {
    const added: UnitConfiguration['sources'][number] = {
      id: 'bulk-in',
      type: 'async_bulk',
      supported_telemetry: ['docs'],
    };
    const shuffled: UnitConfiguration = {
      ...current,
      sources: [added, ...[...current.sources].reverse()],
      pipelines: [...current.pipelines].reverse(),
    };

    const stable = stabilizeUnitDraft({ unit: shuffled, currentUnit: current });

    expect(stable.sources.map(({ id }) => id)).toEqual(['otlp-in', 'prom-in', 'bulk-in']);
    expect(stable.pipelines).toEqual(current.pipelines);
  });

  it('keeps a real change, and writes a pipeline in the order the Map writes it', () => {
    const [logs, traces] = current.pipelines;
    const changed: UnitConfiguration = {
      ...current,
      pipelines: [
        logs,
        {
          ...traces,
          config: [
            { name: 'destinations', value: ['es-traces'] },
            { name: 'sources', value: ['otlp-in'] },
          ],
        },
      ],
    };

    const stable = stabilizeUnitDraft({ unit: changed, currentUnit: current });

    expect(stable.pipelines[0]).toBe(logs);
    expect(stable.pipelines[1].config).toEqual([
      { name: 'sources', value: ['otlp-in'] },
      { name: 'destinations', value: ['es-traces'] },
    ]);
  });

  it('drops what the draft removes', () => {
    const [logs] = current.pipelines;
    const removed: UnitConfiguration = {
      ...current,
      processors: [],
      destinations: [current.destinations[0]],
      pipelines: [logs],
    };

    expect(stabilizeUnitDraft({ unit: removed, currentUnit: current })).toEqual(removed);
  });

  it('adds no empty processor list to a unit that has none', () => {
    const { processors, ...withoutProcessors } = current;
    const unit: UnitConfiguration = { ...withoutProcessors, pipelines: [current.pipelines[0]] };

    expect(
      stabilizeUnitDraft({ unit: { ...unit, processors: [] }, currentUnit: unit })
    ).not.toHaveProperty('processors');
  });

  it('does not treat a changed route order as the same pipeline', () => {
    const routed = (order: string[]): UnitConfiguration => ({
      ...current,
      pipelines: [
        {
          id: 'logs',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            {
              name: 'routes',
              value: order.map((service) => ({
                when: `resource.attributes["service.name"] == "${service}"`,
                destinations: ['es-logs'],
              })),
            },
          ],
        },
      ],
    });

    const stable = stabilizeUnitDraft({
      unit: routed(['b', 'a']),
      currentUnit: routed(['a', 'b']),
    });

    expect(stable).toEqual(routed(['b', 'a']));
  });
});
