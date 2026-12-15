/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from './unit_repository';
import type { RouteRule } from './unit_pipeline';
import type { ProcessingNodeRef } from './unit_graph';
import {
  connectLine,
  disconnectLine,
  getNewRoutingRules,
  isolateSourceLine,
  moveLine,
  routeLine,
  toPublishedUnit,
  writePipelineRoutes,
} from './unit_connections';
import { applyProcessingDraft } from './unit_processing';
import { getUnitProblems } from './unit_problems';
import {
  diffUnits,
  recordRoutingSignalEdit,
  type EndpointRef,
  type RoutingSignalEdits,
  type UnitChange,
} from './unit_changes';

const savedUnit = (): Unit => ({
  unit: {
    sources: [
      { id: 'src', name: 'US Store', type: 'otlp', supported_telemetry: ['logs'] },
      { id: 'src2', type: 'otlp', supported_telemetry: ['logs'] },
    ],
    destinations: [
      { id: 'es', name: 'logs-default', type: 'elasticsearch', supported_telemetry: ['logs'] },
      { id: 'es2', type: 'elasticsearch', supported_telemetry: ['logs'] },
    ],
    pipelines: [
      {
        id: 'p-src',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'destinations', value: ['es'] },
        ],
      },
    ],
  },
  ui_metadata: {},
});

const processor = {
  type: 'add_fields',
  supported_telemetry: ['logs' as const],
  config: [
    {
      name: 'fields',
      value: [{ action: 'upsert', location: 'attributes', path: 'team', value: 'x' }],
    },
  ],
};

const withProcessors = (unit: Unit, pipelineId: string, count = 1): Unit => {
  const result = applyProcessingDraft(
    unit,
    { kind: 'pipeline', pipelineId },
    Array.from({ length: count }, () => processor)
  );
  if (!result.ok) {
    throw new Error('Expected the processors to apply');
  }
  return result.unit;
};

const addSource = (unit: Unit, id: string): Unit => ({
  ...unit,
  unit: {
    ...unit.unit,
    sources: [...unit.unit.sources, { id, name: id, type: 'otlp', supported_telemetry: ['logs'] }],
  },
});

const addDestination = (unit: Unit, id: string): Unit => ({
  ...unit,
  unit: {
    ...unit.unit,
    destinations: [
      ...(unit.unit.destinations ?? []),
      { id, name: id, type: 'elasticsearch', supported_telemetry: ['logs'] },
    ],
  },
});

const removeDestination = (unit: Unit, id: string): Unit => {
  const withoutLines = disconnectLine(
    unit,
    { kind: 'source', id: 'src' },
    { kind: 'destination', id }
  );
  return {
    ...withoutLines,
    unit: {
      ...withoutLines.unit,
      destinations: (withoutLines.unit.destinations ?? []).filter((d) => d.id !== id),
    },
  };
};

const routedUnit = (): Unit => {
  const unit = savedUnit();
  const line = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };
  const routes = getNewRoutingRules(unit, line);
  return routeLine(unit, line, routes);
};

const routingPipelineId = (unit: Unit): string => {
  const pipeline = unit.unit.pipelines.find(({ config }) =>
    config.some(({ name }) => name === 'routes')
  );
  if (!pipeline) {
    throw new Error('Expected a routing pipeline');
  }
  return pipeline.id;
};

const routesOf = (unit: Unit, pipelineId: string): RouteRule[] =>
  (unit.unit.pipelines.find(({ id }) => id === pipelineId)?.config ?? []).flatMap((entry) =>
    entry.name === 'routes' ? entry.value : []
  );

