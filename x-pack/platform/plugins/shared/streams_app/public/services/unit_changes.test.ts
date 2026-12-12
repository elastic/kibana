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
  moveLine,
  routeLine,
  toPublishedUnit,
  writePipelineRoutes,
} from './unit_connections';
import { applyProcessingDraft } from './unit_processing';
import {
  diffUnits,
  recordRoutingSignalEdit,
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
});
