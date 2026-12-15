/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ProcessingNodeRef } from '../unit_graph';
import type { RouteRule, UnitPipeline } from '../unit_pipeline';
import type { Unit } from '../unit_repository';
import {
  getPreviewNodeProcessorIds,
  getPreviewNodeSignals,
  locateDiagnostics,
  toPreviewRequestTarget,
  type PreviewRequestTarget,
} from './preview_node';

const pipeline = (routes: RouteRule[], id = 'main'): UnitPipeline => ({
  id,
  supported_telemetry: ['logs', 'metrics', 'traces'],
  config: [
    { name: 'sources', value: ['src'] },
    { name: 'processors', value: ['parse'] },
    { name: 'routes', value: routes },
  ],
});

const unitWith = (pipelines: UnitPipeline[]): Unit => ({
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs', 'traces'] }],
    destinations: [
      { id: 'es-logs', type: 'elasticsearch', supported_telemetry: ['logs'] },
      { id: 'es-all', type: 'elasticsearch', supported_telemetry: ['logs', 'traces'] },
    ],
    processors: [
      { id: 'parse', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
      { id: 'redact', type: 'add_fields', supported_telemetry: ['logs'] },
    ],
    pipelines,
  },
  ui_metadata: {},
});

const errors: RouteRule = { when: 'severity_number >= 17', destinations: ['es-logs'] };
const unconnected: RouteRule = { when: 'attributes["team"] == "shop"', destinations: [] };
const rest: RouteRule = { destinations: ['es-all'], processors: ['redact'] };

describe('toPreviewRequestTarget', () => {
  it('addresses the processors of a pipeline by the pipeline', () => {
    const staged = unitWith([pipeline([errors, rest])]);

    const target = toPreviewRequestTarget(staged, { kind: 'pipeline', pipelineId: 'main' });

    expect(target?.node).toEqual({ pipeline: 'main' });
  });

  it('sends the unit as save sends it, without the wiring that is not connected', () => {
    const staged = unitWith([pipeline([unconnected, rest])]);

    const target = toPreviewRequestTarget(staged, { kind: 'pipeline', pipelineId: 'main' });

    expect(target?.unit.unit.pipelines[0].config).toContainEqual({
      name: 'routes',
      value: [rest],
    });
    expect(staged.unit.pipelines[0].config).toContainEqual({
      name: 'routes',
      value: [unconnected, rest],
    });
  });

  it('addresses a route by its position when every rule is sent', () => {
    const staged = unitWith([pipeline([errors, rest])]);

    const target = toPreviewRequestTarget(staged, {
      kind: 'route',
      pipelineId: 'main',
      routeIndex: 1,
    });

    expect(target?.node).toEqual({ pipeline: 'main', route: 1 });
  });

  it('moves the position of a route up by one for an earlier rule that is not connected', () => {
    const staged = unitWith([pipeline([unconnected, errors, rest])]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 1 })?.node
    ).toEqual({ pipeline: 'main', route: 0 });
    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 2 })?.node
    ).toEqual({ pipeline: 'main', route: 1 });
  });

  it('counts across the routes entries of the pipeline', () => {
    const staged = unitWith([
      {
        ...pipeline([]),
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'routes', value: [unconnected, errors] },
          { name: 'routes', value: [rest] },
        ],
      },
    ]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 2 })?.node
    ).toEqual({ pipeline: 'main', route: 1 });
  });

  it('has no target for a route whose own rule is not connected', () => {
    const staged = unitWith([pipeline([unconnected, rest])]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 0 })
    ).toBeUndefined();
  });

  it('tells a rule that is not connected from a later rule with the same condition', () => {
    const connected: RouteRule = { ...unconnected, destinations: ['es-logs'] };
    const staged = unitWith([pipeline([unconnected, connected])]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 0 })
    ).toBeUndefined();
    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 1 })?.node
    ).toEqual({ pipeline: 'main', route: 0 });
  });

  describe('rules that differ only by their telemetry', () => {
    // Metrics never reach the pipeline, so the wiring scoped to them is not sent.
    const logsUnit = (config: UnitPipeline['config']): Unit => ({
      unit: {
        sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
        destinations: [
          { id: 'es-all', type: 'elasticsearch', supported_telemetry: ['logs', 'metrics'] },
        ],
        processors: [],
        pipelines: [{ id: 'main', supported_telemetry: ['logs', 'metrics'], config }],
      },
      ui_metadata: {},
    });
    const routeAt = (staged: Unit, routeIndex: number) =>
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex });

    it('tells a rule whose telemetry does not arrive from a later one that is sent', () => {
      const metricsRule: RouteRule = { telemetry: ['metrics'], destinations: ['es-all'] };
      const logsRule: RouteRule = { telemetry: ['logs'], destinations: ['es-all'] };
      const staged = logsUnit([
        { name: 'sources', value: ['src'] },
        { name: 'routes', value: [metricsRule, logsRule] },
      ]);

      expect(routeAt(staged, 0)).toBeUndefined();
      expect(routeAt(staged, 1)?.node).toEqual({ pipeline: 'main', route: 0 });
    });

    it('tells the rules of a routes entry that is not sent from those of a later entry', () => {
      const rule: RouteRule = { destinations: ['es-all'] };
      const staged = logsUnit([
        { name: 'sources', value: ['src'] },
        { name: 'routes', telemetry: ['metrics'], value: [rule] },
        { name: 'routes', telemetry: ['logs'], value: [rule] },
      ]);

      expect(routeAt(staged, 0)).toBeUndefined();
      expect(routeAt(staged, 1)?.node).toEqual({ pipeline: 'main', route: 0 });
    });

    it('still matches a rule whose telemetry is narrowed on the way', () => {
      const first: RouteRule = { telemetry: ['logs', 'metrics'], destinations: ['es-all'] };
      const second: RouteRule = { telemetry: ['logs'], destinations: ['es-all'] };
      const staged = logsUnit([
        { name: 'sources', value: ['src'] },
        { name: 'routes', value: [first, second] },
      ]);

      expect(routeAt(staged, 0)?.node).toEqual({ pipeline: 'main', route: 0 });
      expect(routeAt(staged, 1)?.node).toEqual({ pipeline: 'main', route: 1 });
    });
  });

  it('has no target for a pipeline that is not connected', () => {
    const staged = unitWith([
      {
        id: 'main',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'processors', value: ['parse'] },
        ],
      },
    ]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'pipeline', pipelineId: 'main' })
    ).toBeUndefined();
  });

  it('has no target for a slot that is not in the unit', () => {
    const staged = unitWith([pipeline([rest])]);

    expect(
      toPreviewRequestTarget(staged, { kind: 'pipeline', pipelineId: 'missing' })
    ).toBeUndefined();
    expect(
      toPreviewRequestTarget(staged, { kind: 'route', pipelineId: 'main', routeIndex: 4 })
    ).toBeUndefined();
  });
});

