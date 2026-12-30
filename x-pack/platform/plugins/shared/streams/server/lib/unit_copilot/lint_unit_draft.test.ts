/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { lintUnitDraft } from './lint_unit_draft';
import { emptyUnit } from './unit_fixtures';

type UnitConfiguration = StreamsUnit.Configuration;
type Processor = NonNullable<UnitConfiguration['processors']>[number];

const dropDebug: Processor = {
  id: 'drop-debug',
  name: 'Drop debug logs',
  type: 'filter',
  supported_telemetry: ['logs'],
  config: [{ name: 'conditions', value: [{ conditions: ['log.severity_number < 9'] }] }],
};

const unit: UnitConfiguration = {
  sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
  processors: [dropDebug],
  destinations: [
    {
      id: 'es-logs',
      name: 'Logs',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [{ name: 'api_key', value: { credential: 'es-logs-api-key' } }],
    },
  ],
  pipelines: [
    {
      id: 'otlp-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'processors', value: ['drop-debug'] },
        { name: 'destinations', value: ['es-logs'] },
      ],
    },
  ],
};

const codesOf = (diagnostics: StreamsUnit.Diagnostic[]): string[] =>
  diagnostics.map(({ code }) => code);

describe('lintUnitDraft', () => {
  it('finds nothing in a unit that is wired up', () => {
    expect(lintUnitDraft({ unit, currentUnit: emptyUnit })).toEqual({ errors: [], warnings: [] });
  });

  describe('processors nothing runs', () => {
    const unused: UnitConfiguration = {
      ...unit,
      pipelines: [
        {
          ...unit.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'destinations', value: ['es-logs'] },
          ],
        },
      ],
    };

    it('rejects one the draft adds', () => {
      const { errors } = lintUnitDraft({ unit: unused, currentUnit: emptyUnit });

      expect(codesOf(errors)).toEqual(['unused_processor']);
      expect(errors[0].message).toContain('"drop-debug"');
    });

    it('leaves one alone that was unused on the Map already', () => {
      expect(lintUnitDraft({ unit: unused, currentUnit: unused }).errors).toEqual([]);
    });
  });

  describe('scoped processor entries', () => {
    const scoped: UnitConfiguration = {
      ...unit,
      processors: [
        { ...dropDebug, config: [{ ...(dropDebug.config ?? [])[0], telemetry: ['logs'] }] },
      ],
    };

    it('rejects one the draft adds', () => {
      expect(codesOf(lintUnitDraft({ unit: scoped, currentUnit: emptyUnit }).errors)).toEqual([
        'scoped_processor_entry',
      ]);
    });
  });

  describe('renamed ids', () => {
    const renamed: UnitConfiguration = {
      ...unit,
      destinations: [{ ...unit.destinations[0], id: 'es-app-logs', name: 'App logs' }],
      pipelines: [
        {
          ...unit.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'processors', value: ['drop-debug'] },
            { name: 'destinations', value: ['es-app-logs'] },
          ],
        },
      ],
    };

    it('rejects an existing component that comes back under another id', () => {
      const { errors } = lintUnitDraft({ unit: renamed, currentUnit: unit });

      expect(codesOf(errors)).toEqual(['renamed_id']);
      expect(errors[0].message).toContain('"es-logs" became "es-app-logs"');
    });

    it('accepts a new name under the same id', () => {
      const relabelled: UnitConfiguration = {
        ...unit,
        destinations: [{ ...unit.destinations[0], name: 'App logs' }],
      };

      expect(lintUnitDraft({ unit: relabelled, currentUnit: unit }).errors).toEqual([]);
    });
  });

  describe('existing components rebuilt under a new id', () => {
    it('rejects a processor that is rewritten under another id in the same pipeline', () => {
      const [pipeline] = unit.pipelines;
      const rewritten: UnitConfiguration = {
        ...unit,
        processors: [{ ...dropDebug, id: 'drop-debug-and-trace', config: [] }],
        pipelines: [
          {
            ...pipeline,
            config: [
              { name: 'sources', value: ['otlp-in'] },
              { name: 'processors', value: ['drop-debug-and-trace'] },
              { name: 'destinations', value: ['es-logs'] },
            ],
          },
        ],
      };

      const { errors } = lintUnitDraft({ unit: rewritten, currentUnit: unit });

      expect(codesOf(errors)).toEqual(['replaced_processor']);
      expect(errors[0].message).toContain('"drop-debug" was replaced by "drop-debug-and-trace"');
    });

    it('rejects a pipeline that is rebuilt under another id', () => {
      const [pipeline] = unit.pipelines;
      const rebuilt: UnitConfiguration = {
        ...unit,
        pipelines: [{ ...pipeline, id: 'logs-to-elasticsearch' }],
      };

      const { errors } = lintUnitDraft({ unit: rebuilt, currentUnit: unit });

      expect(codesOf(errors)).toEqual(['replaced_pipeline']);
      expect(errors[0].message).toContain('"otlp-logs" was replaced by "logs-to-elasticsearch"');
    });
  });

  describe('routing that only splits by signal', () => {
    const metrics: UnitConfiguration['destinations'][number] = {
      id: 'es-metrics',
      type: 'elasticsearch',
      supported_telemetry: ['metrics'],
    };
    const routed = (
      destinations: UnitConfiguration['destinations'],
      routes: Array<{
        telemetry?: Array<'logs' | 'metrics'>;
        when?: string;
        destinations: string[];
      }>
    ): UnitConfiguration => ({
      sources: [{ id: 'otlp-in', type: 'otlp', supported_telemetry: ['logs', 'metrics'] }],
      destinations,
      pipelines: [
        {
          id: 'otlp',
          supported_telemetry: ['logs', 'metrics'],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'routes', value: routes },
          ],
        },
      ],
    });
    const bySignal = [
      { telemetry: ['logs' as const], destinations: ['es-logs'] },
      { telemetry: ['metrics' as const], destinations: ['es-metrics'] },
    ];

    it('rejects rules that do what a list of destinations does', () => {
      const split = routed([unit.destinations[0], metrics], bySignal);

      expect(codesOf(lintUnitDraft({ unit: split, currentUnit: emptyUnit }).errors)).toEqual([
        'routing_not_needed',
      ]);
      expect(lintUnitDraft({ unit: split, currentUnit: split }).errors).toEqual([]);
    });

    it('accepts rules with a condition', () => {
      const conditional = routed(
        [unit.destinations[0], metrics],
        [
          { when: 'log.severity_number >= 17', destinations: ['es-logs'] },
          { destinations: ['es-logs', 'es-metrics'] },
        ]
      );

      expect(lintUnitDraft({ unit: conditional, currentUnit: emptyUnit }).errors).toEqual([]);
    });
  });

  describe('warnings', () => {
    it('names new sources and destinations that nothing is wired to', () => {
      const dangling: UnitConfiguration = {
        ...unit,
        sources: [
          ...unit.sources,
          { id: 'bulk-in', type: 'async_bulk', supported_telemetry: ['docs'] },
        ],
        destinations: [
          ...unit.destinations,
          { id: 'es-docs', type: 'elasticsearch', supported_telemetry: ['docs'] },
        ],
      };

      const { errors, warnings } = lintUnitDraft({ unit: dangling, currentUnit: unit });

      expect(errors).toEqual([]);
      expect(codesOf(warnings)).toEqual(['unconnected_source', 'unconnected_destination']);
      expect(warnings[0].message).toContain('"bulk-in"');
      expect(warnings[1].message).toContain('"es-docs"');
    });

    it('says when a new set of rules drops what matches none of them', () => {
      const dropping: UnitConfiguration = {
        ...unit,
        pipelines: [
          {
            ...unit.pipelines[0],
            config: [
              { name: 'sources', value: ['otlp-in'] },
              { name: 'processors', value: ['drop-debug'] },
              {
                name: 'routes',
                value: [{ when: 'log.severity_number >= 17', destinations: ['es-logs'] }],
              },
            ],
          },
        ],
      };

      expect(codesOf(lintUnitDraft({ unit: dropping, currentUnit: unit }).warnings)).toEqual([
        'records_dropped',
      ]);
      expect(lintUnitDraft({ unit: dropping, currentUnit: dropping }).warnings).toEqual([]);
    });
  });
});
