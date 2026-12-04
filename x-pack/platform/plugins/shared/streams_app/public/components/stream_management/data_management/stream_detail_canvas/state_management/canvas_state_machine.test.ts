/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMemoryHistory } from 'history';
import { omit } from 'lodash';
import type { TimeState } from '@kbn/es-query';
import { EMPTY } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { createKbnUrlStateStorage, type IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import { createActor, createMachine, waitFor, type Actor, type SnapshotFrom } from 'xstate';
import {
  canConnectLine,
  connectLine,
  disconnectLine,
} from '../../../../../services/unit_connections';
import { buildUnitGraph, type ProcessingNodeRef } from '../../../../../services/unit_graph';
import type { UnitSignal } from '../../../../../services/unit_pipeline';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import { createUnitRepository } from '../../../../../services/unit_repository';
import { getSourceCreationId } from '../../../../../services/unit_component_save';
import type { StreamsUnit, UnitDestination } from '@kbn/streams-schema';
import type { StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { diffUnits } from '../../../../../services/unit_changes';
import {
  getUnitDestinations,
  localElasticsearchCredentialName,
  withUnitDestinations,
} from '../../../../streams_layout/destinations/destination_models';
import { EMPTY_DESTINATION_CREATION_FORM } from '../../../../streams_layout/destinations/types';
import { s3CredentialNames } from '../../../../streams_layout/destinations/s3_destination_models';
import { canvasStateMachine, createCanvasMachineImplementations } from './canvas_state_machine';
import { selectSavingSourceIds } from './use_canvas_state';
import { getUnsavedMarks } from '../unsaved_marks';
import { configuredSourceNodeId } from '../build_unit_connection_edges';
import type { destinationsStateMachine } from '../../../../streams_layout/destinations/state_machines/destinations_state_machine';
import type { DestinationApiKeyGenerationDeps } from '../../../../streams_layout/destinations/destination_api_keys';
import type { sourcesStateMachine } from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import {
  createUnitSource,
  getUnitSources,
  withUnitSources,
  type UnitSource,
} from '../../../../streams_layout/sources/source_models';
import { defaultCanvasUrlState, type CanvasEditSnapshot } from './types';

const timeState: TimeState = {
  timeRange: { from: 'now-15m', to: 'now' },
  asAbsoluteTimeRange: {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-01T00:15:00.000Z',
    mode: 'absolute',
  },
  start: Date.parse('2026-01-01T00:00:00.000Z'),
  end: Date.parse('2026-01-01T00:15:00.000Z'),
};

const loadedUnit = (): Unit => ({
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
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

const sourceSlot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-src' };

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

const startCanvas = (
  persistUnitDefinition: (unit: Unit) => Promise<Unit>,
  unit: Unit = loadedUnit(),
  history = { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() },
  loadUnitDefinition = async () => unit
) => {
  const core = coreMock.createStart();
  // The destinations machine resolves each destination's indices when it loads.
  core.http.fetch.mockResolvedValue({ destinations: {} });
  const machine = canvasStateMachine.provide(
    createCanvasMachineImplementations({
      core,
      urlStateStorageContainer: createKbnUrlStateStorage({
        history: createMemoryHistory(),
        useHash: false,
      }),
      apiKeyGenerationDeps: {
        streamsRepositoryClient: createStreamsRepositoryClient(core),
        unitId: STREAMS_DEFAULT_UNIT_ID,
      },
      timeState,
      timeState$: EMPTY,
      loadSourceEnvironment: async () => ({ managedInputBaseUrl: 'https://inputs.example.com' }),
      loadUnitDefinition,
      persistUnitDefinition,
      createHistoryRef: { current: history },
    })
  );
  const canvas = createActor(machine, { input: defaultCanvasUrlState }).start();
  return { canvas, http: core.http, toasts: core.notifications.toasts };
};

type Canvas = ReturnType<typeof startCanvas>['canvas'];

const waitForUnitReady = (canvas: Canvas) =>
  waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'ready' } }));

const openFlyout = (canvas: Canvas, slot: ProcessingNodeRef = sourceSlot) => {
  canvas.send({ type: 'processing.open', slot });
  const flyout = canvas.getSnapshot().context.processingFlyout;
  if (!flyout) {
    throw new Error('Expected the processing flyout to open');
  }
  return flyout;
};

const stageProcessorAndSave = (canvas: Canvas, slot: ProcessingNodeRef = sourceSlot) => {
  const flyout = openFlyout(canvas, slot);
  flyout.ref.send({ type: 'step.create' });
  flyout.ref.send({ type: 'step.commit', processor });
  flyout.ref.send({ type: 'flyout.save' });
  return flyout;
};

describe('canvas processing flyout', () => {
  it('preserves a shared, untouched processor when adding a separate processor', async () => {
    const saved = loadedUnit();
    const shared = { ...processor, id: 'shared', description: '' };
    saved.unit.processors = [shared];
    const [pipeline] = saved.unit.pipelines;
    pipeline.config.splice(1, 0, { name: 'processors', value: [shared.id] });
    saved.unit.sources.push({ id: 'other', type: 'otlp', supported_telemetry: ['logs'] });
    saved.unit.pipelines.push({
      ...pipeline,
      id: 'other-pipeline',
      config: [{ name: 'sources', value: ['other'] }, ...pipeline.config.slice(1)],
    });
    const staged = disconnectLine(
      saved,
      { kind: 'processing', ref: { kind: 'pipeline', pipelineId: 'other-pipeline' } },
      { kind: 'destination', id: 'es' }
    );
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    canvas.send({ type: 'unit.stage', unitDefinition: staged });
    stageProcessorAndSave(canvas);
    await waitForUnitReady(canvas);

    expect(persist).not.toHaveBeenCalled();
    expect(canvas.getSnapshot().context.nextUnit.unit.processors).toStrictEqual([
      shared,
      expect.objectContaining({ id: 'add-fields-1' }),
    ]);
    expect(canvas.getSnapshot().context.nextUnit.unit.pipelines[1]).toEqual(
      staged.unit.pipelines[1]
    );
  });

  it('keeps a clean map clean after adding and removing the first draft processor', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist);
    await waitForUnitReady(canvas);
    const flyout = openFlyout(canvas);
    flyout.ref.send({ type: 'step.create' });
    flyout.ref.send({ type: 'step.commit', processor });
    flyout.ref.send({ type: 'step.delete', key: 'step-0' });
    flyout.ref.send({ type: 'flyout.save' });
    await waitFor(canvas, (snapshot) => snapshot.context.processingFlyout === undefined);

    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit).toBe(unit);
    expect(unit.unit).not.toHaveProperty('processors');
  });

  it('applies processing to a new connection without publishing it until Map Save', async () => {
    const saved = loadedUnit();
    saved.unit.destinations.push({
      id: 'archive',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
    });
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    const draft = connectLine(
      saved,
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'archive' }
    );
    canvas.send({ type: 'unit.stage', unitDefinition: draft });
    stageProcessorAndSave(canvas);

    expect(canvas.getSnapshot().context.processingFlyout).toBeUndefined();
    expect(persist).not.toHaveBeenCalled();
    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(unit).toBe(saved);
    expect(nextUnit.unit.processors).toEqual([expect.objectContaining({ type: 'add_fields' })]);

    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][0]).toEqual(nextUnit);
    canvas.stop();
  });

  it("stages new processing into the source pipeline's own slot", async () => {
    const persisted: Unit[] = [];
    const { canvas, toasts } = startCanvas(async (unit) => {
      persisted.push(unit);
      return unit;
    });
    await waitForUnitReady(canvas);

    const flyout = stageProcessorAndSave(canvas);
    expect(flyout.slot).toEqual(sourceSlot);

    await waitFor(canvas, (snapshot) => snapshot.context.processingFlyout === undefined);
    expect(persisted).toHaveLength(0);
    const { nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit.unit.pipelines).toEqual([
      {
        id: 'p-src',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'processors', value: ['add-fields-1'] },
          { name: 'destinations', value: ['es'] },
        ],
      },
    ]);
    expect(toasts.addSuccess).not.toHaveBeenCalled();
  });

  it('starts creating at the requested end of the list when opened from a line', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);

    canvas.send({ type: 'processing.open', slot: sourceSlot, position: 'start' });
    const flyout = canvas.getSnapshot().context.processingFlyout;
    expect(flyout?.ref.getSnapshot().value).toBe('editing');
    expect(flyout?.ref.getSnapshot().context.createPosition).toBe('start');
  });

  it('rejects a save whose slot no longer exists without persisting', async () => {
    const persisted: Unit[] = [];
    const { canvas } = startCanvas(async (unit) => {
      persisted.push(unit);
      return unit;
    });
    await waitForUnitReady(canvas);

    const flyout = openFlyout(canvas);
    flyout.ref.send({ type: 'step.create' });
    flyout.ref.send({ type: 'step.commit', processor });
    const staged = canvas.getSnapshot().context.nextUnit;
    canvas.send({
      type: 'unit.stage',
      unitDefinition: {
        ...staged,
        unit: {
          ...staged.unit,
          pipelines: staged.unit.pipelines.map((pipeline) => ({ ...pipeline, id: 'p-renamed' })),
        },
      },
    });
    flyout.ref.send({ type: 'flyout.save' });

    expect(persisted).toEqual([]);
    expect(flyout.ref.getSnapshot().value).toBe('idle');
    expect(flyout.ref.getSnapshot().context.saveError).toBe(
      'This processing no longer exists in the configuration. Close the flyout and try again.'
    );
  });

  it('keeps processing and node positions after a failed Map Save and retries the same draft', async () => {
    const persist = jest.fn(async (unit: Unit) => unit).mockRejectedValueOnce(new Error('boom'));
    const { canvas } = startCanvas(persist);
    await waitForUnitReady(canvas);
    const saved = canvas.getSnapshot().context.unit;
    stageProcessorAndSave(canvas);
    canvas.send({ type: 'nodes.positions.change', positions: { es: { x: 370, y: 20 } } });
    const { nextUnit, nodePositions } = canvas.getSnapshot().context;

    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, failed);
    expect(canvas.getSnapshot().context).toMatchObject({ unit: saved, nextUnit, nodePositions });

    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist.mock.calls.map(([unit]) => unit)).toEqual([nextUnit, nextUnit]);
    expect(canvas.getSnapshot().context.unit).toBe(nextUnit);
  });

  it('keeps shared source wiring after adding and removing the first draft processor', async () => {
    const saved = loadedUnit();
    saved.unit.destinations.push({ id: 'debug', type: 'debug', supported_telemetry: ['logs'] });
    saved.unit.pipelines[0].config[1] = { name: 'destinations', value: ['es', 'debug'] };
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);

    canvas.send({ type: 'processing.open', line: { sourceId: 'src', destinationId: 'debug' } });
    const flyout = canvas.getSnapshot().context.processingFlyout;
    expect(flyout).toBeDefined();
    flyout?.ref.send({ type: 'step.create' });
    flyout?.ref.send({ type: 'step.commit', processor });
    flyout?.ref.send({ type: 'step.delete', key: 'step-0' });
    flyout?.ref.send({ type: 'flyout.save' });
    await waitFor(canvas, (snapshot) => snapshot.context.processingFlyout === undefined);

    expect(canvas.getSnapshot().context.nextUnit).toBe(saved);
  });

  it('moves a shared source line onto its own pipeline only when its processing is applied', async () => {
    const fanOut = loadedUnit();
    fanOut.unit.destinations.push({ id: 'debug', type: 'debug', supported_telemetry: ['logs'] });
    fanOut.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'destinations', value: ['es', 'debug'] },
    ];
    const persisted: Unit[] = [];
    const { canvas } = startCanvas(async (unit) => {
      persisted.push(unit);
      return unit;
    }, fanOut);
    await waitForUnitReady(canvas);
    const staged = canvas.getSnapshot().context.nextUnit;

    canvas.send({ type: 'processing.open', line: { sourceId: 'src', destinationId: 'debug' } });
    const flyout = canvas.getSnapshot().context.processingFlyout;
    expect(flyout?.slot).toEqual({ kind: 'pipeline', pipelineId: 'p-src-2' });
    expect(canvas.getSnapshot().context.nextUnit).toBe(staged);

    flyout?.ref.send({ type: 'step.create' });
    flyout?.ref.send({ type: 'step.commit', processor });
    flyout?.ref.send({ type: 'flyout.save' });
    await waitFor(canvas, (snapshot) => snapshot.context.processingFlyout === undefined);

    expect(persisted).toHaveLength(0);
    expect(canvas.getSnapshot().context.nextUnit.unit.pipelines).toEqual([
      {
        id: 'p-src',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'destinations', value: ['es'] },
        ],
      },
      {
        id: 'p-src-2',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['src'] },
          { name: 'processors', value: ['add-fields-1'] },
          { name: 'destinations', value: ['debug'] },
        ],
      },
    ]);
  });

  it('adds no Undo step when the applied processing changes nothing', async () => {
    const history = { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() };
    const { canvas } = startCanvas(async (unit) => unit, loadedUnit(), history);
    await waitForUnitReady(canvas);
    openFlyout(canvas);

    canvas.send({ type: 'processing.save', slot: sourceSlot, processors: [] });

    expect(history.record).not.toHaveBeenCalled();
    expect(canvas.getSnapshot().context.processingFlyout).toBeUndefined();
    canvas.stop();
  });

  it('closes the flyout without touching the unit', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);
    const staged = canvas.getSnapshot().context.nextUnit;

    openFlyout(canvas);
    canvas.send({ type: 'processing.close' });

    expect(canvas.getSnapshot().context.processingFlyout).toBeUndefined();
    expect(canvas.getSnapshot().context.nextUnit).toBe(staged);
  });
});