describe('getPreviewNodeSignals', () => {
  it('gives the signals of the pipeline as published, which can be fewer than staged', () => {
    const staged = unitWith([pipeline([errors, rest])]);
    const target = toPreviewRequestTarget(staged, { kind: 'pipeline', pipelineId: 'main' });

    // Staged, the routing pipeline lists metrics too, which its source does not send.
    expect(target && getPreviewNodeSignals(target)).toEqual(['logs', 'traces']);
  });

  it('narrows the signals of a route by its own telemetry', () => {
    const staged = unitWith([pipeline([{ ...rest, telemetry: ['traces'] }])]);
    const target = toPreviewRequestTarget(staged, {
      kind: 'route',
      pipelineId: 'main',
      routeIndex: 0,
    });

    expect(target && getPreviewNodeSignals(target)).toEqual(['traces']);
  });
});

describe('locateDiagnostics', () => {
  const staged = unitWith([pipeline([unconnected, errors, rest])]);
  const targetOf = (slot: ProcessingNodeRef): PreviewRequestTarget => {
    const target = toPreviewRequestTarget(staged, slot);
    if (!target) {
      throw new Error('The slot is not in the unit as sent');
    }
    return target;
  };
  const pipelineTarget = targetOf({ kind: 'pipeline', pipelineId: 'main' });
  const routeTarget = targetOf({ kind: 'route', pipelineId: 'main', routeIndex: 2 });

  const onParse = { code: 'E101', message: 'bad statement', path: '/processors/0/config/0' };
  const onRedact = { code: 'E034', message: 'processors.1.config.0.value: is required' };
  const onDestination = { code: 'E030', message: 'destinations.0.config: index is required' };
  const onPipeline = { code: 'E012', message: 'no receiver', path: '/pipelines/0' };
  // The third rule as staged is the second route that is sent.
  const onRestRoute = {
    code: 'E040',
    message: 'bad condition',
    path: '/pipelines/0/config/2/value/1/when',
  };
  const onErrorsRoute = { code: 'E040', message: 'pipelines.0.config.2.value.0.when: is invalid' };

  it('reads the processors of the node from the unit as sent', () => {
    expect(getPreviewNodeProcessorIds(pipelineTarget)).toEqual(['parse']);
    expect(getPreviewNodeProcessorIds(routeTarget)).toEqual(['redact']);
  });

  it('puts a diagnostic on a processor of the node in the node, by pointer or by message', () => {
    expect(locateDiagnostics([onParse, onRedact, onDestination], pipelineTarget)).toEqual({
      inNode: [onParse],
      elsewhere: [onRedact, onDestination],
    });
    expect(locateDiagnostics([onParse, onRedact, onDestination], routeTarget)).toEqual({
      inNode: [onRedact],
      elsewhere: [onParse, onDestination],
    });
  });

  it('puts a diagnostic on the pipeline in the node of the pipeline, and one on a route in the node of that route', () => {
    const diagnostics = [onPipeline, onRestRoute, onErrorsRoute];

    expect(locateDiagnostics(diagnostics, pipelineTarget)).toEqual({
      inNode: [onPipeline],
      elsewhere: [onRestRoute, onErrorsRoute],
    });
    expect(locateDiagnostics(diagnostics, routeTarget)).toEqual({
      inNode: [onRestRoute],
      elsewhere: [onPipeline, onErrorsRoute],
    });
  });

  it('puts a diagnostic on another pipeline elsewhere', () => {
    const onOther = { code: 'E012', message: 'no receiver', path: '/pipelines/3' };

    expect(locateDiagnostics([onOther], pipelineTarget)).toEqual({
      inNode: [],
      elsewhere: [onOther],
    });
  });
});