describe('diffUnits', () => {
  it('finds nothing for the same unit or an equal copy', () => {
    const unit = savedUnit();
    expect(diffUnits(unit, unit)).toEqual([]);
    expect(diffUnits(unit, structuredClone(unit))).toEqual([]);
  });

  it('lists a source that is not on the saved unit as added', () => {
    const saved = savedUnit();
    expect(diffUnits(saved, addSource(saved, 'new-src'))).toEqual<UnitChange[]>([
      { kind: 'source', op: 'added', id: 'new-src', name: 'new-src' },
    ]);
  });

  it('counts a new destination and its line separately', () => {
    const saved = savedUnit();
    const unsaved = connectLine(
      addDestination(saved, 'es3'),
      { kind: 'source', id: 'src2' },
      { kind: 'destination', id: 'es3' }
    );
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'destination', op: 'added', id: 'es3', name: 'es3' },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'destination', id: 'es3' },
      },
    ]);
  });

  it('counts a removed destination once, with its lines', () => {
    const saved = savedUnit();
    expect(diffUnits(saved, removeDestination(saved, 'es'))).toEqual<UnitChange[]>([
      { kind: 'destination', op: 'removed', id: 'es', name: 'logs-default' },
    ]);
  });

  it('counts a moved line as two rows', () => {
    const saved = savedUnit();
    const unsaved = connectLine(
      disconnectLine(saved, { kind: 'source', id: 'src' }, { kind: 'destination', id: 'es' }),
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'es2' }
    );
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src' },
        to: { kind: 'destination', id: 'es2' },
      },
      {
        kind: 'connection',
        op: 'removed',
        from: { kind: 'source', id: 'src' },
        to: { kind: 'destination', id: 'es' },
      },
    ]);
  });

  it('counts routing added on a line as one row', () => {
    const saved = savedUnit();
    const unsaved = routedUnit();
    const changes = diffUnits(saved, unsaved);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'routing', op: 'added' });
  });

  it('names the rules a routing edit added', () => {
    const saved = routedUnit();
    const pipelineId = routingPipelineId(saved);
    const rules = routesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      ...rules,
      { ...rules[0], when: 'attributes.a == 1' } as RouteRule,
    ]);
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      {
        kind: 'routing',
        op: 'edited',
        pipelineId,
        newRuleLines: [{ ruleIndex: rules.length, target: { kind: 'destination', id: 'es' } }],
      },
    ]);
  });

  it('tells added, edited and removed processing apart', () => {
    const saved = savedUnit();
    const slot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-src' };
    const processed = withProcessors(saved, 'p-src');
    expect(diffUnits(saved, processed)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot },
    ]);
    expect(diffUnits(processed, withProcessors(processed, 'p-src', 2))).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'edited', slot },
    ]);
    const cleared = applyProcessingDraft(processed, slot, []);
    if (!cleared.ok) {
      throw new Error('Expected the processors to clear');
    }
    expect(diffUnits(processed, cleared.unit)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'removed', slot },
    ]);
  });

  it('names a processing row by its pipeline name, and never by its id', () => {
    const saved = savedUnit();
    const slot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-src' };
    const named: Unit = {
      ...saved,
      unit: {
        ...saved.unit,
        pipelines: saved.unit.pipelines.map((pipeline) => ({ ...pipeline, name: ' Main ' })),
      },
    };
    expect(diffUnits(named, withProcessors(named, 'p-src'))).toStrictEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot, name: 'Main' },
    ]);
    expect(diffUnits(saved, withProcessors(saved, 'p-src'))).toStrictEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot },
    ]);
  });

  describe('signals of a routing node', () => {
    const allSignals = (): Unit => {
      const unit = savedUnit();
      return {
        ...unit,
        unit: {
          ...unit.unit,
          sources: unit.unit.sources.map((source) =>
            source.id === 'src' ? { ...source, supported_telemetry: ['logs', 'metrics'] } : source
          ),
          destinations: (unit.unit.destinations ?? []).map((destination) =>
            destination.id === 'es'
              ? { ...destination, supported_telemetry: ['logs', 'metrics'] }
              : destination
          ),
          pipelines: unit.unit.pipelines.map((pipeline) => ({
            ...pipeline,
            supported_telemetry: ['logs', 'metrics'],
          })),
        },
      } as Unit;
    };
    const routedAllSignals = (): Unit => {
      const unit = allSignals();
      const line = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };
      return toPublishedUnit(routeLine(unit, line, getNewRoutingRules(unit, line)));
    };
    // What the routing flyout stages when the only rule is limited to logs.
    const limitToLogs = (unit: Unit): Unit => {
      const pipelineId = routingPipelineId(unit);
      return writePipelineRoutes(unit, pipelineId, routesOf(unit, pipelineId), ['logs']);
    };

    /** What the canvas records for a flyout Apply from `before` to `after`. */
    const applied = (
      before: Unit,
      after: Unit,
      pipelineId: string,
      edits?: RoutingSignalEdits
    ): RoutingSignalEdits | undefined => recordRoutingSignalEdit(edits, pipelineId, before, after);
    const withEdits = (routingSignalEdits: RoutingSignalEdits | undefined) => ({
      routingSignalEdits,
    });

    it('still lists a signal change made in the routing flyout next to another change', () => {
      const saved = routedAllSignals();
      const unsaved = connectLine(
        limitToLogs(saved),
        { kind: 'source', id: 'src2' },
        { kind: 'destination', id: 'es2' }
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src2' },
          to: { kind: 'destination', id: 'es2' },
        },
        { kind: 'other' },
      ]);
    });

    it('lists a routing flyout signal change next to a new line into the same routing node', () => {
      const saved = routedAllSignals();
      const pipelineId = routingPipelineId(saved);
      const connected = connectLine(
        saved,
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: pipelineId }
      );
      expect(diffUnits(saved, connected)).toEqual<UnitChange[]>([
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src2' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
      const narrowed = limitToLogs(connected);
      expect(
        diffUnits(saved, narrowed, withEdits(applied(connected, narrowed, pipelineId)))
      ).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src2' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
    });

    it('reads the signal edits of a routing node with the id constructor', () => {
      const routed = routedAllSignals();
      const saved: Unit = JSON.parse(
        JSON.stringify(routed).split(routingPipelineId(routed)).join('constructor')
      );
      expect(routingPipelineId(saved)).toBe('constructor');
      const unsaved = limitToLogs(saved);

      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([{ kind: 'other' }]);
      expect(diffUnits(saved, unsaved, withEdits(applied(saved, unsaved, 'constructor')))).toEqual<
        UnitChange[]
      >([
        {
          kind: 'routing',
          op: 'edited',
          pipelineId: 'constructor',
          newRuleLines: [],
        },
      ]);
    });

    it('lists no routing row once a second Apply gives the dropped signal back', () => {
      const saved = routedAllSignals();
      const pipelineId = routingPipelineId(saved);
      const narrowed = limitToLogs(saved);
      const first = applied(saved, narrowed, pipelineId);
      expect(first).toEqual({ [pipelineId]: { removed: ['metrics'], added: [] } });
      const restored = writePipelineRoutes(narrowed, pipelineId, routesOf(narrowed, pipelineId), [
        'logs',
        'metrics',
      ]);
      const second = applied(narrowed, restored, pipelineId, first);
      expect(second).toBeUndefined();
      expect(diffUnits(saved, restored, withEdits(second))).toEqual<UnitChange[]>([]);
    });

    it('lists no routing row once the only source sending a dropped signal is disconnected', () => {
      const routed = routedAllSignals();
      const pipelineId = routingPipelineId(routed);
      const node = { kind: 'pipeline', id: pipelineId } as const;
      const saved = connectLine(routed, { kind: 'source', id: 'src2' }, node);
      const narrowed = limitToLogs(saved);
      const unsaved = disconnectLine(narrowed, { kind: 'source', id: 'src' }, node);
      expect(diffUnits(saved, unsaved, withEdits(applied(saved, narrowed, pipelineId)))).toEqual<
        UnitChange[]
      >([
        {
          kind: 'connection',
          op: 'removed',
          from: { kind: 'source', id: 'src' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
    });

    it('lists one routing row when a signal edit carries over to a delegated pipeline', () => {
      const unit = allSignals();
      const saved = toPublishedUnit({
        ...unit,
        unit: {
          ...unit.unit,
          pipelines: [
            {
              id: 'r',
              supported_telemetry: ['logs', 'metrics'],
              config: [
                { name: 'sources', value: ['src'] },
                { name: 'routes', value: [{ when: 'attributes.a == 1', pipelines: ['q'] }] },
              ],
            },
            {
              id: 'q',
              supported_telemetry: ['logs', 'metrics'],
              config: [{ name: 'destinations', value: ['es'] }],
            },
          ],
        },
      });
      const unsaved = limitToLogs(saved);
      expect(diffUnits(saved, unsaved, withEdits(applied(saved, unsaved, 'r')))).toEqual<
        UnitChange[]
      >([{ kind: 'routing', op: 'edited', pipelineId: 'r', newRuleLines: [] }]);
    });

    describe('a delegated child routing node whose signals are limited', () => {
      const delegatingToChild = (): Unit => {
        const unit = allSignals();
        return toPublishedUnit({
          ...unit,
          unit: {
            ...unit.unit,
            pipelines: [
              {
                id: 'r',
                supported_telemetry: ['logs', 'metrics'],
                config: [
                  { name: 'sources', value: ['src'] },
                  { name: 'routes', value: [{ when: 'attributes.a == 1', pipelines: ['q'] }] },
                ],
              },
              {
                id: 'q',
                supported_telemetry: ['logs', 'metrics'],
                config: [{ name: 'routes', value: [{ destinations: ['es'] }] }],
              },
            ],
          },
        });
      };
      const limitPipelineToLogs = (unit: Unit, pipelineId: string): Unit =>
        writePipelineRoutes(unit, pipelineId, routesOf(unit, pipelineId), ['logs']);

      it('lists only the child routing row, which covers the parent it narrows', () => {
        const saved = delegatingToChild();
        const unsaved = limitPipelineToLogs(saved, 'q');
        expect(diffUnits(saved, unsaved, withEdits(applied(saved, unsaved, 'q')))).toEqual<
          UnitChange[]
        >([{ kind: 'routing', op: 'edited', pipelineId: 'q', newRuleLines: [] }]);
      });

      it('still lists a parent with a signal edit of its own', () => {
        const saved = delegatingToChild();
        const unsaved = limitPipelineToLogs(saved, 'r');
        expect(diffUnits(saved, unsaved, withEdits(applied(saved, unsaved, 'r')))).toEqual<
          UnitChange[]
        >([{ kind: 'routing', op: 'edited', pipelineId: 'r', newRuleLines: [] }]);
      });
    });
  });

  describe('rules edited together with a reorder or a delete', () => {
    const twoProcessedRules = () => {
      const base = routedUnit();
      const pipelineId = routingPipelineId(base);
      const [rule] = routesOf(base, pipelineId);
      let unit = writePipelineRoutes(base, pipelineId, [
        { ...rule, when: 'attributes.a == 1' } as RouteRule,
        { ...rule, when: 'attributes.b == 1' } as RouteRule,
      ]);
      for (const routeIndex of [0, 1]) {
        const result = applyProcessingDraft(unit, { kind: 'route', pipelineId, routeIndex }, [
          processor,
        ]);
        if (!result.ok) {
          throw new Error('Expected the route processors to apply');
        }
        unit = result.unit;
      }
      return { saved: unit, pipelineId, rules: routesOf(unit, pipelineId) };
    };

    it('does not report processing when two rules swap conditions and keep their processors', () => {
      const { saved, pipelineId, rules } = twoProcessedRules();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[0], when: rules[1].when } as RouteRule,
        { ...rules[1], when: rules[0].when } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
      ]);
    });

    it('does not report processing when one rule is deleted and the other edited', () => {
      const { saved, pipelineId, rules } = twoProcessedRules();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[1], when: 'attributes.b == 2' } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
      ]);
    });
  });

  it('names only the target an edited rule gained', () => {
    const saved = routedUnit();
    const pipelineId = routingPipelineId(saved);
    const [rule] = routesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.a == 1', destinations: ['es', 'es2'] } as RouteRule,
    ]);
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      {
        kind: 'routing',
        op: 'edited',
        pipelineId,
        newRuleLines: [{ ruleIndex: 0, target: { kind: 'destination', id: 'es2' } }],
      },
    ]);
  });

  it('pairs an edited rule without processors with the saved rule of the same target', () => {
    const base = routedUnit();
    const pipelineId = routingPipelineId(base);
    const [rule] = routesOf(base, pipelineId);
    const saved = writePipelineRoutes(base, pipelineId, [
      { ...rule, when: 'attributes.a == 1' } as RouteRule,
      { ...rule, when: 'attributes.b == 1', destinations: ['es2'] } as RouteRule,
    ]);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.b == 2', destinations: ['es2'] } as RouteRule,
    ]);
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
    ]);
  });

  describe('a processed rule whose processors are gone', () => {
    const oneProcessedRule = () => {
      const base = routedUnit();
      const pipelineId = routingPipelineId(base);
      const [rule] = routesOf(base, pipelineId);
      const result = applyProcessingDraft(
        writePipelineRoutes(base, pipelineId, [
          { ...rule, when: 'attributes.a == 1', destinations: ['es'] } as RouteRule,
        ]),
        { kind: 'route', pipelineId, routeIndex: 0 },
        [processor]
      );
      if (!result.ok) {
        throw new Error('Expected the route processors to apply');
      }
      return { saved: result.unit, pipelineId, rule };
    };

    it('does not report processing when a rule with processors is replaced by an unrelated rule', () => {
      const { saved, pipelineId, rule } = oneProcessedRule();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rule, when: 'attributes.b == 1', destinations: ['es2'] } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'routing',
          op: 'edited',
          pipelineId,
          newRuleLines: [{ ruleIndex: 0, target: { kind: 'destination', id: 'es2' } }],
        },
      ]);
    });

    it('still reports removed processors when the rule keeps its target and gets a new condition', () => {
      const { saved, pipelineId, rule } = oneProcessedRule();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rule, when: 'attributes.a == 2', destinations: ['es'] } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
        {
          kind: 'processing',
          op: 'removed',
          slot: { kind: 'route', pipelineId, routeIndex: 0 },
          savedRouteIndex: 0,
        },
      ]);
    });
  });

  it('lists a new line into a node whose processing was edited', () => {
    const saved = withProcessors(savedUnit(), 'p-src');
    const edited = withProcessors(saved, 'p-src', 2);
    const unsaved = connectLine(
      edited,
      { kind: 'source', id: 'src2' },
      { kind: 'pipeline', id: 'p-src' }
    );
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      {
        kind: 'processing',
        op: 'edited',
        slot: { kind: 'pipeline', pipelineId: 'p-src' },
      },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'pipeline', pipelineId: 'p-src' },
      },
    ]);
  });

  it('lists a new line into a node whose processing was added', () => {
    const saved = savedUnit();
    const unsaved = connectLine(
      withProcessors(saved, 'p-src'),
      { kind: 'source', id: 'src2' },
      { kind: 'pipeline', id: 'p-src' }
    );
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId: 'p-src' } },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'pipeline', pipelineId: 'p-src' },
      },
    ]);
  });

  it('lists a new line out of a node whose processing was added', () => {
    const saved = savedUnit();
    const unsaved = connectLine(
      withProcessors(saved, 'p-src'),
      { kind: 'processing', ref: { kind: 'pipeline', pipelineId: 'p-src' } },
      { kind: 'destination', id: 'es2' }
    );
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId: 'p-src' } },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'pipeline', pipelineId: 'p-src' },
        to: { kind: 'destination', id: 'es2' },
      },
    ]);
  });

  it('lists the lines of processing added on a new flow', () => {
    const saved = savedUnit();
    const drawn = connectLine(
      saved,
      { kind: 'source', id: 'src2' },
      { kind: 'destination', id: 'es2' }
    );
    const pipelineId = drawn.unit.pipelines.find(({ config }) =>
      config.some(({ name, value }) => name === 'sources' && value.includes('src2'))
    )?.id;
    if (!pipelineId) {
      throw new Error('Expected a pipeline for the new line');
    }
    expect(diffUnits(saved, withProcessors(drawn, pipelineId))).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId } },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'pipeline', pipelineId },
      },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'pipeline', pipelineId },
        to: { kind: 'destination', id: 'es2' },
      },
    ]);
  });

  it('lists the lines out of added processing that merges two flows', () => {
    const drawnOrThrow = (before: Unit, after: Unit): Unit => {
      if (after === before) {
        throw new Error('Expected the line change to be allowed');
      }
      return after;
    };
    const node = { kind: 'pipeline', id: 'p-src' } as const;
    const src2 = { kind: 'source', id: 'src2' } as const;
    const es2 = { kind: 'destination', id: 'es2' } as const;
    const saved = drawnOrThrow(savedUnit(), connectLine(savedUnit(), src2, es2));
    const processed = withProcessors(saved, 'p-src');
    const toEs2 = drawnOrThrow(
      processed,
      connectLine(
        processed,
        { kind: 'processing', ref: { kind: 'pipeline', pipelineId: 'p-src' } },
        es2
      )
    );
    const withoutSrc2 = drawnOrThrow(toEs2, disconnectLine(toEs2, src2, es2));
    const unsaved = drawnOrThrow(withoutSrc2, connectLine(withoutSrc2, src2, node));
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId: 'p-src' } },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src' },
        to: { kind: 'pipeline', pipelineId: 'p-src' },
      },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'pipeline', pipelineId: 'p-src' },
      },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'pipeline', pipelineId: 'p-src' },
        to: { kind: 'destination', id: 'es' },
      },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'pipeline', pipelineId: 'p-src' },
        to: { kind: 'destination', id: 'es2' },
      },
    ]);
  });

  it('lists a new line out of a processed node whose routing was removed', () => {
    const routed = routedUnit();
    const pipelineId = routingPipelineId(routed);
    const saved = withProcessors(routed, pipelineId);
    const unrouted = writePipelineRoutes(saved, pipelineId, []);
    const unsaved = connectLine(
      unrouted,
      { kind: 'processing', ref: { kind: 'pipeline', pipelineId } },
      { kind: 'destination', id: 'es2' }
    );
    expect(unsaved).not.toBe(unrouted);
    expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'removed', pipelineId, newRuleLines: [] },
      {
        kind: 'connection',
        op: 'added',
        from: { kind: 'pipeline', pipelineId },
        to: { kind: 'destination', id: 'es2' },
      },
      {
        kind: 'connection',
        op: 'removed',
        from: { kind: 'source', id: 'src' },
        to: { kind: 'destination', id: 'es' },
      },
    ]);
  });

  it('lists a line that went away together with removed processing', () => {
    const slot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-src' };
    const node = { kind: 'pipeline', id: 'p-src' } as const;
    const saved = connectLine(
      withProcessors(savedUnit(), 'p-src'),
      { kind: 'source', id: 'src2' },
      node
    );
    const cleared = applyProcessingDraft(
      disconnectLine(saved, { kind: 'source', id: 'src2' }, node),
      slot,
      []
    );
    if (!cleared.ok) {
      throw new Error('Expected the processors to clear');
    }
    expect(diffUnits(saved, cleared.unit)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'removed', slot },
      {
        kind: 'connection',
        op: 'removed',
        from: { kind: 'source', id: 'src2' },
        to: { kind: 'pipeline', pipelineId: 'p-src' },
      },
    ]);
  });

  describe('a processed pipeline that is removed', () => {
    const slot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-src' };
    const clearProcessing = (unit: Unit): Unit => {
      const cleared = applyProcessingDraft(unit, slot, []);
      if (!cleared.ok) {
        throw new Error('Expected the processors to clear');
      }
      return cleared.unit;
    };
    const stopped = (id: string): UnitChange => ({
      kind: 'connection',
      op: 'removed',
      from: { kind: 'source', id },
      to: { kind: 'destination', id: 'es' },
    });

    it('lists the flow it stopped when its last line is unhooked', () => {
      const saved = withProcessors(savedUnit(), 'p-src');
      const cleared = clearProcessing(saved);
      expect(diffUnits(saved, cleared)).toEqual<UnitChange[]>([
        { kind: 'processing', op: 'removed', slot },
      ]);
      const unhooked = disconnectLine(
        cleared,
        { kind: 'source', id: 'src' },
        { kind: 'destination', id: 'es' }
      );
      expect(unhooked.unit.pipelines).toEqual([]);
      expect(diffUnits(saved, unhooked)).toEqual<UnitChange[]>([
        { kind: 'processing', op: 'removed', slot },
        stopped('src'),
      ]);
    });

    it('lists the flows it stopped when its processing is cleared after its output was unhooked', () => {
      const saved = connectLine(
        withProcessors(savedUnit(), 'p-src'),
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: 'p-src' }
      );
      const unhooked = disconnectLine(
        saved,
        { kind: 'processing', ref: slot },
        { kind: 'destination', id: 'es' }
      );
      const unsaved = clearProcessing(unhooked);
      expect(unsaved.unit.pipelines).toEqual([]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'processing', op: 'removed', slot },
        stopped('src'),
        stopped('src2'),
      ]);
    });

    it('folds a flow that still runs another way into the processing row', () => {
      const saved = connectLine(
        withProcessors(savedUnit(), 'p-src'),
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: 'p-src' }
      );
      const direct = connectLine(
        disconnectLine(saved, { kind: 'source', id: 'src2' }, { kind: 'pipeline', id: 'p-src' }),
        { kind: 'source', id: 'src2' },
        { kind: 'destination', id: 'es' }
      );
      const unsaved = clearProcessing(
        disconnectLine(direct, { kind: 'processing', ref: slot }, { kind: 'destination', id: 'es' })
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'processing', op: 'removed', slot },
        stopped('src'),
      ]);
    });
  });

  describe('a line connected and unhooked again on a shared pipeline', () => {
    const sharedSaved = (): Unit => {
      const unit = savedUnit();
      return {
        ...unit,
        unit: {
          ...unit.unit,
          pipelines: [
            {
              id: 'p-src',
              supported_telemetry: ['logs'],
              config: [
                { name: 'sources', value: ['src', 'src2'] },
                { name: 'destinations', value: ['es'] },
              ],
            },
          ],
        },
      };
    };
    const es2 = { kind: 'destination', id: 'es2' } as const;

    it('has no changes, whichever source of the pipeline the line starts at', () => {
      const saved = sharedSaved();
      for (const id of ['src2', 'src']) {
        const origin = { kind: 'source', id } as const;
        const unsaved = disconnectLine(connectLine(saved, origin, es2), origin, es2, saved);
        expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([]);
      }
    });

    it('has no changes once the line is moved to the other source and unhooked', () => {
      const saved = sharedSaved();
      const src = { kind: 'source', id: 'src' } as const;
      const src2 = { kind: 'source', id: 'src2' } as const;
      const moved = moveLine(
        connectLine(saved, src2, es2),
        { previousOrigin: src2, previousTarget: es2, origin: src, target: es2 },
        saved
      );
      const unsaved = disconnectLine(moved, src, es2, saved);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([]);
    });
  });

  describe('an added or changed node next to another flow', () => {
    const src = { kind: 'source', id: 'src' } as const;
    const src2 = { kind: 'source', id: 'src2' } as const;
    const es = { kind: 'destination', id: 'es' } as const;
    const es2 = { kind: 'destination', id: 'es2' } as const;
    const node = (pipelineId: string): EndpointRef => ({ kind: 'pipeline', pipelineId });
    const added = (from: EndpointRef, to: EndpointRef): UnitChange => ({
      kind: 'connection',
      op: 'added',
      from,
      to,
    });
    const removed = (from: EndpointRef, to: EndpointRef): UnitChange => ({
      kind: 'connection',
      op: 'removed',
      from,
      to,
    });
    const changed = (before: Unit, after: Unit): Unit => {
      if (after === before) {
        throw new Error('Expected the line change to be allowed');
      }
      return after;
    };
    const withPipelines = (pipelines: Unit['unit']['pipelines']): Unit => {
      const unit = savedUnit();
      return { ...unit, unit: { ...unit.unit, pipelines } };
    };
    const twoFlowsIntoEs = {
      'two pipelines': () =>
        withPipelines([
          ...savedUnit().unit.pipelines,
          {
            id: 'p-src2',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src2'] },
              { name: 'destinations', value: ['es'] },
            ],
          },
        ]),
      'one shared pipeline': () =>
        withPipelines([
          {
            id: 'p-src',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src', 'src2'] },
              { name: 'destinations', value: ['es'] },
            ],
          },
        ]),
    };
    const fanOut = (): Unit =>
      withPipelines([
        {
          id: 'p-src',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['src'] },
            { name: 'destinations', value: ['es', 'es2'] },
          ],
        },
      ]);
    const routingProcessing = (unit: Unit, pipelineId: string): Unit => {
      const line = {
        origin: { kind: 'processing', ref: { kind: 'pipeline', pipelineId } } as const,
        destinationId: 'es',
      };
      return changed(unit, routeLine(unit, line, getNewRoutingRules(unit, line)));
    };

    it.each(Object.entries(twoFlowsIntoEs))(
      'lists both inputs of processing that a second flow was moved onto, with %s',
      (_, build) => {
        const saved = build();
        const isolated = isolateSourceLine(saved, 'src', 'es');
        if (!isolated) {
          throw new Error('Expected the line to be isolated');
        }
        const { pipelineId } = isolated;
        const processed = withProcessors(isolated.unit, pipelineId);
        const unhooked = changed(processed, disconnectLine(processed, src2, es));
        const unsaved = changed(
          unhooked,
          connectLine(unhooked, src2, { kind: 'pipeline', id: pipelineId })
        );
        expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
          { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId } },
          added(src, node(pipelineId)),
          added(src2, node(pipelineId)),
        ]);
      }
    );

    it.each(Object.entries(twoFlowsIntoEs))(
      'lists both inputs of routing that a second flow was moved onto, with %s',
      (_, build) => {
        const saved = build();
        const line = { origin: src, destinationId: 'es' };
        const routed = changed(saved, routeLine(saved, line, getNewRoutingRules(saved, line)));
        const pipelineId = routingPipelineId(routed);
        const unhooked = changed(routed, disconnectLine(routed, src2, es));
        const unsaved = changed(
          unhooked,
          connectLine(unhooked, src2, { kind: 'pipeline', id: pipelineId })
        );
        expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
          {
            kind: 'routing',
            op: 'added',
            pipelineId,
            newRuleLines: [{ ruleIndex: 0, target: es }],
          },
          added(src, node(pipelineId)),
          added(src2, node(pipelineId)),
        ]);
      }
    );

    it('lists both outputs of processing added on one line of a fan-out and wired to the other', () => {
      const saved = fanOut();
      const isolated = isolateSourceLine(saved, 'src', 'es');
      if (!isolated) {
        throw new Error('Expected the line to be isolated');
      }
      const { pipelineId } = isolated;
      const processed = withProcessors(isolated.unit, pipelineId);
      const unhooked = changed(processed, disconnectLine(processed, src, es2));
      const unsaved = changed(
        unhooked,
        connectLine(unhooked, { kind: 'processing', ref: { kind: 'pipeline', pipelineId } }, es2)
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'processing', op: 'added', slot: { kind: 'pipeline', pipelineId } },
        added(node(pipelineId), es),
        added(node(pipelineId), es2),
      ]);
    });

    it('lists a direct line that replaced an output of processed routing', () => {
      const saved = withProcessors(fanOut(), 'p-src');
      const routed = routingProcessing(saved, 'p-src');
      const unhooked = changed(
        routed,
        disconnectLine(routed, { kind: 'rule', rule: { pipelineId: 'p-src', ruleIndex: 0 } }, es2)
      );
      const unsaved = changed(unhooked, connectLine(unhooked, src, es2));
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'routing',
          op: 'added',
          pipelineId: 'p-src',
          newRuleLines: [{ ruleIndex: 0, target: es }],
        },
        added(src, es2),
        removed(node('p-src'), es2),
      ]);
    });

    it('lists a flow moved onto routing added to processing', () => {
      const saved = connectLine(withProcessors(savedUnit(), 'p-src'), src2, es);
      const routed = routingProcessing(saved, 'p-src');
      const unhooked = changed(routed, disconnectLine(routed, src2, es));
      const unsaved = changed(
        unhooked,
        connectLine(unhooked, src2, { kind: 'pipeline', id: 'p-src' })
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'routing',
          op: 'added',
          pipelineId: 'p-src',
          newRuleLines: [{ ruleIndex: 0, target: es }],
        },
        added(src2, node('p-src')),
        removed(src2, es),
      ]);
    });

    it('lists both outputs of routing added on one line of a fan-out and wired to the other', () => {
      const saved = fanOut();
      const line = { origin: src, destinationId: 'es' };
      const routed = changed(saved, routeLine(saved, line, getNewRoutingRules(saved, line)));
      const pipelineId = routingPipelineId(routed);
      const unhooked = changed(routed, disconnectLine(routed, src, es2));
      const unsaved = changed(
        unhooked,
        connectLine(unhooked, { kind: 'rule', rule: { pipelineId, ruleIndex: 0 } }, es2)
      );
      expect(getUnitProblems(unsaved)).toEqual([]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'routing',
          op: 'added',
          pipelineId,
          newRuleLines: [
            { ruleIndex: 0, target: es },
            { ruleIndex: 0, target: es2 },
          ],
        },
        added(node(pipelineId), es),
        added(node(pipelineId), es2),
      ]);
    });

    it('folds a line from new routing to a destination its input did not reach', () => {
      const saved = savedUnit();
      const line = { origin: src, destinationId: 'es' };
      const routed = changed(saved, routeLine(saved, line, getNewRoutingRules(saved, line)));
      const pipelineId = routingPipelineId(routed);
      const unsaved = changed(
        routed,
        connectLine(routed, { kind: 'rule', rule: { pipelineId, ruleIndex: 0 } }, es2)
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        {
          kind: 'routing',
          op: 'added',
          pipelineId,
          newRuleLines: [
            { ruleIndex: 0, target: es },
            { ruleIndex: 0, target: es2 },
          ],
        },
      ]);
    });
  });

  describe('routing removed from processing', () => {
    const src = { kind: 'source', id: 'src' } as const;
    const processingOf = (pipelineId: string) =>
      ({ kind: 'processing', ref: { kind: 'pipeline', pipelineId } }) as const;
    const stopped = (destinationId: string): UnitChange => ({
      kind: 'connection',
      op: 'removed',
      from: src,
      to: { kind: 'destination', id: destinationId },
    });
    const processedRouting = (destinations: string[]) => {
      const routed = routedUnit();
      const pipelineId = routingPipelineId(routed);
      const [rule] = routesOf(routed, pipelineId);
      const saved = withProcessors(
        writePipelineRoutes(routed, pipelineId, [{ ...rule, destinations } as RouteRule]),
        pipelineId
      );
      return { saved, pipelineId, unrouted: writePipelineRoutes(saved, pipelineId, []) };
    };
    const routingRemoved = (pipelineId: string): UnitChange => ({
      kind: 'routing',
      op: 'removed',
      pipelineId,
      newRuleLines: [],
    });

    it('lists the flow the last rule carried', () => {
      const { saved, pipelineId, unrouted } = processedRouting(['es']);
      expect(diffUnits(saved, unrouted)).toEqual<UnitChange[]>([
        routingRemoved(pipelineId),
        stopped('es'),
      ]);
    });

    it('lists the flow that processing reconnected to one destination no longer carries', () => {
      const { saved, pipelineId, unrouted } = processedRouting(['es', 'es2']);
      const unsaved = connectLine(unrouted, processingOf(pipelineId), {
        kind: 'destination',
        id: 'es',
      });
      expect(unsaved).not.toBe(unrouted);
      expect(getUnitProblems(unsaved)).toEqual([]);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        routingRemoved(pipelineId),
        stopped('es2'),
      ]);
    });

    it('lists only the routing row once processing is reconnected to every destination', () => {
      const { saved, pipelineId, unrouted } = processedRouting(['es', 'es2']);
      const unsaved = ['es', 'es2'].reduce(
        (unit, id) => connectLine(unit, processingOf(pipelineId), { kind: 'destination', id }),
        unrouted
      );
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([routingRemoved(pipelineId)]);
    });
  });

  describe('a line edit that changes the signals of a plain pipeline', () => {
    const src = { kind: 'source', id: 'src' } as const;
    const es2 = { kind: 'destination', id: 'es2' } as const;
    const allSignals = ['logs', 'metrics', 'traces'] as const;
    const wideUnit = (): Unit => {
      const unit = savedUnit();
      return {
        ...unit,
        unit: {
          ...unit.unit,
          sources: unit.unit.sources.map((source) => ({
            ...source,
            supported_telemetry: [...allSignals],
          })),
          destinations: (unit.unit.destinations ?? []).map((destination) =>
            destination.id === 'es2'
              ? { ...destination, supported_telemetry: [...allSignals] }
              : destination
          ),
        },
      };
    };

    it('lists only the line connected to a destination that takes more signals', () => {
      const saved = wideUnit();
      const unsaved = connectLine(saved, src, es2);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'connection', op: 'added', from: src, to: es2 },
      ]);
    });

    it('lists only the line unhooked from the one destination that took more signals', () => {
      const saved = connectLine(wideUnit(), src, es2);
      const unsaved = disconnectLine(saved, src, es2);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'connection', op: 'removed', from: src, to: es2 },
      ]);
    });

    it('still lists a signal change on a pipeline that no row touches', () => {
      const unit = wideUnit();
      const saved: Unit = {
        ...unit,
        unit: {
          ...unit.unit,
          pipelines: [
            ...unit.unit.pipelines,
            {
              id: 'p-src2',
              supported_telemetry: ['logs'],
              config: [
                { name: 'sources', value: ['src2'] },
                { name: 'destinations', value: ['es2'] },
              ],
            },
          ],
        },
      };
      const widened: Unit = {
        ...saved,
        unit: {
          ...saved.unit,
          pipelines: saved.unit.pipelines.map((pipeline) =>
            pipeline.id === 'p-src2'
              ? { ...pipeline, supported_telemetry: [...allSignals] }
              : pipeline
          ),
        },
      };
      const unsaved = addDestination(widened, 'es3');
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([
        { kind: 'destination', op: 'added', id: 'es3', name: 'es3' },
        { kind: 'other' },
      ]);
    });
  });

  describe('an edit undone by hand', () => {
    const src = { kind: 'source', id: 'src' } as const;
    const es = { kind: 'destination', id: 'es' } as const;
    const fanOut = (): Unit => {
      const unit = savedUnit();
      return {
        ...unit,
        unit: {
          ...unit.unit,
          pipelines: [
            {
              id: 'p-src',
              supported_telemetry: ['logs'],
              config: [
                { name: 'sources', value: ['src'] },
                { name: 'destinations', value: ['es', 'es2'] },
              ],
            },
          ],
        },
      };
    };
    const destinationsOf = (unit: Unit, pipelineId: string) =>
      (unit.unit.pipelines.find(({ id }) => id === pipelineId)?.config ?? []).flatMap((entry) =>
        entry.name === 'destinations' ? entry.value : []
      );

    it('has no changes once all processing added to a pipeline is deleted again', () => {
      const saved = savedUnit();
      const cleared = applyProcessingDraft(
        withProcessors(saved, 'p-src'),
        { kind: 'pipeline', pipelineId: 'p-src' },
        []
      );
      if (!cleared.ok) {
        throw new Error('Expected the processors to be deleted');
      }
      expect(saved.unit).not.toHaveProperty('processors');
      expect(cleared.unit.unit.processors).toEqual([]);
      expect(diffUnits(saved, cleared.unit)).toEqual<UnitChange[]>([]);
    });

    it('has no changes once a line of a fan-out is unhooked and drawn again', () => {
      const saved = fanOut();
      const unsaved = connectLine(disconnectLine(saved, src, es), src, es);
      expect(destinationsOf(unsaved, 'p-src')).toEqual(['es2', 'es']);
      expect(diffUnits(saved, unsaved)).toEqual<UnitChange[]>([]);
    });

    it('still lists two routing rules swapped', () => {
      const routed = routedUnit();
      const pipelineId = routingPipelineId(routed);
      const [rule] = routesOf(routed, pipelineId);
      const second = { ...rule, when: 'attributes["team"] == "ops"' } as RouteRule;
      const saved = writePipelineRoutes(routed, pipelineId, [rule, second]);
      const unsaved = writePipelineRoutes(saved, pipelineId, [second, rule]);
      expect(diffUnits(saved, unsaved)).not.toEqual([]);
    });

    it('still lists two processors swapped', () => {
      const saved = withProcessors(savedUnit(), 'p-src', 2);
      const swapped: Unit = {
        ...saved,
        unit: {
          ...saved.unit,
          pipelines: saved.unit.pipelines.map((pipeline) => ({
            ...pipeline,
            config: pipeline.config.map((entry) =>
              entry.name === 'processors' ? { ...entry, value: [...entry.value].reverse() } : entry
            ),
          })),
        },
      };
      expect(diffUnits(saved, swapped)).not.toEqual([]);
    });
  });
});