describe('canvas node positions', () => {
  it('merges changed positions and replaces them all on restore', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);

    canvas.send({ type: 'nodes.positions.change', positions: { src: { x: 1, y: 2 } } });
    canvas.send({ type: 'nodes.positions.change', positions: { es: { x: 3, y: 4 } } });
    expect(canvas.getSnapshot().context.nodePositions).toEqual({
      src: { x: 1, y: 2 },
      es: { x: 3, y: 4 },
    });

    canvas.send({ type: 'nodes.positions.restore', positions: { src: { x: 1, y: 2 } } });
    expect(canvas.getSnapshot().context.nodePositions).toEqual({ src: { x: 1, y: 2 } });
  });
});

describe('canvas routing flyout', () => {
  const line = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };

  const openRouting = (canvas: Canvas) => {
    canvas.send({ type: 'routing.open', target: { kind: 'line', line } });
    const ref = canvas.getSnapshot().context.routingFlyout?.ref;
    if (!ref) {
      throw new Error('Expected the routing flyout to open');
    }
    return ref;
  };

  it('stages a new routing node on the line without persisting it', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist);
    await waitForUnitReady(canvas);
    const persisted = canvas.getSnapshot().context.unit;

    const ref = openRouting(canvas);
    ref.send({ type: 'rule.add' });
    ref.send({
      type: 'rule.update',
      key: 'rule-1',
      changes: {
        when: 'resource.attributes["service.name"] == "x"',
        action: 'copy',
      },
    });
    ref.send({ type: 'flyout.save' });

    const { context } = canvas.getSnapshot();
    expect(context.routingFlyout).toBeUndefined();
    expect(context.unit).toBe(persisted);
    // The canvas tidies the flow of a routing node it sees staged here.
    expect(context.flyoutStagedUnit).toBe(context.nextUnit);
    expect(context.nextUnit.unit.pipelines[0].config).toEqual([
      { name: 'sources', value: ['src'] },
      {
        name: 'routes',
        value: [
          { when: 'resource.attributes["service.name"] == "x"', action: 'copy', destinations: [] },
          { destinations: ['es'] },
        ],
      },
    ]);
    expect(canvas.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('edits the rules of an existing routing node', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);
    const ref = openRouting(canvas);
    ref.send({ type: 'flyout.save' });

    canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
    const editRef = canvas.getSnapshot().context.routingFlyout?.ref;
    expect(editRef?.getSnapshot().context.target).toEqual({
      kind: 'pipeline',
      pipelineId: 'p-src',
    });
    editRef?.send({ type: 'rule.update', key: 'rule-0', changes: { action: 'copy' } });
    editRef?.send({ type: 'flyout.save' });

    expect(canvas.getSnapshot().context.nextUnit.unit.pipelines[0].config).toEqual([
      { name: 'sources', value: ['src'] },
      { name: 'routes', value: [{ action: 'copy', destinations: ['es'] }] },
    ]);
  });

  it('opens the rules read-only for a user who cannot manage the stream, staging nothing', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);
    const ref = openRouting(canvas);
    ref.send({ type: 'flyout.save' });
    const staged = canvas.getSnapshot().context.nextUnit;

    canvas.send({
      type: 'routing.open',
      target: { kind: 'pipeline', pipelineId: 'p-src' },
      readOnly: true,
    });
    const viewRef = canvas.getSnapshot().context.routingFlyout?.ref;
    expect(viewRef?.getSnapshot().context).toMatchObject({ editable: false, readOnly: true });
    viewRef?.send({ type: 'rule.update', key: 'rule-0', changes: { action: 'copy' } });
    viewRef?.send({ type: 'flyout.save' });

    expect(canvas.getSnapshot().context.nextUnit).toBe(staged);
  });

  it('puts a routing node on a rule line through a new child pipeline', async () => {
    const routed = loadedUnit();
    routed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'routes', value: [{ when: 'body == "x"', destinations: ['es'] }] },
    ];
    const { canvas } = startCanvas(async (unit) => unit, routed);
    await waitForUnitReady(canvas);

    canvas.send({
      type: 'routing.open',
      target: {
        kind: 'line',
        line: {
          origin: { kind: 'rule', rule: { pipelineId: 'p-src', ruleIndex: 0 } },
          destinationId: 'es',
        },
      },
    });
    canvas.getSnapshot().context.routingFlyout?.ref?.send({ type: 'flyout.save' });

    const { pipelines } = canvas.getSnapshot().context.nextUnit.unit;
    expect(canvas.getSnapshot().context.routingFlyout).toBeUndefined();
    expect(pipelines.map(({ id, config }) => [id, config])).toEqual([
      [
        'p-src',
        [
          { name: 'sources', value: ['src'] },
          { name: 'routes', value: [{ when: 'body == "x"', pipelines: ['p-src-routing'] }] },
        ],
      ],
      ['p-src-routing', [{ name: 'routes', value: [{ destinations: ['es'] }] }]],
    ]);
  });

  it('shows the missing state for a line or routing node it cannot configure', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);

    const unroutable = {
      kind: 'line' as const,
      line: { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'missing' },
    };
    canvas.send({ type: 'routing.open', target: unroutable });
    expect(canvas.getSnapshot().context.routingFlyout).toEqual({ target: unroutable });

    const missing = { kind: 'pipeline' as const, pipelineId: 'missing' };
    canvas.send({ type: 'routing.open', target: missing });
    expect(canvas.getSnapshot().context.routingFlyout).toEqual({ target: missing });

    canvas.send({ type: 'routing.close' });
    expect(canvas.getSnapshot().context.routingFlyout).toBeUndefined();
  });

  it('rejects a save whose line can no longer be routed', async () => {
    const { canvas } = startCanvas(async (unit) => unit);
    await waitForUnitReady(canvas);
    const ref = openRouting(canvas);
    const staged = disconnectLine(
      canvas.getSnapshot().context.nextUnit,
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'es' }
    );
    canvas.send({ type: 'unit.stage', unitDefinition: staged });
    ref.send({ type: 'flyout.save' });

    expect(ref.getSnapshot().value).toBe('idle');
    expect(ref.getSnapshot().context.saveError).toMatch(/no longer be applied/);
    expect(canvas.getSnapshot().context.nextUnit).toBe(staged);
  });
});

describe('canvas deletes', () => {
  it.each([
    { type: 'source.delete', sourceId: 'src' },
    { type: 'destination.delete', destinationId: 'es' },
  ] as const)('resyncs the children without persisting a $type event', async (event) => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist);
    await waitForUnitReady(canvas);
    const { sourcesRef, destinationsRef } = canvas.getSnapshot().context;

    if (event.type === 'source.delete') {
      sourcesRef.send(event);
    } else {
      destinationsRef.send(event);
    }
    await waitForUnitReady(canvas);

    expect(persist).not.toHaveBeenCalled();
    const { nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit).toEqual(loadedUnit());
    expect(sourcesRef.getSnapshot().context.unitDefinition).toEqual(nextUnit);
    expect(destinationsRef.getSnapshot().context.unitDefinition).toEqual(nextUnit);
    expect(sourcesRef.getSnapshot().context.persistedUnitDefinition).toEqual(nextUnit);
    expect(destinationsRef.getSnapshot().context.persistedUnitDefinition).toEqual(nextUnit);
    canvas.stop();
  });

  it('closes a removed source and restores its metadata on undo without revoking keys', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const unit = loadedUnit();
    const { canvas, http } = startCanvas(persist, unit);
    await waitForUnitReady(canvas);
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    const metadata = sourcesRef.getSnapshot().context.metadataBySourceId.src;
    expect(metadata.endpoint).toContain('https://inputs.example.com');
    sourcesRef.send({ type: 'source.view', sourceId: 'src' });
    expect(sourcesRef.getSnapshot().context.selectedSourceId).toBe('src');

    canvas.send({
      type: 'unit.stage',
      unitDefinition: { ...unit, unit: { ...unit.unit, sources: [], pipelines: [] } },
    });
    expect(sourcesRef.getSnapshot().context.selectedSourceId).toBeUndefined();
    expect(sourcesRef.getSnapshot().context.metadataBySourceId.src).toBeUndefined();
    canvas.send({ type: 'unit.stage', unitDefinition: unit });

    expect(sourcesRef.getSnapshot().context.metadataBySourceId.src).toEqual(metadata);
    expect(persist).not.toHaveBeenCalled();
    expect(http.fetch).not.toHaveBeenCalledWith(
      '/internal/streams/sources/api_key',
      expect.objectContaining({ method: 'DELETE' })
    );
    canvas.stop();
  });
});

describe('canvas id allocation', () => {
  const staged = loadedUnit();
  const saved: Unit = {
    ...staged,
    unit: {
      ...staged.unit,
      sources: [
        ...staged.unit.sources,
        { id: 'us-store', name: 'Legacy', type: 'otlp', supported_telemetry: ['logs'] },
        { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
      ],
    },
  };

  const openSourceCreation = async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    canvas.send({ type: 'unit.stage', unitDefinition: staged });
    sourcesRef.send({ type: 'modal.openCreate' });
    return { canvas, persist, sourcesRef };
  };

  it('gives a new source an id the saved unit does not use', async () => {
    const { canvas, persist, sourcesRef } = await openSourceCreation();

    sourcesRef.send({
      type: 'source.create',
      formData: { sourceType: 'otlp', sourceName: 'US Store', signals: ['logs'] },
    });
    await waitFor(sourcesRef, (snapshot) => !snapshot.matches({ configuring: 'persisting' }));
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenCalledTimes(1);
    expect(canvas.getSnapshot().context.nextUnit.unit.sources).toContainEqual(
      expect.objectContaining({ id: 'us-store-2', name: 'US Store' })
    );
    canvas.stop();
  });

  it('keeps a new source off the id of an undone destination that Redo can restore', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, staged);
    await waitForUnitReady(canvas);
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    canvas.send({
      type: 'unit.changed',
      unitDefinition: withUnitDestinations(staged, [
        ...getUnitDestinations(staged),
        { id: 'archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
      ]),
      destinationIds: ['archive'],
      intent: 'create',
    });
    canvas.send({ type: 'unit.stage', unitDefinition: staged });

    sourcesRef.send({ type: 'modal.openCreate' });
    sourcesRef.send({
      type: 'source.create',
      formData: { sourceType: 'otlp', sourceName: 'Archive', signals: ['logs'] },
    });
    await waitFor(sourcesRef, (snapshot) => !snapshot.matches({ configuring: 'persisting' }));
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenCalledTimes(1);
    expect(getUnitSources(persist.mock.calls[0][0]).map(({ id }) => id)).toContain('archive-2');
    canvas.stop();
  });
});

describe('canvas id allocation after Undo', () => {
  it('keeps a new source off the id of an undone processor that Redo can restore', async () => {
    const staged = loadedUnit();
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, staged);
    await waitForUnitReady(canvas);
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    const processed = loadedUnit();
    processed.unit.processors = [
      { id: 'add-fields-1', type: 'add_fields', supported_telemetry: ['logs'] },
    ];
    processed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'processors', value: ['add-fields-1'] },
      { name: 'destinations', value: ['es'] },
    ];
    canvas.send({ type: 'unit.stage', unitDefinition: processed });
    canvas.send({ type: 'unit.stage', unitDefinition: staged });

    sourcesRef.send({ type: 'modal.openCreate' });
    sourcesRef.send({
      type: 'source.create',
      formData: { sourceType: 'otlp', sourceName: 'Add fields 1', signals: ['logs'] },
    });
    await waitFor(sourcesRef, (snapshot) => !snapshot.matches({ configuring: 'persisting' }));
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenCalledTimes(1);
    const created = getUnitSources(persist.mock.calls[0][0]).find(
      ({ name }) => name === 'Add fields 1'
    );
    expect(created?.id).not.toBe('add-fields-1');
    canvas.stop();
  });
});

