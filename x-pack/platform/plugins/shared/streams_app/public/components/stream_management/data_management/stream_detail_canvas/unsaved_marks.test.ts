/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../services/unit_repository';
import type { RouteRule } from '../../../../services/unit_pipeline';
import { buildUnitGraph } from '../../../../services/unit_graph';
import {
  connectLine,
  disconnectLine,
  getNewRoutingRules,
  routeLine,
  writePipelineRoutes,
} from '../../../../services/unit_connections';
import { diffUnits } from '../../../../services/unit_changes';
import { applyProcessingDraft } from '../../../../services/unit_processing';
import { getUnsavedMarks } from './unsaved_marks';

const savedUnit = (): Unit => ({
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [
      { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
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

const marksFor = (saved: Unit, unsaved: Unit, newSourceIds: string[] = []) =>
  getUnsavedMarks(diffUnits(saved, unsaved, { newSourceIds }), buildUnitGraph(unsaved));

const sorted = (ids: ReadonlySet<string>) => [...ids].sort();

const routed = (): { unit: Unit; pipelineId: string } => {
  const unit = savedUnit();
  const line = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };
  const next = routeLine(unit, line, getNewRoutingRules(unit, line));
  const pipeline = next.unit.pipelines.find(({ config }) =>
    config.some(({ name }) => name === 'routes')
  );
  if (!pipeline) {
    throw new Error('Expected a routing pipeline');
  }
  return { unit: next, pipelineId: pipeline.id };
};

const rulesOf = (unit: Unit, pipelineId: string): RouteRule[] =>
  (unit.unit.pipelines.find(({ id }) => id === pipelineId)?.config ?? []).flatMap((entry) =>
    entry.name === 'routes' ? entry.value : []
  );

describe('getUnsavedMarks', () => {
  it('marks a new source and a new line, not the destination it reaches', () => {
    const saved: Unit = {
      ...savedUnit(),
      unit: {
        ...savedUnit().unit,
        sources: [
          ...savedUnit().unit.sources,
          { id: 'new', type: 'otlp', supported_telemetry: ['logs'] },
        ],
      },
    };
    const unsaved = connectLine(
      saved,
      { kind: 'source', id: 'new' },
      { kind: 'destination', id: 'es2' }
    );
    const marks = marksFor(saved, unsaved, ['new']);
    expect(sorted(marks.nodeIds)).toEqual(['configured-source-new']);
    expect(sorted(marks.edgeIds)).toEqual(['unit-connection-new->es2']);
  });

  it('marks a new routing node and all of its lines', () => {
    const saved = savedUnit();
    const { unit, pipelineId } = routed();
    const marks = marksFor(saved, unit);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(marks.edgeIds.size).toBe(buildUnitGraph(unit).edges.length);
  });

  it('marks only the lines of the rules a routing edit added', () => {
    const { unit: saved, pipelineId } = routed();
    const [rule] = rulesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      rule,
      { ...rule, when: 'attributes.a == 1', destinations: ['es2'] } as RouteRule,
    ]);
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(sorted(marks.edgeIds)).toEqual([
      `unit-connection-configured-routing-${pipelineId}:rule-1->configured-destination-es2`,
    ]);
  });

  it('marks a routing node whose rule condition changed but none of its lines', () => {
    const { unit: saved, pipelineId } = routed();
    const [rule] = rulesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.a == 1' } as RouteRule,
    ]);
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(marks.edgeIds.size).toBe(0);
  });

  it('marks only the new line of an edited rule that got another target', () => {
    const { unit: saved, pipelineId } = routed();
    const [rule] = rulesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.a == 1', destinations: ['es', 'es2'] } as RouteRule,
    ]);
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(sorted(marks.edgeIds)).toEqual([
      `unit-connection-configured-routing-${pipelineId}:rule-0->configured-destination-es2`,
    ]);
  });

  it('marks the new line that leaves the processing of an edited rule', () => {
    const { unit: base, pipelineId } = routed();
    const processed = applyProcessingDraft(base, { kind: 'route', pipelineId, routeIndex: 0 }, [
      processor,
    ]);
    if (!processed.ok) {
      throw new Error('Expected the route processors to apply');
    }
    const saved = processed.unit;
    const [rule] = rulesOf(saved, pipelineId);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.a == 1', destinations: ['es', 'es2'] } as RouteRule,
    ]);
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(sorted(marks.edgeIds)).toEqual([
      `unit-connection-processing-route-${pipelineId}-0->configured-destination-es2`,
    ]);
  });

  it('marks no line when one rule is deleted and the condition of the other changed', () => {
    const { unit: base, pipelineId } = routed();
    const [rule] = rulesOf(base, pipelineId);
    const saved = writePipelineRoutes(base, pipelineId, [
      { ...rule, when: 'attributes.a == 1' } as RouteRule,
      { ...rule, when: 'attributes.b == 1', destinations: ['es2'] } as RouteRule,
    ]);
    const unsaved = writePipelineRoutes(saved, pipelineId, [
      { ...rule, when: 'attributes.b == 2', destinations: ['es2'] } as RouteRule,
    ]);
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(marks.edgeIds.size).toBe(0);
  });

  it('marks a reordered routing node but none of its lines', () => {
    const { unit: base, pipelineId } = routed();
    const [rule] = rulesOf(base, pipelineId);
    const saved = writePipelineRoutes(base, pipelineId, [
      rule,
      { ...rule, when: 'attributes.a == 1' } as RouteRule,
    ]);
    const unsaved = writePipelineRoutes(
      saved,
      pipelineId,
      [...rulesOf(saved, pipelineId)].reverse()
    );
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual([`configured-routing-${pipelineId}`]);
    expect(marks.edgeIds.size).toBe(0);
  });

  it('dashes a new line into a node whose processing was edited', () => {
    const processed = (unit: Unit, count: number) => {
      const result = applyProcessingDraft(
        unit,
        { kind: 'pipeline', pipelineId: 'p-src' },
        Array.from({ length: count }, () => processor)
      );
      if (!result.ok) {
        throw new Error('Expected the processors to apply');
      }
      return result.unit;
    };
    const withSecondSource: Unit = {
      ...savedUnit(),
      unit: {
        ...savedUnit().unit,
        sources: [
          ...savedUnit().unit.sources,
          { id: 'src2', type: 'otlp', supported_telemetry: ['logs'] },
        ],
      },
    };
    const saved = processed(withSecondSource, 1);
    const unsaved = connectLine(
      processed(saved, 2),
      { kind: 'source', id: 'src2' },
      { kind: 'pipeline', id: 'p-src' }
    );
    const marks = marksFor(saved, unsaved);
    expect(sorted(marks.nodeIds)).toEqual(['processing-pipeline-p-src']);
    expect(sorted(marks.edgeIds)).toEqual([
      'unit-connection-configured-source-src2->processing-pipeline-p-src',
    ]);
  });

  it('marks nothing for removed parts', () => {
    const saved = savedUnit();
    const unsaved = disconnectLine(
      saved,
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'es' }
    );
    expect(marksFor(saved, unsaved)).toEqual({ nodeIds: new Set(), edgeIds: new Set() });
  });

  it('marks a source whose create is still saving, before the change list has it', () => {
    const unit = savedUnit();
    const marks = getUnsavedMarks([], buildUnitGraph(unit), ['new']);
    expect(sorted(marks.nodeIds)).toEqual(['configured-source-new']);
    expect(marks.edgeIds.size).toBe(0);
  });
});
