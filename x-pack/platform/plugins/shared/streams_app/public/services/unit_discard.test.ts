/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DISCARD_DESTINATION_ID, withDiscardDestination } from '@kbn/streams-schema';
import type { StreamsUnit } from '@kbn/streams-schema';
import { removeComponentFromPipelines } from './unit_connections';
import type { Unit } from './unit_repository';
import { DISCARD_LABEL, getDestinationNames, getDiscardImpact, isHiddenSink } from './unit_discard';

const base: StreamsUnit.Configuration = {
  sources: [],
  pipelines: [],
  destinations: [
    { id: 'discard', type: 'elasticsearch', name: 'Discard', supported_telemetry: ['logs'] },
    { id: 'hidden', type: 'nop', supported_telemetry: ['logs'] },
  ],
};

describe('unit discard names', () => {
  it('tells the built-in apart from a user destination called Discard and from other sinks', () => {
    const unit = withDiscardDestination(base);
    const names = getDestinationNames(unit);

    expect(names.get(DISCARD_DESTINATION_ID)).toBe(DISCARD_LABEL);
    expect(names.get('discard')).toBe('Discard (discard)');
    expect(names.get('hidden')).toBe('hidden');
    expect(unit.destinations?.filter((destination) => isHiddenSink(destination, unit))).toEqual([
      expect.objectContaining({ id: 'hidden' }),
    ]);
  });

  it('never treats a conflicting declaration as the built-in', () => {
    const unit: StreamsUnit.Configuration = {
      ...base,
      destinations: [{ id: DISCARD_DESTINATION_ID, type: 'nop', supported_telemetry: ['logs'] }],
    };

    expect(getDestinationNames(unit).get(DISCARD_DESTINATION_ID)).toBe(DISCARD_DESTINATION_ID);
    expect(isHiddenSink(unit.destinations![0], unit)).toBe(true);
  });
});

type Config = StreamsUnit.Configuration['pipelines'][number]['config'];

const D = DISCARD_DESTINATION_ID;

const makeUnit = (config: Config, overrides: Partial<StreamsUnit.Configuration> = {}): Unit => ({
  unit: {
    sources: [
      { id: 's1', type: 'otlp', supported_telemetry: ['logs'] },
      { id: 's2', type: 'otlp', supported_telemetry: ['logs'] },
    ],
    processors: [{ id: 'p1', type: 'add_fields', supported_telemetry: ['logs'] }],
    destinations: [
      { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
      { id: 'other', type: 'nop', supported_telemetry: ['logs'] },
      {
        id: D,
        type: 'nop',
        supported_telemetry: ['logs', 'metrics', 'traces', 'docs', 'profiles'],
      },
    ],
    pipelines: [{ id: 'main', supported_telemetry: ['logs'], config }],
    ...overrides,
  },
  ui_metadata: {},
});

const feed = (sources: string[], ...rest: Config): Config => [
  { name: 'sources', value: sources },
  ...rest,
];
const to = (...destinations: string[]): Config => [{ name: 'destinations', value: destinations }];

describe('getDiscardImpact', () => {
  const saved = makeUnit(feed(['s1'], ...to('es')));

  it.each([
    ['the seed alone', makeUnit(feed(['s1'], ...to('es')))],
    [
      'a display rename',
      {
        ...makeUnit(feed(['s1'], ...to('es'))),
        unit: {
          ...makeUnit(feed(['s1'], ...to('es'))).unit,
          sources: [
            { id: 's1', name: 'Renamed', type: 'otlp', supported_telemetry: ['logs' as const] },
            { id: 's2', type: 'otlp', supported_telemetry: ['logs' as const] },
          ],
        },
      },
    ],
    ['another nop only', makeUnit(feed(['s1'], ...to('es', 'other')))],
  ])('needs no confirmation for %s', (_, draft) => {
    expect(getDiscardImpact(saved, draft)).toEqual([]);
  });

  it('needs no confirmation when the last path to Discard is removed', () => {
    const before = makeUnit(feed(['s1'], ...to('es', D)));
    expect(getDiscardImpact(before, makeUnit(feed(['s1'], ...to('es'))))).toEqual([]);
  });

  it('asks once for a new line, even through several paths', () => {
    const draft = makeUnit(
      feed(['s1'], {
        name: 'routes',
        value: [{ destinations: [D] }, { when: 'true', destinations: [D] }],
      })
    );
    expect(getDiscardImpact(saved, draft)).toEqual(['s1']);
  });

  it('asks about the new source only when it joins an unchanged shared pipeline', () => {
    const before = makeUnit(feed(['s1'], ...to('es', D)));
    const draft = makeUnit(feed(['s1', 's2'], ...to('es', D)));
    expect(getDiscardImpact(before, draft)).toEqual(['s2']);
  });

  it("ignores an edit on another source's flow", () => {
    const before = makeUnit(feed(['s1'], ...to('es', D)), {
      pipelines: [
        { id: 'main', supported_telemetry: ['logs'], config: feed(['s1'], ...to('es', D)) },
        { id: 'other', supported_telemetry: ['logs'], config: feed(['s2'], ...to('es')) },
      ],
    });
    const draft = makeUnit(feed(['s1'], ...to('es', D)), {
      pipelines: [
        { id: 'main', supported_telemetry: ['logs'], config: feed(['s1'], ...to('es', D)) },
        { id: 'other', supported_telemetry: ['logs'], config: feed(['s2'], ...to('es', 'other')) },
      ],
    });
    expect(getDiscardImpact(before, draft)).toEqual([]);
  });

  it('asks when a condition, rule order, copy or move, or a processor changes', () => {
    const rules = (...value: unknown[]): Config =>
      feed(['s1'], { name: 'routes', value } as Config[number]);
    const before = makeUnit(rules({ when: 'a', destinations: [D] }, { destinations: ['es'] }));
    const changed = [
      rules({ when: 'b', destinations: [D] }, { destinations: ['es'] }),
      rules({ destinations: ['es'] }, { when: 'a', destinations: [D] }),
      rules({ when: 'a', action: 'move', destinations: [D] }, { destinations: ['es'] }),
      rules({ when: 'a', processors: ['p1'], destinations: [D] }, { destinations: ['es'] }),
    ];
    for (const config of changed) {
      expect(getDiscardImpact(before, makeUnit(config))).toEqual(['s1']);
    }
    const withProcessor = (type: string) =>
      makeUnit(feed(['s1'], { name: 'processors', value: ['p1'] }, ...to('es', D)), {
        processors: [{ id: 'p1', type, supported_telemetry: ['logs'] }],
      });
    expect(getDiscardImpact(withProcessor('add_fields'), withProcessor('drop'))).toEqual(['s1']);
  });

  it('asks when a parallel Elasticsearch path is removed and Discard stays', () => {
    const before = makeUnit(feed(['s1'], ...to('es', D)));
    const draft = makeUnit(feed(['s1'], ...to(D)));
    expect(getDiscardImpact(before, draft)).toEqual(['s1']);
  });

  it("asks when removing an earlier rule's target exposes a later Discard rule", () => {
    const rules = (...value: unknown[]): Config =>
      feed(['s1'], { name: 'routes', value } as Config[number]);
    const before = makeUnit(
      rules({ when: 'a', action: 'move', destinations: ['es'] }, { destinations: [D] })
    );
    const draft = removeComponentFromPipelines(
      {
        ...before,
        unit: {
          ...before.unit,
          destinations: before.unit.destinations?.filter(({ id }) => id !== 'es'),
        },
      },
      'es',
      before
    );
    expect(getDiscardImpact(before, draft)).toEqual(['s1']);
  });
});