describe('canvas save', () => {
  const archive: UnitDestination = {
    id: 'archive',
    type: 'elasticsearch',
    supported_telemetry: ['logs'],
  };
  const withArchive = (unit: Unit): Unit =>
    withUnitDestinations(unit, [...getUnitDestinations(unit), archive]);

  const sourceKeyResponse = async (path: unknown) =>
    (typeof path === 'string' ? path : (path as { path: string }).path) ===
    '/internal/streams/sources/api_key'
      ? {
          id: 'source-key',
          name: 'New intake',
          createdAt: '2026-01-01T00:00:00.000Z',
          encodedApiKey: 'test-encoded-key',
        }
      : { destinations: {} };

  const startSourceCreate = async (
    persist: (unit: Unit) => Promise<Unit>,
    {
      staged,
      respond = sourceKeyResponse,
      load,
    }: {
      staged?: (saved: Unit) => Unit;
      respond?: (path: unknown) => Promise<unknown>;
      load?: () => Promise<Unit>;
    } = {}
  ) => {
    const saved = withArchive(loadedUnit());
    const history = { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() };
    const { canvas, http } = startCanvas(persist, saved, history, load);
    await waitForUnitReady(canvas);
    history.reset.mockClear();
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    const stagedUnit = staged?.(saved);
    if (stagedUnit) {
      canvas.send({ type: 'unit.stage', unitDefinition: stagedUnit });
    }
    http.fetch.mockImplementation(respond);
    sourcesRef.send({ type: 'modal.openCreate' });
    sourcesRef.send({
      type: 'source.create',
      formData: { sourceType: 'otlp', sourceName: 'New intake', signals: ['logs'] },
    });
    return { canvas, http, history, saved, sourcesRef, stagedUnit };
  };

  const connectSourceToArchive = (unit: Unit): Unit =>
    connectLine(unit, { kind: 'source', id: 'src' }, { kind: 'destination', id: 'archive' });

  const sourceIds = (unit: Unit) => getUnitSources(unit).map(({ id }) => id);

  it('saves only the new source at create and keeps other edits unsaved', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, http, history, saved, sourcesRef, stagedUnit } = await startSourceCreate(
      persist,
      { staged: connectSourceToArchive }
    );
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: 'viewingEndpointInformation' })
    );
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenCalledTimes(1);
    const [[published]] = persist.mock.calls;
    const created = getUnitSources(published).find(({ name }) => name === 'New intake');
    expect(created?.id).toBe('new-intake');
    expect(published.unit.pipelines).toEqual(saved.unit.pipelines);
    expect(http.fetch).toHaveBeenCalledWith(
      '/internal/streams/sources/api_key',
      expect.objectContaining({ method: 'POST', body: expect.not.stringContaining('draft') })
    );
    expect(sourcesRef.getSnapshot().context.revealedApiKey?.encoded).toBe('test-encoded-key');

    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(unit).toBe(published);
    expect(nextUnit.unit.pipelines).toEqual(stagedUnit?.unit.pipelines);
    expect(sourceIds(nextUnit)).toContain('new-intake');
    expect(history.record).not.toHaveBeenCalled();
    expect(history.reset).not.toHaveBeenCalled();
    canvas.stop();
  });

  it('reads as saved after a source create when nothing else is unsaved', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, sourcesRef } = await startSourceCreate(persist);
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: 'viewingEndpointInformation' })
    );
    await waitForUnitReady(canvas);

    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit).toBe(unit);
    canvas.stop();
  });

  it('adds the saved source to older Undo steps, so Undo then Save keeps it', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, history, saved, sourcesRef } = await startSourceCreate(persist, {
      staged: connectSourceToArchive,
    });
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: 'viewingEndpointInformation' })
    );
    await waitForUnitReady(canvas);

    expect(history.rebase).toHaveBeenCalledTimes(1);
    const [[update]] = history.rebase.mock.calls;
    const olderStep = update({
      unit: saved,
      nodePositions: {},
      routingSignalEdits: { p: ['logs'] },
    });
    expect(sourceIds(olderStep.unit)).toContain('new-intake');
    expect(olderStep.routingSignalEdits).toEqual({ p: ['logs'] });

    // Undo restores the step from before the staged edit.
    canvas.send({ type: 'unit.stage', unitDefinition: olderStep.unit });
    expect(canvas.getSnapshot().context.nextUnit).toBe(canvas.getSnapshot().context.unit);
    canvas.send({ type: 'unit.stage', unitDefinition: connectSourceToArchive(olderStep.unit) });
    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(sourceIds(persist.mock.calls[1][0])).toContain('new-intake');
    canvas.stop();
  });

  it('keeps the other unsaved edits and the Undo history when the source save fails', async () => {
    const persist = jest.fn(async (): Promise<Unit> => {
      throw new Error('PUT failed');
    });
    const { canvas, history, saved, sourcesRef, stagedUnit } = await startSourceCreate(persist, {
      staged: connectSourceToArchive,
    });
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ configuring: 'failed' }));
    await waitForUnitReady(canvas);

    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(unit).toBe(saved);
    expect(nextUnit).toBe(stagedUnit);
    expect(history.record).not.toHaveBeenCalled();
    expect(history.reset).not.toHaveBeenCalled();
    expect(history.rebase).not.toHaveBeenCalled();
    canvas.stop();
  });

  it('ignores Discard while the key of a created source is still being generated', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, sourcesRef, stagedUnit } = await startSourceCreate(persist, {
      staged: connectSourceToArchive,
      respond: async (path) =>
        path === '/internal/streams/sources/api_key'
          ? new Promise(() => {})
          : sourceKeyResponse(path),
    });
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: { apiKey: 'generating' } })
    );
    await waitForUnitReady(canvas);

    canvas.send({ type: 'unit.discard' });

    expect(canvas.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(canvas.getSnapshot().context.newSourceIds).toEqual(['new-intake']);
    expect(canvas.getSnapshot().context.nextUnit.unit.pipelines).toEqual(
      stagedUnit?.unit.pipelines
    );
    canvas.stop();
  });

  it('refuses a source create while the last Save may have landed', async () => {
    const persist = jest.fn(async (): Promise<Unit> => {
      throw new TypeError('Failed to fetch');
    });
    const saved = withArchive(loadedUnit());
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    const { sourcesRef } = canvas.getSnapshot().context;
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
    canvas.send({ type: 'unit.stage', unitDefinition: connectSourceToArchive(saved) });
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } }));

    sourcesRef.send({ type: 'modal.openCreate' });
    sourcesRef.send({
      type: 'source.create',
      formData: { sourceType: 'otlp', sourceName: 'New intake', signals: ['logs'] },
    });
    await waitFor(sourcesRef, (snapshot) => snapshot.matches({ configuring: 'failed' }));

    expect(persist).toHaveBeenCalledTimes(1);
    expect(sourcesRef.getSnapshot().context.apiKeyError?.message).toBe(
      'The last save may have gone through. Save the map again or reload it before adding a source.'
    );
    expect(sourceIds(canvas.getSnapshot().context.nextUnit)).not.toContain('new-intake');
    canvas.stop();
  });

  it('deletes a source created in this session on the next Save', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, sourcesRef } = await startSourceCreate(persist);
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: 'viewingEndpointInformation' })
    );
    await waitForUnitReady(canvas);
    const { unit } = canvas.getSnapshot().context;
    const withoutSource = withUnitSources(
      unit,
      getUnitSources(unit).filter(({ id }) => id !== 'new-intake')
    );

    canvas.send({ type: 'unit.stage', unitDefinition: withoutSource });
    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenLastCalledWith(withoutSource, undefined);
    canvas.stop();
  });

  it('deletes a created source on Discard after its key was generated', async () => {
    let stored = withArchive(loadedUnit());
    // The server gives the new source a creation id, as the PUT answer does.
    const persist = jest.fn(
      async (unit: Unit) =>
        (stored = { ...unit, source_creation_ids: { 'new-intake': 'server-1' } })
    );
    const { canvas, sourcesRef } = await startSourceCreate(persist, {
      staged: connectSourceToArchive,
      load: async () => stored,
    });
    await waitFor(sourcesRef, (snapshot) =>
      snapshot.matches({ configuring: 'viewingEndpointInformation' })
    );
    await waitForUnitReady(canvas);
    expect(sourcesRef.getSnapshot().context.revealedApiKey?.encoded).toBe('test-encoded-key');

    canvas.send({ type: 'unit.discard' });
    await waitForUnitReady(canvas);

    expect(persist).toHaveBeenCalledTimes(2);
    expect(sourceIds(persist.mock.calls[1][0])).not.toContain('new-intake');
    expect(canvas.getSnapshot().context.newSourceIds).toBeUndefined();
    canvas.stop();
  });

  const processedUnit = (): Unit => {
    const processed = loadedUnit();
    processed.unit.processors = [{ id: 'tag', type: 'add_fields', supported_telemetry: ['logs'] }];
    processed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'processors', value: ['tag'] },
      { name: 'destinations', value: ['es'] },
    ];
    return processed;
  };

  const routedUnit = (): Unit => {
    const routed = loadedUnit();
    routed.unit.sources = [
      ...routed.unit.sources,
      { id: 'metrics-src', type: 'otlp', supported_telemetry: ['metrics'] },
    ];
    routed.unit.destinations = [
      ...routed.unit.destinations,
      { id: 'es-metrics', type: 'elasticsearch', supported_telemetry: ['metrics'] },
    ];
    routed.unit.pipelines[0].supported_telemetry = ['logs', 'metrics'];
    routed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src', 'metrics-src'] },
      {
        name: 'routes',
        value: [
          { telemetry: ['logs'], destinations: ['es'] },
          { telemetry: ['metrics'], destinations: ['es-metrics'] },
        ],
      },
    ];
    return routed;
  };

  const refuseToSave = async (processed: Unit, unhooked: Unit) => {
    const persisted: Unit[] = [];
    const { canvas } = startCanvas(async (unit) => {
      persisted.push(unit);
      return unit;
    }, processed);
    await waitForUnitReady(canvas);

    canvas.send({ type: 'unit.stage', unitDefinition: unhooked });
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } }));

    expect(persisted).toEqual([]);
    expect(canvas.getSnapshot().context.nextUnit).toBe(unhooked);
    return canvas.getSnapshot().context.error?.message;
  };

  it('keeps a processing node without a destination staged but refuses to save it', async () => {
    const processed = processedUnit();
    const unhooked = disconnectLine(
      processed,
      { kind: 'processing', ref: sourceSlot },
      { kind: 'destination', id: 'es' }
    );
    expect(unhooked.unit.pipelines[0].config).toEqual([
      { name: 'sources', value: ['src'] },
      { name: 'processors', value: ['tag'] },
    ]);

    expect(await refuseToSave(processed, unhooked)).toBe(
      'Connect each processing node to a destination before saving. To remove a processing node, delete all of its processors.'
    );
  });

  it('allows removal of processors while the node is disconnected', async () => {
    const saved = processedUnit();
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    const unhooked = disconnectLine(
      saved,
      { kind: 'processing', ref: sourceSlot },
      { kind: 'destination', id: 'es' }
    );
    canvas.send({ type: 'unit.stage', unitDefinition: unhooked });
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } }));
    expect(persist).not.toHaveBeenCalled();

    const flyout = openFlyout(canvas);
    flyout.ref.send({ type: 'step.deleteAll' });
    flyout.ref.send({ type: 'flyout.save' });
    await waitFor(canvas, (snapshot) => snapshot.context.processingFlyout === undefined);
    const { nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit.unit.processors).toEqual([]);

    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);
    expect(persist.mock.calls[0][0].unit.pipelines).toEqual([]);
  });

  it('keeps a processing node nothing feeds staged but refuses to save it', async () => {
    const processed = processedUnit();
    const unhooked = disconnectLine(
      processed,
      { kind: 'source', id: 'src' },
      { kind: 'pipeline', id: 'p-src' }
    );
    expect(unhooked.unit.pipelines[0].config).toEqual([
      { name: 'processors', value: ['tag'] },
      { name: 'destinations', value: ['es'] },
    ]);

    expect(await refuseToSave(processed, unhooked)).toBe(
      'Connect a source or a routing rule to each processing and routing node before saving. To remove a processing node, delete all of its processors.'
    );
  });

  it('keeps a routing rule without a target staged but refuses to save it', async () => {
    const routed = loadedUnit();
    routed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'routes', value: [{ when: 'true', destinations: ['es'] }, { destinations: ['es'] }] },
    ];
    const unhooked = disconnectLine(
      routed,
      { kind: 'rule', rule: { pipelineId: 'p-src', ruleIndex: 0 } },
      { kind: 'destination', id: 'es' }
    );
    expect(unhooked.unit.pipelines[0].config).toEqual([
      { name: 'sources', value: ['src'] },
      { name: 'routes', value: [{ when: 'true', destinations: [] }, { destinations: ['es'] }] },
    ]);

    expect(await refuseToSave(routed, unhooked)).toBe(
      'Connect each routing rule to a destination or a pipeline before saving, or remove the rule.'
    );
  });

  it('keeps a scoped rule whose source was unhooked staged but refuses to save it', async () => {
    const routed = routedUnit();
    const unhooked = disconnectLine(
      routed,
      { kind: 'source', id: 'metrics-src' },
      { kind: 'pipeline', id: 'p-src' }
    );
    expect(unhooked.unit.pipelines[0].config[0]).toEqual({ name: 'sources', value: ['src'] });

    expect(await refuseToSave(routed, unhooked)).toBe(
      'A routing rule of p-src only handles metrics, but no source connected to it sends metrics. Connect such a source before saving, or remove the rule.'
    );
  });

  it('keeps a destination the processing node cannot feed staged but refuses to save it', async () => {
    const processed = processedUnit();
    processed.unit.destinations = [
      ...processed.unit.destinations,
      { id: 'es-traces', type: 'elasticsearch', supported_telemetry: ['traces'] },
    ];
    const unfed = connectLine(
      processed,
      { kind: 'processing', ref: sourceSlot },
      { kind: 'destination', id: 'es-traces' }
    );
    expect(unfed.unit.pipelines[0].config).toEqual([
      { name: 'sources', value: ['src'] },
      { name: 'processors', value: ['tag'] },
      { name: 'destinations', value: ['es', 'es-traces'] },
    ]);

    expect(await refuseToSave(processed, unfed)).toBe(
      'p-src forwards none of the signals es-traces accepts. Connect a source that sends them before saving, or unhook es-traces.'
    );
  });

  it('checks a local destination privilege before staging and shows the error in the form', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, http } = startCanvas(persist);
    await waitForUnitReady(canvas);
    const { destinationsRef, unit } = canvas.getSnapshot().context;
    http.fetch.mockResolvedValueOnce({
      canCreate: false,
      errorMessage: "Your account can't create API keys.",
    });

    destinationsRef.send({ type: 'modal.openCreate' });
    destinationsRef.send({
      type: 'destination.create',
      formData: { ...EMPTY_DESTINATION_CREATION_FORM, destinationName: 'Archive' },
    });
    await waitFor(
      destinationsRef,
      (snapshot) =>
        Boolean(snapshot.context.apiKeyError) || snapshot.matches({ configuring: 'idle' })
    );

    expect(http.fetch).toHaveBeenLastCalledWith(
      '/internal/streams/destinations/api_key/privileges',
      expect.objectContaining({ method: 'POST' })
    );
    expect(destinationsRef.getSnapshot().context.apiKeyError).toBe(
      "Your account can't create API keys."
    );
    expect(canvas.getSnapshot().context.nextUnit).toBe(unit);
    expect(persist).not.toHaveBeenCalled();
    canvas.stop();
  });

  it('stages a destination with the wiring and drops both on reload without saving', async () => {
    const saved = loadedUnit();
    const withNewDestination = withArchive(saved);
    const draft = connectLine(
      withNewDestination,
      { kind: 'source', id: 'src' },
      { kind: 'destination', id: 'archive' }
    );
    const persist = jest.fn(async (unit: Unit) => unit);
    const history = { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() };
    const { canvas } = startCanvas(persist, saved, history);
    await waitForUnitReady(canvas);

    canvas.send({
      type: 'unit.changed',
      unitDefinition: withNewDestination,
      destinationIds: ['archive'],
      intent: 'create',
    });
    await waitForUnitReady(canvas);

    expect(persist).not.toHaveBeenCalled();
    expect(canvas.getSnapshot().context.unit).toEqual(saved);
    expect(canvas.getSnapshot().context.nextUnit).toEqual(withNewDestination);
    expect(history.record).toHaveBeenCalledTimes(1);

    canvas.send({ type: 'unit.stage', unitDefinition: draft });
    canvas.send({ type: 'unit.reload' });
    await waitForUnitReady(canvas);

    expect(canvas.getSnapshot().context.nextUnit).toEqual(saved);
    expect(persist).not.toHaveBeenCalled();
    canvas.stop();
  });

  it('saves the original credentials after restoring an identically named draft destination', async () => {
    const saved = loadedUnit();
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas } = startCanvas(persist, saved);
    await waitForUnitReady(canvas);
    const { destinationsRef } = canvas.getSnapshot().context;
    const stageArchive = (secretAccessKey: string): Unit => {
      destinationsRef.send({ type: 'modal.openCreate' });
      destinationsRef.send({
        type: 'destination.create',
        formData: {
          ...EMPTY_DESTINATION_CREATION_FORM,
          destinationName: 'Archive',
          storageKind: 'external_storage',
          s3: {
            region: 'eu-west-1',
            bucket: 'demo-bucket',
            prefix: '',
            accessKeyId: 'AKIA',
            secretAccessKey,
          },
        },
      });
      return canvas.getSnapshot().context.nextUnit;
    };

    const original = stageArchive('original-credential');
    canvas.send({ type: 'unit.stage', unitDefinition: saved });
    const replacement = stageArchive('replacement-credential');
    const originalId = original.unit.destinations.find(({ name }) => name === 'Archive')?.id;
    if (!originalId) throw new Error('Expected an original destination');
    expect(replacement.unit.destinations.find(({ name }) => name === 'Archive')?.id).not.toBe(
      originalId
    );
    expect(persist).not.toHaveBeenCalled();

    canvas.send({ type: 'unit.stage', unitDefinition: original });
    canvas.send({ type: 'unit.save' });
    await waitForUnitReady(canvas);
    const credentials = s3CredentialNames(originalId);
    expect(persist).toHaveBeenCalledWith(original, {
      [credentials.accessKeyId]: 'AKIA',
      [credentials.secretAccessKey]: 'original-credential',
    });
    canvas.stop();
  });

  it('refuses to re-create an S3 destination whose new id overflows its credential names', async () => {
    const saved = loadedUnit();
    const name = 'a'.repeat(238);
    const { canvas } = startCanvas(async (unit) => unit, saved);
    await waitForUnitReady(canvas);
    const { destinationsRef } = canvas.getSnapshot().context;
    const createS3 = () => {
      destinationsRef.send({ type: 'modal.openCreate' });
      destinationsRef.send({
        type: 'destination.create',
        formData: {
          ...EMPTY_DESTINATION_CREATION_FORM,
          destinationName: name,
          storageKind: 'external_storage',
          s3: {
            region: 'eu-west-1',
            bucket: 'demo-bucket',
            prefix: '',
            accessKeyId: 'AKIA',
            secretAccessKey: 'shh',
          },
        },
      });
    };

    createS3();
    expect(
      getUnitDestinations(canvas.getSnapshot().context.nextUnit).map(({ id }) => id)
    ).toContain(name);
    canvas.send({ type: 'unit.stage', unitDefinition: saved });
    createS3();

    const { unit, nextUnit } = canvas.getSnapshot().context;
    expect(nextUnit).toBe(unit);
    expect(destinationsRef.getSnapshot().matches({ configuring: 'supplyingConfiguration' })).toBe(
      true
    );
    canvas.stop();
  });

  it('keeps the router open to reconnecting a staged-disconnected signal after a create', async () => {
    const saved = routedUnit();
    const from = { kind: 'source', id: 'metrics-src' } as const;
    const to = { kind: 'pipeline', id: 'p-src' } as const;
    const staged = disconnectLine(saved, from, to);
    const stagedWithArchive = withArchive(staged);
    const { canvas } = startCanvas(async (unit) => unit, saved);
    await waitForUnitReady(canvas);

    canvas.send({ type: 'unit.stage', unitDefinition: staged });
    canvas.send({
      type: 'unit.changed',
      unitDefinition: stagedWithArchive,
      destinationIds: ['archive'],
      intent: 'create',
    });
    await waitForUnitReady(canvas);

    const { nextUnit } = canvas.getSnapshot().context;
    expect(canConnectLine(nextUnit, from, to)).toBe(true);
    expect(nextUnit).toEqual(stagedWithArchive);
    expect(nextUnit.unit.pipelines[0].supported_telemetry).toEqual(['logs', 'metrics']);
    canvas.stop();
  });
});

