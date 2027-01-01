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

describe('getDestinationNames', () => {
  it('tells the built-in apart from a user destination called Discard and from other sinks', () => {
    const unit = withDiscardDestination({
      sources: [],
      pipelines: [],
      destinations: [
        { id: 'discard', type: 'elasticsearch', name: 'Discard', supported_telemetry: ['logs'] },
        { id: 'hidden', type: 'nop', supported_telemetry: ['logs'] },
      ],
    });
    const names = getDestinationNames(unit);

    expect(names.get(DISCARD_DESTINATION_ID)).toBe(DISCARD_LABEL);
    expect(names.get('discard')).toBe('Discard (discard)');
    expect(unit.destinations?.filter((destination) => isHiddenSink(destination, unit))).toEqual([
      expect.objectContaining({ id: 'hidden' }),
    ]);
  });
});

type Config = StreamsUnit.Configuration['pipelines'][number]['config'];

const D = DISCARD_DESTINATION_ID;

const makeUnit = (config: Config, processorType = 'add_fields'): Unit => ({
  unit: {
    sources: [{ id: 's1', type: 'otlp', supported_telemetry: ['logs'] }],
    processors: [{ id: 'p1', type: processorType, supported_telemetry: ['logs'] }],
    destinations: [
      { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
      {
        id: D,
        type: 'nop',
        supported_telemetry: ['logs', 'metrics', 'traces', 'docs', 'profiles'],
      },
    ],
    pipelines: [{ id: 'main', supported_telemetry: ['logs'], config }],
  },
  ui_metadata: {},
});

const direct = (...destinations: string[]): Config => [
  { name: 'sources', value: ['s1'] },
  { name: 'destinations', value: destinations },
];
const rules = (...value: unknown[]): Config => [
  { name: 'sources', value: ['s1'] },
  { name: 'routes', value } as Config[number],
];

describe('getDiscardImpact', () => {
  const saved = makeUnit(direct('es'));

  it('needs no confirmation when nothing reaches Discard', () => {
    expect(getDiscardImpact(saved, makeUnit(direct('es')))).toEqual([]);
  });

  it('asks once for a new line, even through several paths', () => {
    const draft = makeUnit(rules({ destinations: [D] }, { when: 'true', destinations: [D] }));

    expect(getDiscardImpact(saved, draft)).toEqual(['s1']);
  });

  it("ignores an edit on another source's flow", () => {
    const withOtherFlow = (...destinations: string[]): Unit => {
      const { unit, ...rest } = makeUnit(direct('es', D));
      return {
        ...rest,
        unit: {
          ...unit,
          sources: [
            ...(unit.sources ?? []),
            { id: 's2', type: 'otlp', supported_telemetry: ['logs'] },
          ],
          destinations: [
            ...(unit.destinations ?? []),
            { id: 'other', type: 'nop', supported_telemetry: ['logs'] },
          ],
          pipelines: [
            ...unit.pipelines,
            {
              id: 'other',
              supported_telemetry: ['logs'],
              config: [
                { name: 'sources', value: ['s2'] },
                { name: 'destinations', value: destinations },
              ],
            },
          ],
        },
      };
    };

    expect(getDiscardImpact(withOtherFlow('es'), withOtherFlow('es', 'other'))).toEqual([]);
  });

  it('asks again when a condition, rule order, copy or move, or a processor changes', () => {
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

    const processed = rules({ processors: ['p1'], destinations: [D] });
    expect(getDiscardImpact(makeUnit(processed), makeUnit(processed, 'drop'))).toEqual(['s1']);
  });

  it("asks when removing an earlier rule's target exposes a later Discard rule", () => {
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
