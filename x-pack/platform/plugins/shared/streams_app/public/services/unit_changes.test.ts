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
  routeLine,
  toPublishedUnit,
  writePipelineRoutes,
} from './unit_connections';
import { applyProcessingDraft } from './unit_processing';
import {
  diffUnits,
  getPublishedPipelineSignals,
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

const noNewSources = { newSourceIds: [] };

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
    expect(diffUnits(unit, unit, noNewSources)).toEqual([]);
    expect(diffUnits(unit, structuredClone(unit), noNewSources)).toEqual([]);
  });

  it('finds nothing when only the creation ids differ', () => {
    const saved = savedUnit();
    expect(
      diffUnits(saved, { ...saved, source_creation_ids: { src: 'c-1' } }, noNewSources)
    ).toEqual([]);
  });

  it('lists a source created on the Map, although it is saved', () => {
    const unit = addSource(savedUnit(), 'new-src');
    expect(diffUnits(unit, unit, { newSourceIds: ['new-src'] })).toEqual<UnitChange[]>([
      { kind: 'source', op: 'added', id: 'new-src', name: 'new-src' },
    ]);
  });

  it('lists a new source that was then removed once, as removed', () => {
    const saved = addSource(savedUnit(), 'new-src');
    expect(diffUnits(saved, savedUnit(), { newSourceIds: ['new-src'] })).toEqual<UnitChange[]>([
      { kind: 'source', op: 'removed', id: 'new-src', name: 'new-src' },
    ]);
  });

  it('counts a new destination and its line separately', () => {
    const saved = savedUnit();
    const unsaved = connectLine(
      addDestination(saved, 'es3'),
      { kind: 'source', id: 'src2' },
      { kind: 'destination', id: 'es3' }
    );
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(saved, removeDestination(saved, 'es'), noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
    const changes = diffUnits(saved, unsaved, noNewSources);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'routing', op: 'added' });
  });

  it('marks a rule reorder as edited routing with no new rules', () => {
    const saved = routedUnit();
    const pipelineId = routingPipelineId(saved);
    const rules = routesOf(saved, pipelineId);
    const withTwo = writePipelineRoutes(saved, pipelineId, [
      { ...rules[0], when: 'attributes.a == 1' } as RouteRule,
      rules[0],
    ]);
    const reordered = writePipelineRoutes(
      withTwo,
      pipelineId,
      [...routesOf(withTwo, pipelineId)].reverse()
    );
    expect(diffUnits(withTwo, reordered, noNewSources)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
    ]);
  });

  it('names the rules a routing edit added', () => {
    const saved = routedUnit();
    const pipelineId = routingPipelineId(saved);
    const rules = routesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      ...rules,
      { ...rules[0], when: 'attributes.a == 1' } as RouteRule,
    ]);
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(saved, processed, noNewSources)).toEqual<UnitChange[]>([
      { kind: 'processing', op: 'added', slot },
    ]);
    expect(diffUnits(processed, withProcessors(processed, 'p-src', 2), noNewSources)).toEqual<
      UnitChange[]
    >([{ kind: 'processing', op: 'edited', slot }]);
    const cleared = applyProcessingDraft(processed, slot, []);
    if (!cleared.ok) {
      throw new Error('Expected the processors to clear');
    }
    expect(diffUnits(processed, cleared.unit, noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(named, withProcessors(named, 'p-src'), noNewSources)).toStrictEqual<
      UnitChange[]
    >([{ kind: 'processing', op: 'added', slot, name: 'Main' }]);
    expect(diffUnits(saved, withProcessors(saved, 'p-src'), noNewSources)).toStrictEqual<
      UnitChange[]
    >([{ kind: 'processing', op: 'added', slot }]);
  });

  it('counts processing that isolated a shared line as one new processing row', () => {
    const saved = connectLine(
      savedUnit(),
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'es2' }
    );
    const isolated = isolateSourceLine(saved, 'src', 'es2');
    if (!isolated) {
      throw new Error('Expected the line to be isolated');
    }
    const unsaved = withProcessors(isolated.unit, isolated.pipelineId);
    const changes = diffUnits(saved, unsaved, noNewSources);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'processing', op: 'added' });
  });

  it('does not report processing of an edited rule as new', () => {
    const base = routedUnit();
    const pipelineId = routingPipelineId(base);
    const withRouteProcessors = applyProcessingDraft(
      base,
      { kind: 'route', pipelineId, routeIndex: 0 },
      [processor]
    );
    if (!withRouteProcessors.ok) {
      throw new Error('Expected the route processors to apply');
    }
    const saved = withRouteProcessors.unit;
    const [rule] = routesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.a == 1' } as RouteRule,
    ]);
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
    ]);
  });

  it('keeps the processing of the rule that stays when an identical rule is deleted', () => {
    const base = routedUnit();
    const pipelineId = routingPipelineId(base);
    const [rule] = routesOf(base, pipelineId);
    const twoRules = writePipelineRoutes(base, pipelineId, [rule, rule]);
    const processed = applyProcessingDraft(twoRules, { kind: 'route', pipelineId, routeIndex: 1 }, [
      processor,
    ]);
    if (!processed.ok) {
      throw new Error('Expected the route processors to apply');
    }
    const saved = processed.unit;
    const [, kept] = routesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [kept]);
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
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
      newSourceIds: [],
      routingSignalEdits,
    });

    it('still lists a signal change made in the routing flyout next to another change', () => {
      const saved = routedAllSignals();
      const unsaved = connectLine(
        limitToLogs(saved),
        { kind: 'source', id: 'src2' },
        { kind: 'destination', id: 'es2' }
      );
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
      expect(diffUnits(saved, connected, noNewSources)).toEqual<UnitChange[]>([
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

      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([{ kind: 'other' }]);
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

    it('drops a flyout signal edit that Undo took back', () => {
      const saved = routedAllSignals();
      const pipelineId = routingPipelineId(saved);
      const connected = connectLine(
        saved,
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: pipelineId }
      );
      const narrowed = limitToLogs(connected);
      expect(getPublishedPipelineSignals(narrowed, pipelineId)).not.toEqual(
        getPublishedPipelineSignals(connected, pipelineId)
      );
      expect(
        diffUnits(saved, connected, withEdits(applied(connected, narrowed, pipelineId)))
      ).toEqual<UnitChange[]>([
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src2' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
    });

    it('lists no routing row for a flyout Apply that changes nothing Save publishes', () => {
      const saved = routedAllSignals();
      const pipelineId = routingPipelineId(saved);
      const unsaved: Unit = {
        ...saved,
        unit: {
          ...saved.unit,
          pipelines: saved.unit.pipelines.map((pipeline) =>
            pipeline.id === pipelineId
              ? { ...pipeline, supported_telemetry: ['logs', 'metrics', 'traces'] }
              : pipeline
          ),
        },
      };
      expect(toPublishedUnit(unsaved)).toEqual(toPublishedUnit(saved));
      expect(applied(saved, unsaved, pipelineId)).toBeUndefined();
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([]);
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

    it('lists no routing row for a new line alone into a node saved with fewer signals', () => {
      const routed = routedAllSignals();
      const pipelineId = routingPipelineId(routed);
      const saved = toPublishedUnit(limitToLogs(routed));
      const withMetricsSource: Unit = {
        ...saved,
        unit: {
          ...saved.unit,
          sources: saved.unit.sources.map((source) =>
            source.id === 'src2' ? { ...source, supported_telemetry: ['logs', 'metrics'] } : source
          ),
        },
      };
      const unsaved = connectLine(
        withMetricsSource,
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: pipelineId }
      );
      expect(getPublishedPipelineSignals(saved, pipelineId)).toEqual(['logs']);
      expect(getPublishedPipelineSignals(unsaved, pipelineId)).toEqual(['logs', 'metrics']);
      expect(diffUnits(withMetricsSource, unsaved, noNewSources)).toEqual<UnitChange[]>([
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src2' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
    });

    it('adds no row for signals that change with a listed line into the routing node', () => {
      const routed = routedAllSignals();
      const pipelineId = routingPipelineId(routed);
      const saved = toPublishedUnit(
        connectLine(
          disconnectLine(
            routed,
            { kind: 'source', id: 'src' },
            { kind: 'pipeline', id: pipelineId }
          ),
          { kind: 'source', id: 'src2' },
          { kind: 'pipeline', id: pipelineId }
        )
      );
      const unsaved = connectLine(
        saved,
        { kind: 'source', id: 'src' },
        { kind: 'pipeline', id: pipelineId }
      );
      expect(saved.unit.pipelines.find(({ id }) => id === pipelineId)?.supported_telemetry).toEqual(
        ['logs']
      );
      expect(
        toPublishedUnit(unsaved).unit.pipelines.find(({ id }) => id === pipelineId)
          ?.supported_telemetry
      ).toEqual(['logs', 'metrics']);
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
        {
          kind: 'connection',
          op: 'added',
          from: { kind: 'source', id: 'src' },
          to: { kind: 'pipeline', pipelineId },
        },
      ]);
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

    it('does not report processing when two edited rules swap places', () => {
      const { saved, pipelineId, rules } = twoProcessedRules();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[1], when: 'attributes.b == 2' } as RouteRule,
        { ...rules[0], when: 'attributes.a == 2' } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
      ]);
    });

    it('does not report processing when two rules swap conditions and keep their processors', () => {
      const { saved, pipelineId, rules } = twoProcessedRules();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[0], when: rules[1].when } as RouteRule,
        { ...rules[1], when: rules[0].when } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
      ]);
    });

    it('does not report processing when one rule is deleted and the other edited', () => {
      const { saved, pipelineId, rules } = twoProcessedRules();
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[1], when: 'attributes.b == 2' } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
        { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
      ]);
    });

    it('does not report new processing when the deleted rule had none', () => {
      const { saved: withBoth, pipelineId, rules } = twoProcessedRules();
      const saved = writePipelineRoutes(withBoth, pipelineId, [
        { ...rules[0], processors: undefined } as RouteRule,
        rules[1],
      ]);
      const unsaved = writePipelineRoutes(saved, pipelineId, [
        { ...rules[1], when: 'attributes.b == 2' } as RouteRule,
      ]);
      expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
      { kind: 'routing', op: 'edited', pipelineId, newRuleLines: [] },
    ]);
  });

  it('lists a new line into a node whose processing was edited', () => {
    const saved = withProcessors(savedUnit(), 'p-src');
    const edited = withProcessors(saved, 'p-src', 2);
    const unsaved = connectLine(
      edited,
      { kind: 'source', id: 'src2' },
      { kind: 'pipeline', id: 'p-src' }
    );
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([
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

  it('falls back to one row for a change no other row covers', () => {
    const saved = savedUnit();
    const unsaved: Unit = {
      ...saved,
      unit: {
        ...saved.unit,
        sources: saved.unit.sources.map((source) =>
          source.id === 'src2' ? { ...source, supported_telemetry: ['logs', 'metrics'] } : source
        ),
      },
    } as Unit;
    expect(diffUnits(saved, unsaved, noNewSources)).toEqual<UnitChange[]>([{ kind: 'other' }]);
  });
});