type CanvasActor = Actor<typeof canvasStateMachine>;
type CanvasSnapshot = SnapshotFrom<typeof canvasStateMachine>;

const ready = (snapshot: CanvasSnapshot) => snapshot.matches({ ready: { unit: 'ready' } });
const failed = (snapshot: CanvasSnapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } });

const s3Node: UnitDestination = {
  id: 's3-archive',
  name: 'S3 archive',
  type: 's3',
  supported_telemetry: ['logs'],
  config: [],
};

describe('canvasStateMachine', () => {
  const unit = createDefaultUnit();
  const unitWithS3 = withUnitDestinations(unit, [...getUnitDestinations(unit), s3Node]);
  const secrets = { 's3-archive-secret-access-key': 'shh' };
  let core: ReturnType<typeof coreMock.createStart>;
  let persist: jest.Mock;
  let load: jest.Mock;
  let actor: CanvasActor;

  beforeEach(async () => {
    core = coreMock.createStart();
    persist = jest.fn(async (unitDefinition: Unit) => unitDefinition);
    load = jest.fn(async () => unit);
    const implementations = createCanvasMachineImplementations({
      core,
      urlStateStorageContainer: {
        get: () => undefined,
        set: jest.fn(),
      } as unknown as IKbnUrlStateStorage,
      apiKeyGenerationDeps: {
        streamsRepositoryClient: { fetch: jest.fn() },
        unitId: STREAMS_DEFAULT_UNIT_ID,
      } as unknown as DestinationApiKeyGenerationDeps,
      timeState,
      timeState$: EMPTY,
      loadUnitDefinition: load,
      persistUnitDefinition: persist,
      createHistoryRef: {
        current: { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() },
      },
    });
    const idle = createMachine({ initial: 'idle', states: { idle: {} } });
    actor = createActor(
      canvasStateMachine.provide({
        ...implementations,
        actors: {
          ...implementations.actors,
          sourcesMachine: idle as unknown as typeof sourcesStateMachine,
          destinationsMachine: idle as unknown as typeof destinationsStateMachine,
        },
      }),
      { input: defaultCanvasUrlState }
    );
    actor.start();
    await waitFor(actor, ready);
  });

  afterEach(() => {
    actor.stop();
  });

  const stageDestination = () => {
    actor.send({
      type: 'unit.changed',
      unitDefinition: unitWithS3,
      destinationIds: ['s3-archive'],
      intent: 'create',
      secrets,
    });
  };

  it('keeps destination secrets for Save, including after a rejected publish', async () => {
    persist.mockRejectedValueOnce(new Error('boom'));
    stageDestination();
    expect(persist).not.toHaveBeenCalled();

    actor.send({ type: 'unit.save' });
    await waitFor(actor, failed);
    expect(persist).toHaveBeenLastCalledWith(unitWithS3, secrets);
    expect(actor.getSnapshot().context.nextUnit).toBe(unitWithS3);
    expect(core.notifications.toasts.addError).not.toHaveBeenCalled();

    actor.send({ type: 'unit.save' });
    await waitFor(actor, ready);
    expect(persist).toHaveBeenLastCalledWith(unitWithS3, secrets);
    expect(actor.getSnapshot().context.draftDestinations).toEqual({});
  });

  it('omits secrets of removed draft destinations and includes them if restored', async () => {
    stageDestination();
    const withoutDestination = {
      ...unit,
      ui_metadata: { nodes: { 'debug-out': { x: 1, y: 2 } } },
    };
    actor.send({ type: 'unit.stage', unitDefinition: withoutDestination });
    persist.mockRejectedValueOnce(new Error('boom'));
    actor.send({ type: 'unit.save' });
    await waitFor(actor, failed);
    expect(persist).toHaveBeenLastCalledWith(withoutDestination, undefined);

    actor.send({ type: 'unit.stage', unitDefinition: unitWithS3 });
    actor.send({ type: 'unit.save' });
    await waitFor(actor, ready);
    expect(persist).toHaveBeenLastCalledWith(unitWithS3, secrets);
  });

  it('drops destination credentials when reloading the saved Map', async () => {
    stageDestination();
    actor.send({ type: 'unit.reload' });
    await waitFor(actor, ready);
    expect(actor.getSnapshot().context.draftDestinations).toEqual({});
    expect(actor.getSnapshot().context.nextUnit).toBe(unit);
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('canvas destination keys', () => {
  const MINT = 'POST /internal/streams/destinations/api_key';
  const DELETE = 'DELETE /internal/streams/destinations/api_key';
  const unit = createDefaultUnit();
  const localDestination = (id: string): UnitDestination => ({
    id,
    name: id,
    type: 'elasticsearch',
    supported_telemetry: ['logs'],
  });
  const withLocal = (base: Unit, id: string) =>
    withUnitDestinations(base, [...getUnitDestinations(base), localDestination(id)]);
  const unitWithLocal = withLocal(unit, 'local-es');
  const credential = localElasticsearchCredentialName('local-es');
  const kibanaError = (statusCode: number) =>
    Object.assign(new Error('Rejected'), {
      name: 'HttpFetchError',
      request: {},
      body: { statusCode, error: 'Error', message: 'Rejected' },
    });
  const lostResponse = () => new TypeError('Failed to fetch');

  let fetch: jest.Mock;
  let persist: jest.Mock;
  let load: jest.Mock;
  let core: ReturnType<typeof coreMock.createStart>;
  let actor: CanvasActor;
  let now: number;

  beforeEach(async () => {
    now = Date.parse('2026-01-01T00:00:00.000Z');
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    let minted = 0;
    fetch = jest.fn(async (endpoint: string) => {
      if (endpoint !== MINT) {
        return { invalidatedApiKeys: [] };
      }
      minted++;
      return { id: `key-${minted}`, name: 'n', createdAt: '', encodedApiKey: `secret-${minted}` };
    });
    persist = jest.fn(async (unitDefinition: Unit) => unitDefinition);
    load = jest.fn(async () => unit);
    core = coreMock.createStart();
    const implementations = createCanvasMachineImplementations({
      core,
      urlStateStorageContainer: {
        get: () => undefined,
        set: jest.fn(),
      } as unknown as IKbnUrlStateStorage,
      apiKeyGenerationDeps: {
        streamsRepositoryClient: { fetch },
        unitId: STREAMS_DEFAULT_UNIT_ID,
      } as unknown as DestinationApiKeyGenerationDeps,
      timeState,
      timeState$: EMPTY,
      loadUnitDefinition: load,
      persistUnitDefinition: persist,
      createHistoryRef: {
        current: { record: jest.fn(), reset: jest.fn(), rebase: jest.fn() },
      },
    });
    const idle = createMachine({ initial: 'idle', states: { idle: {} } });
    actor = createActor(
      canvasStateMachine.provide({
        ...implementations,
        actors: {
          ...implementations.actors,
          sourcesMachine: idle as unknown as typeof sourcesStateMachine,
          destinationsMachine: idle as unknown as typeof destinationsStateMachine,
        },
      }),
      { input: defaultCanvasUrlState }
    );
    actor.start();
    await waitFor(actor, ready);
  });

  afterEach(() => {
    actor.stop();
    jest.restoreAllMocks();
  });

  const stageLocal = (unitDefinition: Unit, id: string) => {
    actor.send({
      type: 'unit.changed',
      unitDefinition,
      destinationIds: [id],
      intent: 'create',
      draftApiKeyPatterns: ['logs-*'],
    });
  };
  const save = async (outcome: (snapshot: CanvasSnapshot) => boolean) => {
    actor.send({ type: 'unit.save' });
    await waitFor(actor, outcome);
  };
  const mintCount = () => fetch.mock.calls.filter(([endpoint]) => endpoint === MINT).length;
  const deletedKeyIds = () =>
    fetch.mock.calls
      .filter(([endpoint]) => endpoint === DELETE)
      .map(([, { params }]) => params.body.apiKeyId);

  it('mints the key during Save and sends it with the unit', async () => {
    stageLocal(unitWithLocal, 'local-es');
    expect(mintCount()).toBe(0);

    await save(ready);

    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-1' });
    expect(mintCount()).toBe(1);
    expect(deletedKeyIds()).toEqual([]);
  });

  it('deletes the key when Kibana rejects the save and the destination is not stored', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(400));

    await save(failed);

    expect(load).toHaveBeenCalledTimes(2);
    expect(deletedKeyIds()).toEqual(['key-1']);
    await save(ready);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-2' });
  });

  it('keeps the key for the retry when the response is lost', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(lostResponse());

    await save(failed);
    expect(load).toHaveBeenCalledTimes(1);
    expect(deletedKeyIds()).toEqual([]);

    await save(ready);
    expect(mintCount()).toBe(1);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-1' });
    expect(deletedKeyIds()).toEqual([]);
  });

  it('keeps the key for the retry when a gateway answers in place of Kibana', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(503));

    await save(failed);
    expect(load).toHaveBeenCalledTimes(1);
    expect(deletedKeyIds()).toEqual([]);

    await save(ready);
    expect(mintCount()).toBe(1);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-1' });
  });

  it('deletes the held key of a destination removed before the retry once a save lands', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(lostResponse());
    await save(failed);

    const withoutLocal = withUnitSources(unit, [
      ...getUnitSources(unit),
      { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
    ]);
    actor.send({ type: 'unit.stage', unitDefinition: withoutLocal });
    await save(ready);

    expect(persist).toHaveBeenLastCalledWith(withoutLocal, undefined);
    expect(deletedKeyIds()).toEqual(['key-1']);
  });

  it('warns and deletes a replaced key again on the next save when its delete fails', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(lostResponse());
    await save(failed);
    now += 6 * 60 * 1000;
    const respond = fetch.getMockImplementation();
    fetch.mockImplementation(async (endpoint: string, options: unknown) => {
      if (endpoint === DELETE && deletedKeyIds().length === 1) {
        throw lostResponse();
      }
      return respond?.(endpoint, options);
    });

    await save(ready);
    expect(deletedKeyIds()).toEqual(['key-1']);
    expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Some API keys may still be active' })
    );

    actor.send({
      type: 'unit.stage',
      unitDefinition: withUnitSources(unitWithLocal, [
        ...getUnitSources(unitWithLocal),
        { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
      ]),
    });
    await save(ready);
    expect(deletedKeyIds()).toEqual(['key-1', 'key-1']);
  });

  it('warns when a Discard cannot delete a key', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(500));
    load.mockResolvedValueOnce(unitWithLocal);
    await save(failed);
    const respond = fetch.getMockImplementation();
    fetch.mockImplementation(async (endpoint: string, options: unknown) => {
      if (endpoint === DELETE) {
        throw lostResponse();
      }
      return respond?.(endpoint, options);
    });

    actor.send({ type: 'unit.discard' });
    await waitFor(actor, ready);

    expect(deletedKeyIds()).toEqual(['key-1']);
    expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Some API keys may still be active' })
    );
  });

  it('keeps the key when the destination is stored despite the error', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(500));
    load.mockResolvedValueOnce(unitWithLocal);

    await save(failed);
    expect(deletedKeyIds()).toEqual([]);

    await save(ready);
    expect(mintCount()).toBe(1);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-1' });
  });

  it('mints a new key for a retry after the grace period and deletes the old one only once a save lands', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(lostResponse());
    await save(failed);

    now += 6 * 60 * 1000;
    persist.mockRejectedValueOnce(lostResponse());
    await save(failed);
    expect(mintCount()).toBe(2);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-2' });
    expect(deletedKeyIds()).toEqual([]);

    await save(ready);
    expect(mintCount()).toBe(2);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-2' });
    expect(deletedKeyIds()).toEqual(['key-1']);
  });

  it('mints a new key for the retry when deleting the unused key may have failed', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(400));
    const respond = fetch.getMockImplementation();
    fetch.mockImplementation(async (endpoint: string, options: unknown) => {
      if (endpoint === DELETE && deletedKeyIds().length === 1) {
        throw lostResponse();
      }
      return respond?.(endpoint, options);
    });

    await save(failed);
    expect(deletedKeyIds()).toEqual(['key-1']);

    await save(ready);
    expect(mintCount()).toBe(2);
    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, { [credential]: 'secret-2' });
    expect(deletedKeyIds()).toEqual(['key-1', 'key-1']);
  });

  it('mints a new key for the retry after a source save replaced what the failed save stored', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(500));
    load.mockResolvedValueOnce(unitWithLocal);
    await save(failed);

    actor.send({
      type: 'unit.changed',
      unitDefinition: withUnitSources(unitWithLocal, [
        ...getUnitSources(unitWithLocal),
        { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
      ]),
      sourceIds: ['intake'],
      intent: 'create',
    });
    await waitFor(actor, ready);
    expect(getUnitDestinations(persist.mock.calls[1][0]).map(({ id }) => id)).not.toContain(
      'local-es'
    );

    await save(ready);
    expect(mintCount()).toBe(2);
    expect(persist).toHaveBeenLastCalledWith(expect.objectContaining({ unit: expect.anything() }), {
      [credential]: 'secret-2',
    });
    expect(deletedKeyIds()).toEqual(['key-1']);
  });

  it('deletes only the keys minted in an attempt whose next mint fails', async () => {
    stageLocal(unitWithLocal, 'local-es');
    stageLocal(withLocal(unitWithLocal, 'other-es'), 'other-es');
    const mint = fetch.getMockImplementation();
    fetch.mockImplementation(async (endpoint: string, options: unknown) => {
      if (endpoint === MINT && mintCount() === 2) {
        throw new Error('Mint failed');
      }
      return mint?.(endpoint, options);
    });

    await save(failed);

    expect(persist).not.toHaveBeenCalled();
    expect(deletedKeyIds()).toEqual(['key-1']);
  });

  it('leaves a failed Save to the review modal, with no toast', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(400));
    await save(failed);

    expect(core.notifications.toasts.addError).not.toHaveBeenCalled();
    expect(actor.getSnapshot().context.error?.message).toBeDefined();
  });

  describe('new sources', () => {
    const createSource = async (id = 'intake') => {
      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(unit, [
          ...getUnitSources(unit),
          { id, type: 'otlp', supported_telemetry: ['logs'] },
        ]),
        sourceIds: [id],
        intent: 'create',
      });
      await waitFor(actor, ready);
    };
    const newSourceIds = () => actor.getSnapshot().context.newSourceIds;

    it('lists a source created on the Map and lets Save run for it alone', async () => {
      await createSource();
      expect(newSourceIds()).toEqual(['intake']);

      await save(ready);

      expect(persist).toHaveBeenCalledTimes(2);
      expect(newSourceIds()).toBeUndefined();
    });

    it('keeps the list when a Save fails, with or without a response', async () => {
      await createSource();
      persist.mockRejectedValueOnce(kibanaError(400));
      await save(failed);
      expect(newSourceIds()).toEqual(['intake']);

      persist.mockRejectedValueOnce(lostResponse());
      await save(failed);
      expect(newSourceIds()).toEqual(['intake']);
    });

    describe('unsaved mark', () => {
      const sendCreate = () =>
        actor.send({
          type: 'unit.changed',
          unitDefinition: withUnitSources(unit, [
            ...getUnitSources(unit),
            { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
          ]),
          sourceIds: ['intake'],
          intent: 'create',
        });
      const marksSource = () => {
        const snapshot = actor.getSnapshot();
        const { context } = snapshot;
        const changes = diffUnits(context.unit, context.nextUnit, {
          newSourceIds: context.newSourceIds ?? [],
        });
        return getUnsavedMarks(
          changes,
          buildUnitGraph(context.nextUnit),
          selectSavingSourceIds(snapshot)
        ).nodeIds.has(configuredSourceNodeId('intake'));
      };
      const changeCount = () => {
        const { context } = actor.getSnapshot();
        return diffUnits(context.unit, context.nextUnit, {
          newSourceIds: context.newSourceIds ?? [],
        }).length;
      };
      const holdPersist = () => {
        let answer: (outcome: Error | undefined) => void = () => {};
        persist.mockImplementationOnce(
          (unitDefinition: Unit) =>
            new Promise((resolve, reject) => {
              answer = (outcome) => (outcome ? reject(outcome) : resolve(unitDefinition));
            })
        );
        return (outcome?: Error) => answer(outcome);
      };

      it('marks a new source while its create saves, without counting it yet, and after it answers', async () => {
        const answer = holdPersist();
        sendCreate();
        expect(actor.getSnapshot().matches({ ready: { unit: 'savingSource' } })).toBe(true);
        expect(marksSource()).toBe(true);
        expect(changeCount()).toBe(0);

        answer();
        await waitFor(actor, ready);

        expect(selectSavingSourceIds(actor.getSnapshot())).toEqual([]);
        expect(marksSource()).toBe(true);
        expect(changeCount()).toBe(1);
      });

      it('drops the mark when the create fails', async () => {
        const answer = holdPersist();
        sendCreate();
        expect(marksSource()).toBe(true);

        answer(kibanaError(400));
        await waitFor(actor, ready);

        expect(marksSource()).toBe(false);
      });
    });

    it('clears the list on reload', async () => {
      await createSource();
      actor.send({ type: 'unit.reload' });
      await waitFor(actor, ready);
      expect(newSourceIds()).toBeUndefined();
    });

    it('ignores Save when the unsaved unit equals the saved one', async () => {
      actor.send({
        type: 'unit.stage',
        unitDefinition: structuredClone(actor.getSnapshot().context.unit),
      });
      actor.send({ type: 'unit.save' });

      expect(actor.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
      expect(persist).not.toHaveBeenCalled();
    });
  });

  describe('discard', () => {
    let stored: Unit;
    let assigned: number;
    const sourceIds = (unitDefinition: Unit) => getUnitSources(unitDefinition).map(({ id }) => id);
    /**
     * Stores the unit as the server does: a source it already had keeps its creation id. Answers as
     * the repository does, with the ids of the added sources only.
     */
    const putStored = (unitDefinition: Unit): Unit => {
      const before = new Set(sourceIds(stored));
      const ids = Object.fromEntries(
        sourceIds(unitDefinition).map((id) => [
          id,
          (before.has(id) && getSourceCreationId(stored, id)) || `created-${++assigned}`,
        ])
      );
      stored = { ...omit(unitDefinition, 'source_creation_ids'), source_creation_ids: ids };
      const added = Object.entries(ids).filter(([id]) => !before.has(id));
      const answer = omit(stored, 'source_creation_ids');
      return added.length > 0
        ? { ...answer, source_creation_ids: Object.fromEntries(added) }
        : answer;
    };
    const withCreationId = (current: Unit, id: string, creationId?: string): Unit => ({
      ...current,
      source_creation_ids:
        creationId === undefined
          ? omit(current.source_creation_ids, id)
          : { ...current.source_creation_ids, [id]: creationId },
    });
    beforeEach(() => {
      stored = unit;
      assigned = 0;
      persist.mockImplementation(async (unitDefinition: Unit) => putStored(unitDefinition));
      load.mockImplementation(async () => stored);
    });
    const createSource = async (
      id = 'intake',
      telemetry: UnitSource['supported_telemetry'] = ['logs'],
      fields: Partial<UnitSource> = {}
    ) => {
      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(unit, [
          ...getUnitSources(unit),
          { id, type: 'otlp', supported_telemetry: telemetry, ...fields },
        ]),
        sourceIds: [id],
        intent: 'create',
      });
      await waitFor(actor, ready);
    };
    const discard = async (outcome: (snapshot: CanvasSnapshot) => boolean = ready) => {
      actor.send({ type: 'unit.discard' });
      await waitFor(actor, outcome);
    };
    const context = () => actor.getSnapshot().context;
    const withIntakeFields =
      (fields: Partial<UnitSource>) =>
      (current: Unit): Unit =>
        withUnitSources(
          current,
          getUnitSources(current).map((source) =>
            source.id === 'intake' ? { ...source, ...fields } : source
          )
        );
    const expectKeptWarning = () => {
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Discard kept a new source',
        text: 'Discard kept intake. It did not revoke any API keys for this source.',
      });
    };

    it('discards edits locally when nothing is stored or kept', async () => {
      stageLocal(unitWithLocal, 'local-es');
      await discard();

      expect(load).toHaveBeenCalledTimes(1);
      expect(persist).not.toHaveBeenCalled();
      expect(context().nextUnit).toBe(context().unit);
      expect(context().draftDestinations).toEqual({});
    });

    it('deletes a new source from the stored unit with one PUT', async () => {
      await createSource();
      stageLocal(withLocal(context().nextUnit, 'local-es'), 'local-es');
      await discard();

      expect(load).toHaveBeenCalledTimes(2);
      expect(persist).toHaveBeenCalledTimes(2);
      expect(sourceIds(persist.mock.calls[1][0])).not.toContain('intake');
      expect(persist.mock.calls[1]).toHaveLength(1);
      expect(mintCount()).toBe(0);
      expect(context().newSourceIds).toBeUndefined();
      expect(context().nextUnit).toBe(context().unit);
      expect(sourceIds(context().unit)).not.toContain('intake');
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the stored unit has no creation id for it',
        (current: Unit): Unit => withCreationId(current, 'intake'),
      ],
      [
        'its creation id in the stored unit is different',
        (current: Unit): Unit => withCreationId(current, 'intake', 'theirs'),
      ],
      [
        'another tab connected it',
        (current: Unit): Unit => ({
          ...current,
          unit: {
            ...current.unit,
            pipelines: [
              {
                id: 'p-intake',
                supported_telemetry: ['logs'],
                config: [{ name: 'sources', value: ['intake'] }],
              },
            ],
          },
        }),
      ],
      ['another caller added a description', withIntakeFields({ description: 'Shop logs' })],
      [
        'another caller added a config entry',
        withIntakeFields({ config: [{ name: 'endpoint', value: 'https://intake.example' }] }),
      ],
    ])('warns that it kept a new source when %s', async (_, change) => {
      await createSource();
      stored = change(stored);
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Discard kept a new source',
        text: 'Discard kept intake. It did not revoke any API keys for this source.',
      });
    });

    it('warns that it kept a new source when another caller changed its config entry', async () => {
      await createSource('intake', ['logs'], {
        config: [{ name: 'endpoint', value: 'https://ours.example' }],
      });
      stored = withIntakeFields({
        config: [{ name: 'endpoint', value: 'https://theirs.example' }],
      })(stored);
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expectKeptWarning();
    });

    it('deletes a new source whose signals the server stored in another order', async () => {
      await createSource('intake', ['logs', 'metrics']);
      stored = withIntakeFields({ supported_telemetry: ['metrics', 'logs'] })(stored);
      await discard();

      expect(persist).toHaveBeenCalledTimes(2);
      expect(sourceIds(context().unit)).not.toContain('intake');
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('deletes an untouched new source as the create form builds it', async () => {
      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(unit, [
          ...getUnitSources(unit),
          createUnitSource({ id: 'intake', name: 'intake', type: 'otlp' }),
        ]),
        sourceIds: ['intake'],
        intent: 'create',
      });
      await waitFor(actor, ready);
      await discard();

      expect(persist).toHaveBeenCalledTimes(2);
      expect(sourceIds(context().unit)).not.toContain('intake');
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('keeps a new source that a stored pipeline reads from', async () => {
      await createSource();
      stored = {
        ...stored,
        unit: {
          ...stored.unit,
          pipelines: [
            {
              id: 'p-intake',
              supported_telemetry: ['logs'],
              config: [{ name: 'sources', value: ['intake'] }],
            },
          ],
        },
      };
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(context().unit).toBe(stored);
      expect(context().newSourceIds).toBeUndefined();
    });

    it.each([
      ['name', { name: 'Theirs' }],
      ['type', { type: 'nop' as const }],
    ])(
      'keeps a source that another tab put under the same id with a different %s',
      async (_, change) => {
        await createSource();
        stored = withUnitSources(
          stored,
          getUnitSources(stored).map((source) =>
            source.id === 'intake' ? { ...source, ...change } : source
          )
        );
        await discard();

        expect(persist).toHaveBeenCalledTimes(1);
        expect(context().unit).toBe(stored);
        expect(sourceIds(context().unit)).toContain('intake');
        expect(context().nextUnit).toBe(context().unit);
        expect(context().newSourceIds).toBeUndefined();
      }
    );

    it('keeps a source that another tab deleted and created again with the same fields', async () => {
      await createSource();
      expect(getSourceCreationId(stored, 'intake')).toBeDefined();
      stored = withCreationId(stored, 'intake', 'theirs');
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expect(context().newSourceIds).toBeUndefined();
    });

    it('keeps a source that another client deleted and wrote back from an earlier GET', async () => {
      await createSource();
      const earlier = stored;
      putStored(
        withUnitSources(
          stored,
          getUnitSources(stored).filter(({ id }) => id !== 'intake')
        )
      );
      putStored(earlier);
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expect(context().newSourceIds).toBeUndefined();
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Discard kept a new source',
        text: 'Discard kept intake. It did not revoke any API keys for this source.',
      });
    });

    it('keeps and warns for a new source when the answer to its create had no creation id', async () => {
      persist.mockImplementationOnce(async (unitDefinition: Unit) =>
        omit(putStored(unitDefinition), 'source_creation_ids')
      );
      await createSource();
      expect(getSourceCreationId(context().unit, 'intake')).toBeUndefined();
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
    });

    it('keeps the held creation id of a source that the answer to a second create does not list', async () => {
      await createSource();
      const earlier = stored;
      putStored(
        withUnitSources(
          stored,
          getUnitSources(stored).filter(({ id }) => id !== 'intake')
        )
      );
      putStored(earlier);
      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(context().unit, [
          ...getUnitSources(context().unit),
          { id: 'second', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
        sourceIds: ['second'],
        intent: 'create',
      });
      await waitFor(actor, ready);
      expect(getSourceCreationId(context().unit, 'intake')).not.toBe(
        getSourceCreationId(stored, 'intake')
      );

      await discard();

      expect(sourceIds(context().unit)).toContain('intake');
      expect(sourceIds(context().unit)).not.toContain('second');
    });

    it('deletes both new sources when another client deleted the first and the second create added it back', async () => {
      await createSource('intake');
      putStored(
        withUnitSources(
          stored,
          getUnitSources(stored).filter(({ id }) => id !== 'intake')
        )
      );
      await createSource('spare');
      expect(getSourceCreationId(context().unit, 'intake')).toBe(
        getSourceCreationId(stored, 'intake')
      );

      await discard();

      expect(sourceIds(stored)).not.toContain('intake');
      expect(sourceIds(stored)).not.toContain('spare');
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('deletes its own new source with the id constructor', async () => {
      await createSource('constructor');
      await discard();

      expect(persist).toHaveBeenCalledTimes(2);
      expect(sourceIds(context().unit)).not.toContain('constructor');
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('takes no unsaved change from a unit that differs only in creation ids', async () => {
      await createSource();
      actor.send({
        type: 'unit.stage',
        unitDefinition: { ...context().unit, source_creation_ids: { intake: 'other' } },
      });

      expect(context().nextUnit).toBe(context().unit);
      expect(diffUnits(context().unit, context().nextUnit, { newSourceIds: [] })).toEqual([]);
    });

    describe('through the unit repository', () => {
      /** The server as the repository sees it: it assigns creation ids and can fail the layout write. */
      const createServer = () => {
        let assignedIds = 0;
        let current: Unit = { ...unit, source_creation_ids: {} };
        const server = {
          failLayoutWrite: false,
          get: (): Unit => current,
          put: (body: StreamsUnit.UpsertRequest) => {
            const before = new Set(getUnitSources(current).map(({ id }) => id));
            const ids: Record<string, string> = Object.fromEntries(
              getUnitSources({ ...current, unit: body.unit }).map(({ id }) => [
                id,
                (before.has(id) && getSourceCreationId(current, id)) || `server-${++assignedIds}`,
              ])
            );
            current = {
              unit: body.unit,
              ui_metadata: server.failLayoutWrite ? current.ui_metadata : body.ui_metadata,
              source_creation_ids: ids,
            };
            return {
              acknowledged: true,
              added_source_creation_ids: Object.fromEntries(
                Object.entries(ids).filter(([id]) => !before.has(id))
              ),
              ...(server.failLayoutWrite ? { ui_metadata_not_persisted: true } : {}),
            };
          },
        };
        const streamsRepositoryClient = {
          fetch: jest.fn(async (endpoint: string, { params }: { params: { body?: unknown } }) =>
            endpoint.startsWith('GET')
              ? server.get()
              : server.put(params.body as StreamsUnit.UpsertRequest)
          ),
        } as unknown as StreamsRepositoryClient;
        const repository = createUnitRepository({
          streamsRepositoryClient,
          unitId: STREAMS_DEFAULT_UNIT_ID,
        });
        persist.mockImplementation(repository.persist);
        load.mockImplementation(repository.load);
        return { server, streamsRepositoryClient };
      };

      it.each([
        ['all writes succeed', false],
        ['the layout write fails on the delete', true],
      ])(
        'keeps a source another client deleted and wrote back from an earlier GET when %s',
        async (_, failOnDelete) => {
          const { server } = createServer();
          await createSource();
          const earlier = server.get();

          server.failLayoutWrite = failOnDelete;
          server.put({
            unit: {
              ...earlier.unit,
              sources: earlier.unit.sources.filter(({ id }) => id !== 'intake'),
            },
            ui_metadata: earlier.ui_metadata,
          });
          server.failLayoutWrite = false;
          server.put(earlier as StreamsUnit.UpsertRequest);
          await discard();

          expect(sourceIds(server.get())).toContain('intake');
          expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
            title: 'Discard kept a new source',
            text: 'Discard kept intake. It did not revoke any API keys for this source.',
          });
        }
      );

      it('keeps and warns for a source another client created first under the same id', async () => {
        const { server } = createServer();
        // Another client adds `intake` after this tab loaded, so the tab also picks that id.
        server.put({
          unit: {
            ...unit.unit,
            sources: [
              ...unit.unit.sources,
              { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
            ],
          },
          ui_metadata: unit.ui_metadata,
        });
        await createSource();
        expect(getSourceCreationId(context().unit, 'intake')).toBeUndefined();

        await discard();

        expect(sourceIds(server.get())).toContain('intake');
        expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
          title: 'Discard kept a new source',
          text: 'Discard kept intake. It did not revoke any API keys for this source.',
        });
      });

      it('keeps and warns for a new source whose first create landed without an answer and was sent again', async () => {
        const { server, streamsRepositoryClient } = createServer();
        (streamsRepositoryClient.fetch as jest.Mock).mockImplementationOnce(
          async (
            _endpoint: string,
            { params }: { params: { body: StreamsUnit.UpsertRequest } }
          ) => {
            server.put(params.body);
            throw new Error('Network error');
          }
        );
        await createSource();
        expect(sourceIds(context().unit)).not.toContain('intake');
        await createSource();

        await discard();

        expect(sourceIds(server.get())).toContain('intake');
        expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
          title: 'Discard kept a new source',
          text: 'Discard kept intake. It did not revoke any API keys for this source.',
        });
      });

      it('deletes both new sources when another client deleted the first and the second create added it back', async () => {
        const { server } = createServer();
        await createSource('intake');
        const created = server.get();
        server.put({
          unit: {
            ...created.unit,
            sources: created.unit.sources.filter(({ id }) => id !== 'intake'),
          },
          ui_metadata: created.ui_metadata,
        });
        await createSource('spare');

        await discard();

        expect(sourceIds(server.get())).not.toContain('intake');
        expect(sourceIds(server.get())).not.toContain('spare');
        expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
      });

      it('keeps and warns for a source created again while a PUT whose publish failed was running', async () => {
        const { server } = createServer();
        await createSource();
        // The failing PUT read this document. Another client then deletes and creates `intake` again.
        const snapshot = server.get();
        server.put({
          unit: {
            ...snapshot.unit,
            sources: snapshot.unit.sources.filter(({ id }) => id !== 'intake'),
          },
          ui_metadata: snapshot.ui_metadata,
        });
        server.put(snapshot as StreamsUnit.UpsertRequest);
        const replacement = getSourceCreationId(server.get(), 'intake');
        // The rollback writes the snapshot's unit, with ids assigned against the document it overwrites.
        server.put(snapshot as StreamsUnit.UpsertRequest);
        expect(getSourceCreationId(server.get(), 'intake')).toBe(replacement);

        await discard();

        expect(sourceIds(server.get())).toContain('intake');
        expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
          title: 'Discard kept a new source',
          text: 'Discard kept intake. It did not revoke any API keys for this source.',
        });
      });

      /** Another client saves an edit on `intake`, which keeps its creation id. */
      const editStoredIntake = (
        server: ReturnType<typeof createServer>['server'],
        fields: Partial<UnitSource>
      ) => {
        const current = server.get();
        server.put({
          unit: {
            ...current.unit,
            sources: current.unit.sources.map((source) =>
              source.id === 'intake' ? { ...source, ...fields } : source
            ),
          },
          ui_metadata: current.ui_metadata,
        });
      };

      it.each([
        ['adds a description', { description: 'Shop logs' }],
        [
          'adds a config entry',
          { config: [{ name: 'endpoint', value: 'https://intake.example' }] },
        ],
        ['adds a path template', { path_template: '/intake' }],
      ])('keeps and warns for a new source when another client %s', async (_, fields) => {
        const { server } = createServer();
        await createSource();
        const creationId = getSourceCreationId(server.get(), 'intake');
        editStoredIntake(server, fields);
        expect(getSourceCreationId(server.get(), 'intake')).toBe(creationId);

        await discard();

        expect(getUnitSources(server.get()).find(({ id }) => id === 'intake')).toMatchObject(
          fields
        );
        expectKeptWarning();
      });

      it('keeps and warns for a new source when another client changes its config entry', async () => {
        const { server } = createServer();
        await createSource('intake', ['logs'], {
          config: [{ name: 'endpoint', value: 'https://ours.example' }],
        });
        editStoredIntake(server, {
          config: [{ name: 'endpoint', value: 'https://theirs.example' }],
        });

        await discard();

        expect(sourceIds(server.get())).toContain('intake');
        expectKeptWarning();
      });

      it('deletes its own new source when only the order of its signals differs', async () => {
        const { server } = createServer();
        await createSource('intake', ['logs', 'metrics']);
        editStoredIntake(server, { supported_telemetry: ['metrics', 'logs'] });

        await discard();

        expect(sourceIds(server.get())).not.toContain('intake');
        expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
      });

      it('deletes its own untouched new source as the create form builds it', async () => {
        const { server } = createServer();
        actor.send({
          type: 'unit.changed',
          unitDefinition: withUnitSources(unit, [
            ...getUnitSources(unit),
            createUnitSource({ id: 'intake', name: 'intake', type: 'otlp' }),
          ]),
          sourceIds: ['intake'],
          intent: 'create',
        });
        await waitFor(actor, ready);

        await discard();

        expect(sourceIds(server.get())).not.toContain('intake');
        expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
      });

      it('deletes its own new source when the layout write failed at create', async () => {
        const { server, streamsRepositoryClient } = createServer();
        server.failLayoutWrite = true;
        await createSource();
        server.failLayoutWrite = false;

        await discard();

        expect(sourceIds(server.get())).not.toContain('intake');
        expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
        const sentBodies = (streamsRepositoryClient.fetch as jest.Mock).mock.calls
          .map(([, { params }]) => params.body)
          .filter(Boolean);
        expect(sentBodies).not.toContainEqual(
          expect.objectContaining({ source_creation_ids: expect.anything() })
        );
      });
    });

    it('warns that it kept a new source when another caller added a path template', async () => {
      await createSource('intake', ['logs', 'metrics']);
      stored = withIntakeFields({
        supported_telemetry: ['metrics', 'logs'],
        path_template: '/intake',
      })(stored);
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(sourceIds(context().unit)).toContain('intake');
      expectKeptWarning();
    });

    it('only loads the stored unit when the last Save may have landed', async () => {
      const edited = withUnitSources(unit, [
        { id: 'edit', type: 'otlp', supported_telemetry: ['logs'] },
      ]);
      actor.send({ type: 'unit.stage', unitDefinition: edited });
      persist.mockImplementationOnce(async (unitDefinition: Unit) => {
        putStored(unitDefinition);
        throw lostResponse();
      });
      await save(failed);
      expect(context().saveOutcomeUnknown).toBe(true);

      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(context().unit).toBe(stored);
      expect(context().nextUnit).toBe(stored);
      expect(context().saveOutcomeUnknown).toBeUndefined();
    });

    it('deletes a held key whose destination is no longer stored after Kibana rejected the Save', async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(kibanaError(500));
      stored = unitWithLocal;
      await save(failed);
      expect(context().heldDestinationKeys).toBeDefined();
      stored = unit;

      await discard();

      expect(deletedKeyIds()).toEqual(['key-1']);
      expect(context().heldDestinationKeys).toBeUndefined();
      expect(context().supersededDestinationKeys).toBeUndefined();
    });

    it('forgets a held key of a stored local Elasticsearch destination without deleting it', async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(kibanaError(500));
      stored = unitWithLocal;
      await save(failed);
      expect(context().heldDestinationKeys).toBeDefined();

      await discard();

      expect(deletedKeyIds()).toEqual([]);
      expect(context().heldDestinationKeys).toBeUndefined();
      expect(context().supersededDestinationKeys).toBeUndefined();
      expect(context().unit).toBe(unitWithLocal);
    });

    it('keeps a key whose delete failed for the next save', async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(kibanaError(500));
      stored = unitWithLocal;
      await save(failed);
      stored = unit;
      const mint = fetch.getMockImplementation();
      fetch.mockImplementation(async (endpoint: string, options: unknown) => {
        if (endpoint === DELETE) {
          throw new Error('Delete failed');
        }
        return mint?.(endpoint, options);
      });

      await discard();

      expect(context().supersededDestinationKeys).toEqual([
        { destinationId: 'local-es', apiKeyId: 'key-1' },
      ]);
    });

    it('deletes no key and forgets the kept ones while the last Save may have landed', async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(kibanaError(504));
      await save(failed);
      now += 6 * 60 * 1000;
      persist.mockRejectedValueOnce(lostResponse());
      await save(failed);
      expect(context().saveOutcomeUnknown).toBe(true);
      expect(context().heldDestinationKeys).toEqual({
        'local-es': expect.objectContaining({ id: 'key-2' }),
      });
      expect(context().supersededDestinationKeys).toEqual([
        { destinationId: 'local-es', apiKeyId: 'key-1' },
      ]);

      await discard();

      expect(getUnitDestinations(context().unit).map(({ id }) => id)).not.toContain('local-es');
      expect(deletedKeyIds()).toEqual([]);
      expect(context().heldDestinationKeys).toBeUndefined();
      expect(context().supersededDestinationKeys).toBeUndefined();
    });

    /** A Save lands but the delete of the key it replaced fails, so the key waits for a retry. */
    const saveWithFailedKeyDelete = async () => {
      let deleteFails = true;
      const respond = fetch.getMockImplementation();
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(lostResponse());
      await save(failed);
      now += 6 * 60 * 1000;
      fetch.mockImplementation(async (endpoint: string, options: unknown) => {
        if (endpoint === DELETE && deleteFails) {
          throw new Error('Delete failed');
        }
        return respond?.(endpoint, options);
      });
      await save(ready);
      expect(context().supersededDestinationKeys).toEqual([
        { destinationId: 'local-es', apiKeyId: 'key-1' },
      ]);
      actor.send({
        type: 'unit.stage',
        unitDefinition: withUnitSources(context().unit, [
          ...getUnitSources(context().unit),
          { id: 'edit', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
      });
      return {
        setDeleteFails: (fails: boolean) => {
          deleteFails = fails;
        },
      };
    };

    it('deletes a replaced key of a stored destination that a Save could not delete', async () => {
      const { setDeleteFails } = await saveWithFailedKeyDelete();
      setDeleteFails(false);

      await discard();

      expect(deletedKeyIds()).toEqual(['key-1', 'key-1']);
      expect(context().supersededDestinationKeys).toBeUndefined();
    });

    it('keeps a replaced key for the next try when its delete in Discard fails again', async () => {
      await saveWithFailedKeyDelete();
      core.notifications.toasts.addWarning.mockClear();

      await discard();

      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Some API keys may still be active' })
      );
      expect(deletedKeyIds()).toEqual(['key-1', 'key-1']);
      expect(context().supersededDestinationKeys).toEqual([
        { destinationId: 'local-es', apiKeyId: 'key-1' },
      ]);
    });

    it('reloads and keeps the new source when the Discard PUT gets no answer', async () => {
      await createSource();
      persist.mockRejectedValueOnce(lostResponse());
      await discard();

      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(context().newSourceIds).toEqual(['intake']);
      expect(context().discardUnconfirmed).toBe(true);
      expect(sourceIds(context().unit)).toContain('intake');
    });

    it('warns only for the source another client connected when the Discard answer is lost', async () => {
      await createSource();
      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(context().unit, [
          ...getUnitSources(context().unit),
          { id: 'second', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
        sourceIds: ['second'],
        intent: 'create',
      });
      await waitFor(actor, ready);
      stored = {
        ...stored,
        unit: {
          ...stored.unit,
          pipelines: [
            {
              id: 'p-second',
              supported_telemetry: ['logs'],
              config: [{ name: 'sources', value: ['second'] }],
            },
          ],
        },
      };
      persist.mockImplementationOnce(async (unitDefinition: Unit) => {
        putStored(unitDefinition);
        throw lostResponse();
      });
      await discard();

      expect(sourceIds(context().unit)).toEqual(expect.arrayContaining(['second']));
      expect(sourceIds(context().unit)).not.toContain('intake');
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Discard kept a new source',
        text: 'Discard kept second. It did not revoke any API keys for this source.',
      });
      expect(context().newSourceIds).toBeUndefined();
    });

    it('keeps a source another tab put under the id of ours after an unanswered Discard PUT', async () => {
      await createSource();
      persist.mockImplementationOnce(async () => {
        stored = withUnitSources(stored, [
          ...getUnitSources(stored).filter(({ id }) => id !== 'intake'),
          { id: 'intake', type: 'async_bulk', supported_telemetry: ['logs'] },
        ]);
        throw lostResponse();
      });
      await discard();

      expect(context().newSourceIds).toBeUndefined();
      expect(context().discardUnconfirmed).toBeUndefined();
      const persistCalls = persist.mock.calls.length;

      await discard();
      expect(persist).toHaveBeenCalledTimes(persistCalls);
      expect(getUnitSources(stored).find(({ id }) => id === 'intake')?.type).toBe('async_bulk');
    });

    it('keeps an identical source another tab created again after an unanswered Discard PUT', async () => {
      await createSource();
      persist.mockImplementationOnce(async () => {
        stored = withCreationId(stored, 'intake', 'theirs');
        throw lostResponse();
      });
      await discard();

      expect(context().newSourceIds).toBeUndefined();
      const persistCalls = persist.mock.calls.length;
      await discard();
      expect(persist).toHaveBeenCalledTimes(persistCalls);
      expect(sourceIds(stored)).toContain('intake');
    });

    it('refuses Save until a second Discard when the unanswered Discard PUT lands after the reload', async () => {
      await createSource();
      let land = () => {};
      persist.mockImplementationOnce(async (unitDefinition: Unit) => {
        land = () => {
          putStored(unitDefinition);
        };
        throw kibanaError(504);
      });
      await discard();
      land();
      const persistCalls = persist.mock.calls.length;

      actor.send({ type: 'unit.save' });
      expect(actor.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
      expect(persist).toHaveBeenCalledTimes(persistCalls);

      await discard();
      expect(persist).toHaveBeenCalledTimes(persistCalls);
      expect(context().discardUnconfirmed).toBeUndefined();
      expect(context().newSourceIds).toBeUndefined();
      expect(sourceIds(context().unit)).not.toContain('intake');
    });

    it('drops an unconfirmed new source that the reload no longer finds, without a warning', async () => {
      await createSource();
      persist.mockImplementationOnce(async (unitDefinition: Unit) => {
        putStored(unitDefinition);
        throw kibanaError(504);
      });
      await discard();

      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
      expect(context().discardUnconfirmed).toBeUndefined();
      expect(context().newSourceIds).toBeUndefined();
      expect(sourceIds(context().unit)).not.toContain('intake');
    });

    it('ignores an edit made during the reload after an unanswered Discard PUT', async () => {
      await createSource();
      let finishReload = () => {};
      persist.mockRejectedValueOnce(lostResponse());
      load
        .mockImplementationOnce(async () => stored)
        .mockImplementationOnce(
          () =>
            new Promise<Unit>((resolve) => {
              finishReload = () => resolve(stored);
            })
        );
      actor.send({ type: 'unit.discard' });
      await waitFor(actor, (snapshot) => snapshot.matches({ ready: { unit: 'reloading' } }));
      const before = context().nextUnit;

      actor.send({
        type: 'unit.stage',
        unitDefinition: withUnitSources(before, [
          ...getUnitSources(before),
          { id: 'edit', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
      });

      expect(context().nextUnit).toBe(before);
      finishReload();
      await waitFor(actor, ready);
      expect(sourceIds(context().nextUnit)).not.toContain('edit');
    });

    it('keeps the error and loads again when the reload after an unanswered PUT fails', async () => {
      await createSource();
      persist.mockRejectedValueOnce(lostResponse());
      load.mockImplementationOnce(async () => stored).mockRejectedValueOnce(lostResponse());
      await discard();

      expect(context().discardError?.message).toBeDefined();
      expect(context().discardUnconfirmed).toBe(true);
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();

      await discard();
      expect(load).toHaveBeenCalledTimes(4);
      expect(sourceIds(persist.mock.calls.at(-1)[0])).not.toContain('intake');
      expect(context().discardUnconfirmed).toBeUndefined();
      expect(context().discardError).toBeUndefined();
    });

    it('refuses Save and a source create while an unanswered Discard is unconfirmed', async () => {
      await createSource();
      persist.mockRejectedValueOnce(lostResponse());
      load.mockImplementationOnce(async () => stored).mockRejectedValueOnce(lostResponse());
      await discard();
      expect(context().discardUnconfirmed).toBe(true);
      const persistCalls = persist.mock.calls.length;

      actor.send({
        type: 'unit.changed',
        unitDefinition: withUnitSources(context().nextUnit, [
          ...getUnitSources(context().nextUnit),
          { id: 'second', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
        sourceIds: ['second'],
        intent: 'create',
      });
      actor.send({ type: 'unit.save' });

      expect(actor.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
      expect(persist).toHaveBeenCalledTimes(persistCalls);
      expect(sourceIds(context().nextUnit)).not.toContain('second');
    });

    it('discards nothing and keeps the error when Kibana rejects the PUT', async () => {
      await createSource();
      const before = context().nextUnit;
      persist.mockRejectedValueOnce(kibanaError(400));
      await discard();

      expect(context().discardError?.message).toBeDefined();
      expect(context().nextUnit).toBe(before);
      expect(context().newSourceIds).toEqual(['intake']);
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();

      await discard();
      expect(context().discardError).toBeUndefined();
      expect(context().newSourceIds).toBeUndefined();
    });

    it('discards nothing when the stored unit cannot be loaded', async () => {
      await createSource();
      load.mockRejectedValueOnce(lostResponse());
      await discard();

      expect(persist).toHaveBeenCalledTimes(1);
      expect(context().discardError?.message).toBeDefined();
      expect(context().newSourceIds).toEqual(['intake']);
    });
  });
});

describe('canvas save diagnostics', () => {
  const routedUnit = (): Unit => {
    const routed = loadedUnit();
    routed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      {
        name: 'routes',
        value: [{ when: 'attributes["a"] ==', destinations: ['es'] }, { destinations: ['es'] }],
      },
    ];
    return routed;
  };

  const rejected = (diagnostics: object[]) =>
    Object.assign(new Error('Bad Request'), {
      name: 'HttpFetchError',
      request: {},
      body: { statusCode: 400, attributes: { data: { valid: false, diagnostics } } },
    });

  const failSave = async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    persist.mockRejectedValueOnce(
      rejected([
        {
          severity: 'error',
          code: 'E050',
          message: 'unexpected end of condition',
          path: '/pipelines/0/config/1/value/0/when',
        },
      ])
    );
    const { canvas } = startCanvas(persist, routedUnit());
    await waitForUnitReady(canvas);
    const staged = routedUnit();
    staged.unit.pipelines[0].name = 'Routing';
    canvas.send({ type: 'unit.stage', unitDefinition: staged });
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } }));
    return canvas;
  };

  it('traces a rejected save back to the routing rule and hands it to the flyout', async () => {
    const canvas = await failSave();
    expect(canvas.getSnapshot().context.routingDiagnostics).toEqual([
      { code: 'E050', message: 'unexpected end of condition', pipelineId: 'p-src', ruleIndex: 0 },
    ]);

    canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
    const rules = canvas.getSnapshot().context.routingFlyout?.ref?.getSnapshot().context.rules;
    expect(rules?.map(({ diagnostics }) => diagnostics)).toEqual([
      ['unexpected end of condition'],
      undefined,
    ]);
  });

  it('reopens the processor with its diagnostic after Map Save fails', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    persist.mockRejectedValueOnce(
      rejected([
        {
          severity: 'error',
          code: 'E034',
          message: 'invalid fields',
          path: '/processors/0/config/0',
        },
      ])
    );
    const { canvas } = startCanvas(persist);
    await waitForUnitReady(canvas);
    stageProcessorAndSave(canvas);
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'saveFailed' } }));

    canvas.send({ type: 'processing.open', slot: sourceSlot });
    expect(
      canvas.getSnapshot().context.processingFlyout?.ref.getSnapshot().context.diagnostics
    ).toEqual([{ code: 'E034', message: 'invalid fields', processorId: 'add-fields-1' }]);
    canvas.stop();
  });

  it('marks the routing rule and processor from an invalid review check, without failing a save', async () => {
    const { canvas } = startCanvas(async (unit: Unit) => unit, routedUnit());
    await waitForUnitReady(canvas);
    stageProcessorAndSave(canvas);

    canvas.send({
      type: 'unit.check.invalid',
      diagnostics: [
        {
          severity: 'error',
          code: 'E050',
          message: 'unexpected end of condition',
          path: '/pipelines/0/config/2/value/0/when',
        },
        {
          severity: 'error',
          code: 'E034',
          message: 'invalid fields',
          path: '/processors/0/config/0',
        },
      ],
    });

    const snapshot = canvas.getSnapshot();
    expect(snapshot.matches({ ready: { unit: 'ready' } })).toBe(true);
    expect(snapshot.context.error).toBeUndefined();
    expect(snapshot.context.routingDiagnostics).toEqual([
      { code: 'E050', message: 'unexpected end of condition', pipelineId: 'p-src', ruleIndex: 0 },
    ]);
    expect(snapshot.context.processingDiagnostics).toEqual([
      { code: 'E034', message: 'invalid fields', processorId: 'add-fields-1' },
    ]);

    canvas.send({ type: 'unit.discard' });
    expect(canvas.getSnapshot().context.routingDiagnostics).toEqual([]);
    expect(canvas.getSnapshot().context.processingDiagnostics).toEqual([]);
    canvas.stop();
  });

  it('remembers the signal edits applied in the routing flyout until the next save', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const unit = routedUnit();
    unit.unit.sources[0].supported_telemetry = ['logs', 'metrics'];
    unit.unit.destinations[0].supported_telemetry = ['logs', 'metrics'];
    unit.unit.pipelines[0].supported_telemetry = ['logs', 'metrics'];
    const { canvas } = startCanvas(persist, unit);
    await waitForUnitReady(canvas);
    const applyInFlyout = (changes: Record<string, unknown>, keys = ['rule-0']) => {
      canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
      const ref = canvas.getSnapshot().context.routingFlyout?.ref;
      keys.forEach((key) => ref?.send({ type: 'rule.update', key, changes }));
      ref?.send({ type: 'flyout.save' });
    };
    applyInFlyout({ when: 'attributes["a"] == "b"' });
    expect(canvas.getSnapshot().context.routingSignalEdits).toBeUndefined();
    applyInFlyout({ telemetry: ['logs'] }, ['rule-0', 'rule-1']);
    expect(canvas.getSnapshot().context.routingSignalEdits).toEqual({ 'p-src': ['logs'] });

    canvas.send({ type: 'unit.save' });
    await waitFor(
      canvas,
      (snapshot) => persist.mock.calls.length > 0 && snapshot.matches({ ready: { unit: 'ready' } })
    );
    expect(canvas.getSnapshot().context.routingSignalEdits).toBeUndefined();
  });

  it('puts the routing signal edits back with the unit on Undo and Redo', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const unit = routedUnit();
    unit.unit.sources[0].supported_telemetry = ['logs', 'metrics'];
    unit.unit.sources.push({ id: 'src2', type: 'otlp', supported_telemetry: ['logs', 'metrics'] });
    unit.unit.destinations[0].supported_telemetry = ['logs', 'metrics'];
    unit.unit.pipelines[0].supported_telemetry = ['logs', 'metrics'];
    const { canvas } = startCanvas(persist, unit);
    await waitForUnitReady(canvas);
    const context = () => canvas.getSnapshot().context;
    const count = () =>
      diffUnits(context().unit, context().nextUnit, {
        newSourceIds: [],
        routingSignalEdits: context().routingSignalEdits,
      }).length;
    // Stands in for the canvas history, which records a step before each edit and the flyout Apply.
    const past: CanvasEditSnapshot[] = [];
    const future: CanvasEditSnapshot[] = [];
    const current = (): CanvasEditSnapshot => ({
      unit: context().nextUnit,
      nodePositions: {},
      routingSignalEdits: context().routingSignalEdits,
    });
    const restore = (from: CanvasEditSnapshot[], to: CanvasEditSnapshot[]) => {
      const step = from.pop();
      if (step) {
        to.push(current());
        canvas.send({
          type: 'unit.restore',
          unitDefinition: step.unit,
          routingSignalEdits: step.routingSignalEdits,
        });
      }
    };
    const applyTelemetry = (telemetry: UnitSignal[]) => {
      past.push(current());
      canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
      const ref = context().routingFlyout?.ref;
      ['rule-0', 'rule-1'].forEach((key) =>
        ref?.send({ type: 'rule.update', key, changes: { telemetry } })
      );
      ref?.send({ type: 'flyout.save' });
    };

    past.push(current());
    canvas.send({
      type: 'unit.stage',
      unitDefinition: connectLine(
        context().nextUnit,
        { kind: 'source', id: 'src2' },
        { kind: 'pipeline', id: 'p-src' }
      ),
    });
    expect(count()).toBe(1);
    applyTelemetry(['logs']);
    expect(count()).toBe(2);
    applyTelemetry(['logs', 'metrics']);
    expect(count()).toBe(1);

    restore(past, future);
    expect(context().routingSignalEdits).toEqual({ 'p-src': ['logs'] });
    expect(count()).toBe(2);
    restore(future, past);
    expect(count()).toBe(1);
    restore(past, future);
    expect(count()).toBe(2);
  });

  it('drops the routing node diagnostics once its rules are staged again', async () => {
    const canvas = await failSave();
    canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
    const ref = canvas.getSnapshot().context.routingFlyout?.ref;
    ref?.send({
      type: 'rule.update',
      key: 'rule-0',
      changes: { when: 'attributes["a"] == "b"' },
    });
    ref?.send({ type: 'flyout.save' });
    expect(canvas.getSnapshot().context.routingDiagnostics).toEqual([]);
  });
});
