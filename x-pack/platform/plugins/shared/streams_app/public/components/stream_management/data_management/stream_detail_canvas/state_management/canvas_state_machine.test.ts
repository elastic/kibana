/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMemoryHistory } from 'history';
import type { TimeState } from '@kbn/es-query';
import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { EMPTY } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { createKbnUrlStateStorage, type IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import {
  STREAMS_DEFAULT_UNIT_ID,
  UNIT_REJECTED_BEFORE_WRITE_CODE,
} from '@kbn/streams-plugin/common';
import { createActor, createMachine, waitFor, type Actor, type SnapshotFrom } from 'xstate';
import {
  canConnectLine,
  connectLine,
  disconnectLine,
} from '../../../../../services/unit_connections';
import type { ProcessingNodeRef } from '../../../../../services/unit_graph';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import type { UnitDestination } from '@kbn/streams-schema';
import { diffUnits } from '../../../../../services/unit_changes';
import {
  getUnitDestinations,
  withUnitDestinations,
} from '../../../../streams_layout/destinations/destination_models';
import { EMPTY_DESTINATION_CREATION_FORM } from '../../../../streams_layout/destinations/types';
import { s3CredentialNames } from '../../../../streams_layout/destinations/s3_destination_models';
import {
  canvasStateMachine,
  createCanvasMachineImplementations,
  hasUnitChanges,
} from './canvas_state_machine';
import type { destinationsStateMachine } from '../../../../streams_layout/destinations/state_machines/destinations_state_machine';
import type { DestinationApiKeyGenerationDeps } from '../../../../streams_layout/destinations/destination_api_keys';
import type { sourcesStateMachine } from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import { getUnitSources, withUnitSources } from '../../../../streams_layout/sources/source_models';
import { defaultCanvasUrlState } from './types';
import { StreamsTelemetryClient } from '../../../../../telemetry/client';
import * as unitValueSets from '../../../../../telemetry/unit_value_sets';
import { waitForUnitSettled } from './wait_for_unit_settled';
import { selectIsDiscardRunning } from './use_canvas_state';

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

const reportEvent = jest.fn();
const telemetryClient = new StreamsTelemetryClient({
  reportEvent,
} as unknown as AnalyticsServiceSetup);

const startCanvas = (
  persistUnitDefinition: (unit: Unit) => Promise<Unit>,
  unit: Unit = loadedUnit(),
  history = { record: jest.fn(), reset: jest.fn() }
) => {
  const core = coreMock.createStart();
  // The destinations machine resolves each destination's indices when it loads.
  core.http.fetch.mockResolvedValue({ destinations: {} });
  const load = jest.fn(async () => unit);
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
      loadUnitDefinition: load,
      persistUnitDefinition,
      telemetryClient,
      createHistoryRef: { current: history },
    })
  );
  const canvas = createActor(machine, { input: defaultCanvasUrlState }).start();
  return { canvas, load, http: core.http, toasts: core.notifications.toasts };
};

type Canvas = ReturnType<typeof startCanvas>['canvas'];

const waitForUnitReady = (canvas: Canvas) =>
  waitFor(canvas, (snapshot) => snapshot.matches({ ready: { unit: 'ready' } }));

const openSourceCreation = async ({
  saved = loadedUnit(),
  staged,
  persist = jest.fn(async (unit: Unit) => unit),
  history,
}: {
  saved?: Unit;
  staged?: Unit;
  persist?: jest.Mock<Promise<Unit>, [Unit]>;
  history?: Parameters<typeof startCanvas>[2];
} = {}) => {
  const { canvas, load, http, toasts } = startCanvas(persist, saved, history);
  await waitForUnitReady(canvas);
  const { sourcesRef } = canvas.getSnapshot().context;
  await waitFor(sourcesRef, (snapshot) => snapshot.matches({ environment: 'ready' }));
  if (staged) {
    canvas.send({ type: 'unit.stage', unitDefinition: staged });
  }
  sourcesRef.send({ type: 'modal.openCreate' });
  return { canvas, load, http, persist, sourcesRef, toasts };
};

const createSourceInModal = async (
  sourcesRef: Awaited<ReturnType<typeof openSourceCreation>>['sourcesRef'],
  sourceName: string
) => {
  sourcesRef.send({
    type: 'source.create',
    formData: { sourceType: 'otlp', sourceName, signals: ['logs'] },
  });
  await waitFor(sourcesRef, (snapshot) => snapshot.matches({ configuring: 'idle' }));
};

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
    const history = { record: jest.fn(), reset: jest.fn() };
    const { canvas } = startCanvas(async (unit) => unit, loadedUnit(), history);
    await waitForUnitReady(canvas);
    openFlyout(canvas);

    canvas.send({ type: 'processing.save', slot: sourceSlot, processors: [] });

    expect(history.record).not.toHaveBeenCalled();
    expect(canvas.getSnapshot().context.processingFlyout).toBeUndefined();
    canvas.stop();
  });

  it('reloads the saved unit when Apply removes the processor after a Save with no answer', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, load, toasts } = startCanvas(persist);
    await waitForUnitReady(canvas);
    expect(canvas.getSnapshot().context.unit.unit).not.toHaveProperty('processors');
    stageProcessorAndSave(canvas);
    const landed = canvas.getSnapshot().context.nextUnit;
    persist.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, failed);
    expect(canvas.getSnapshot().context.saveOutcomeUnknown).toBe(true);
    load.mockResolvedValueOnce(landed);

    openFlyout(canvas);
    canvas.send({ type: 'processing.save', slot: sourceSlot, processors: [] });
    expect(canvas.getSnapshot().matches({ ready: { unit: 'resyncing' } })).toBe(true);
    await waitForUnitReady(canvas);

    expect(load).toHaveBeenCalledTimes(2);
    expect(canvas.getSnapshot().context.unit).toBe(landed);
    expect(canvas.getSnapshot().context.nextUnit).toBe(landed);
    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The saved Map has changed' })
    );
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

  it('reloads the saved unit when Apply restores a rule after a Save with no answer', async () => {
    const routed = loadedUnit();
    routed.unit.pipelines[0].config = [
      { name: 'sources', value: ['src'] },
      { name: 'routes', value: [{ when: 'body == "x"', destinations: ['es'] }] },
    ];
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, load, toasts } = startCanvas(persist, routed);
    await waitForUnitReady(canvas);
    const applyRule = (when: string) => {
      canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
      const ref = canvas.getSnapshot().context.routingFlyout?.ref;
      ref?.send({ type: 'rule.update', key: 'rule-0', changes: { when } });
      ref?.send({ type: 'flyout.save' });
    };
    applyRule('body == "y"');
    const landed = canvas.getSnapshot().context.nextUnit;
    expect(landed).not.toBe(routed);
    persist.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    canvas.send({ type: 'unit.save' });
    await waitFor(canvas, failed);
    expect(canvas.getSnapshot().context.saveOutcomeUnknown).toBe(true);
    load.mockResolvedValueOnce(landed);

    applyRule('body == "x"');
    expect(canvas.getSnapshot().matches({ ready: { unit: 'resyncing' } })).toBe(true);
    await waitForUnitReady(canvas);

    expect(load).toHaveBeenCalledTimes(2);
    expect(canvas.getSnapshot().context.unit).toBe(landed);
    expect(canvas.getSnapshot().context.nextUnit).toBe(landed);
    expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    expect(toasts.addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The saved Map has changed' })
    );
    canvas.stop();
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

  it('gives a new source an id the saved unit does not use', async () => {
    const { canvas, sourcesRef } = await openSourceCreation({ saved, staged });

    await createSourceInModal(sourcesRef, 'US Store');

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
    await createSourceInModal(sourcesRef, 'Archive');

    expect(getUnitSources(canvas.getSnapshot().context.nextUnit).map(({ id }) => id)).toContain(
      'archive-2'
    );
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
    await createSourceInModal(sourcesRef, 'Add fields 1');

    const created = getUnitSources(canvas.getSnapshot().context.nextUnit).find(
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

  it('checks a remote destination before staging, holds Save meanwhile and stages nothing it rejects', async () => {
    const persist = jest.fn(async (unit: Unit) => unit);
    const { canvas, http } = startCanvas(persist);
    await waitForUnitReady(canvas);
    canvas.send({
      type: 'unit.changed',
      unitDefinition: withArchive(loadedUnit()),
      destinationIds: ['archive'],
      intent: 'create',
    });
    await waitForUnitReady(canvas);
    const { destinationsRef, nextUnit } = canvas.getSnapshot().context;
    let rejectCheck: (error: Error) => void = () => undefined;
    http.fetch.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectCheck = reject;
        })
    );

    destinationsRef.send({ type: 'modal.openCreate' });
    destinationsRef.send({
      type: 'destination.create',
      formData: {
        ...EMPTY_DESTINATION_CREATION_FORM,
        storageKind: 'remote_elasticsearch',
        destinationName: 'Central',
        remoteElasticsearch: {
          ...EMPTY_DESTINATION_CREATION_FORM.remoteElasticsearch,
          endpoint: 'https://es.example.com:443',
          apiKey: 'wrong-key',
        },
      },
    });
    canvas.send({ type: 'unit.save' });
    expect(canvas.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);

    rejectCheck(
      Object.assign(new Error('Bad Request'), {
        name: 'HttpFetchError',
        request: {},
        body: { statusCode: 400, message: 'The remote cluster rejected the API key.' },
      })
    );
    await waitFor(destinationsRef, (snapshot) => Boolean(snapshot.context.remoteDestinationError));

    expect(http.fetch).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/_validate$/),
      expect.objectContaining({ method: 'POST' })
    );
    expect(canvas.getSnapshot().context.nextUnit).toBe(nextUnit);
    const { unit, nextUnit: after } = canvas.getSnapshot().context;
    expect(diffUnits(unit, after)).toHaveLength(1);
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
    const history = { record: jest.fn(), reset: jest.fn() };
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
      telemetryClient,
      createHistoryRef: {
        current: { record: jest.fn(), reset: jest.fn() },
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
    expect(core.notifications.toasts.addError).toHaveBeenCalledTimes(1);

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

describe('canvas saves and discards with local destinations and new sources', () => {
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
  const kibanaError = (statusCode: number) =>
    Object.assign(new Error('Rejected'), {
      name: 'HttpFetchError',
      request: {},
      body: { statusCode, error: 'Error', message: 'Rejected' },
    });
  const lostResponse = () => new TypeError('Failed to fetch');

  let persist: jest.Mock;
  let load: jest.Mock;
  let core: ReturnType<typeof coreMock.createStart>;
  let actor: CanvasActor;
  let historyMock: { record: jest.Mock; reset: jest.Mock };

  beforeEach(async () => {
    persist = jest.fn(async (unitDefinition: Unit) => unitDefinition);
    load = jest.fn(async () => unit);
    core = coreMock.createStart();
    historyMock = { record: jest.fn(), reset: jest.fn() };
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
      telemetryClient,
      createHistoryRef: { current: historyMock },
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
    });
  };
  const save = async (outcome: (snapshot: CanvasSnapshot) => boolean) => {
    actor.send({ type: 'unit.save' });
    await waitFor(actor, outcome);
  };
  const context = () => actor.getSnapshot().context;

  it('saves a new local destination with no secrets, so the server mints its key', async () => {
    stageLocal(unitWithLocal, 'local-es');

    await save(ready);

    expect(persist).toHaveBeenLastCalledWith(unitWithLocal, undefined);
    expect(context().unit).toBe(unitWithLocal);
  });

  it('keeps the unsaved edits and shows the error when Kibana rejects it', async () => {
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(kibanaError(400));

    await save(failed);

    expect(context().nextUnit).toBe(unitWithLocal);
    expect(context().unit).toBe(unit);
    expect(context().error).toBeDefined();
    expect(core.notifications.toasts.addError).toHaveBeenCalledTimes(1);
    expect(context().saveOutcomeUnknown).toBe(false);
  });

  it('knows nothing was stored when Kibana refuses the Save before any write', async () => {
    const unavailable = (data?: object) =>
      Object.assign(kibanaError(503), {
        body: {
          statusCode: 503,
          error: 'Service Unavailable',
          message: 'Rejected',
          attributes: { data },
        },
      });
    stageLocal(unitWithLocal, 'local-es');
    persist.mockRejectedValueOnce(unavailable({ code: UNIT_REJECTED_BEFORE_WRITE_CODE }));

    await save(failed);
    expect(context().saveOutcomeUnknown).toBe(false);

    persist.mockRejectedValueOnce(unavailable());
    await save(failed);
    expect(context().saveOutcomeUnknown).toBe(true);
  });

  describe('an edit back to the saved unit after a Save with no answer', () => {
    const loseSave = async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(lostResponse());
      await save(failed);
      expect(context().saveOutcomeUnknown).toBe(true);
    };
    const undoToSaved = () => actor.send({ type: 'unit.restore', unitDefinition: unit });
    const resyncing = (snapshot: CanvasSnapshot) =>
      snapshot.matches({ ready: { unit: 'resyncing' } });

    it('reloads the saved unit once and warns when the Save landed', async () => {
      await loseSave();
      load.mockResolvedValueOnce(unitWithLocal);
      historyMock.reset.mockClear();

      undoToSaved();
      expect(resyncing(actor.getSnapshot())).toBe(true);
      expect(selectIsDiscardRunning(actor.getSnapshot())).toBe(false);
      actor.send({ type: 'unit.stage', unitDefinition: withLocal(unit, 'other-es') });
      await waitFor(actor, ready);

      expect(load).toHaveBeenCalledTimes(2);
      expect(context().unit).toBe(unitWithLocal);
      expect(context().nextUnit).toBe(unitWithLocal);
      expect(context().saveOutcomeUnknown).toBeUndefined();
      expect(historyMock.reset).toHaveBeenCalled();
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'The saved Map has changed' })
      );
    });

    it('reloads without a warning when the saved unit did not change', async () => {
      await loseSave();

      undoToSaved();
      await waitFor(actor, ready);

      expect(load).toHaveBeenCalledTimes(2);
      expect(context().saveOutcomeUnknown).toBeUndefined();
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('stays silent and keeps the outcome unknown when the reload fails', async () => {
      await loseSave();
      const errorToasts = core.notifications.toasts.addError.mock.calls.length;
      load.mockRejectedValueOnce(new Error('unavailable'));

      undoToSaved();
      await waitFor(actor, ready);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(load).toHaveBeenCalledTimes(2);
      expect(context().saveOutcomeUnknown).toBe(true);
      expect(context().discardError).toBeUndefined();
      expect(actor.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true);
      expect(core.notifications.toasts.addError).toHaveBeenCalledTimes(errorToasts);
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('does not reload after a Save that Kibana rejected', async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(kibanaError(400));
      await save(failed);

      undoToSaved();

      expect(resyncing(actor.getSnapshot())).toBe(false);
      expect(load).toHaveBeenCalledTimes(1);
    });

    it('does not reload while the Map still has changes', async () => {
      await loseSave();

      actor.send({ type: 'unit.stage', unitDefinition: withLocal(unit, 'other-es') });

      expect(resyncing(actor.getSnapshot())).toBe(false);
      expect(load).toHaveBeenCalledTimes(1);
      expect(context().saveOutcomeUnknown).toBe(true);
    });
  });

  describe('new sources', () => {
    const sourceId = 'new-intake';
    const ids = (unitDefinition: Unit) => getUnitSources(unitDefinition).map(({ id }) => id);
    const addSource = async (options?: Parameters<typeof openSourceCreation>[0]) => {
      const opened = await openSourceCreation(options);
      await createSourceInModal(opened.sourcesRef, 'New intake');
      return opened;
    };
    const sourceKeyRequests = (http: ReturnType<typeof startCanvas>['http']) =>
      http.fetch.mock.calls.filter(([path]) =>
        (typeof path === 'string' ? path : path.path).startsWith(
          '/internal/streams/sources/api_key'
        )
      );

    it('adds a source as a local edit with no request', async () => {
      const { canvas, http, persist: persistUnit } = await addSource();

      expect(persistUnit).not.toHaveBeenCalled();
      expect(sourceKeyRequests(http)).toEqual([]);
      const { context: canvasContext } = canvas.getSnapshot();
      expect(ids(canvasContext.nextUnit)).toContain(sourceId);
      expect(ids(canvasContext.unit)).not.toContain(sourceId);
      expect(hasUnitChanges(canvasContext)).toBe(true);
      canvas.stop();
    });

    it('records one Undo step for a source create', async () => {
      const history = { record: jest.fn(), reset: jest.fn() };
      const { canvas } = await addSource({ history });

      expect(history.record).toHaveBeenCalledTimes(1);
      canvas.stop();
    });

    it('has no changes after a new source is deleted again', async () => {
      const { canvas } = await addSource();
      const { nextUnit } = canvas.getSnapshot().context;

      canvas.send({
        type: 'unit.stage',
        unitDefinition: withUnitSources(
          nextUnit,
          getUnitSources(nextUnit).filter(({ id }) => id !== sourceId)
        ),
      });

      expect(hasUnitChanges(canvas.getSnapshot().context)).toBe(false);
      canvas.stop();
    });

    it('keeps a new source on the Map when the Save is rejected', async () => {
      const { canvas } = await addSource({
        persist: jest
          .fn(async (unitDefinition: Unit) => unitDefinition)
          .mockRejectedValueOnce(kibanaError(400)),
      });

      canvas.send({ type: 'unit.save' });
      await waitFor(canvas, failed);

      expect(ids(canvas.getSnapshot().context.nextUnit)).toContain(sourceId);
      expect(ids(canvas.getSnapshot().context.unit)).not.toContain(sourceId);
      canvas.stop();
    });

    it('opens the flyout of an unsaved source without loading keys or privileges', async () => {
      const { canvas, http, sourcesRef } = await addSource();

      sourcesRef.send({ type: 'source.view', sourceId });
      expect(sourcesRef.getSnapshot().matches({ flyout: 'unsaved' })).toBe(true);
      sourcesRef.send({ type: 'apiKey.generate', sourceId });

      expect(sourcesRef.getSnapshot().matches({ flyout: 'unsaved' })).toBe(true);
      expect(sourceKeyRequests(http)).toEqual([]);
      canvas.stop();
    });

    it('loads the keys of a viewed source once the Save stores it', async () => {
      const { canvas, http, sourcesRef } = await addSource();
      sourcesRef.send({ type: 'source.view', sourceId });

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      await waitFor(sourcesRef, (snapshot) => snapshot.matches({ flyout: 'ready' }));
      expect(sourceKeyRequests(http)).not.toEqual([]);
      canvas.stop();
    });
  });

  describe('telemetry for a Discard that reloads the saved unit', () => {
    const loseSave = async () => {
      stageLocal(unitWithLocal, 'local-es');
      persist.mockRejectedValueOnce(lostResponse());
      await save(failed);
      reportEvent.mockClear();
    };
    const discarded = () =>
      reportEvent.mock.calls.filter(([type]) => type === 'streams-config-discarded');

    beforeEach(() => {
      reportEvent.mockReset();
    });

    it('reports config-discarded once, when the reload succeeds', async () => {
      await loseSave();
      const { unit: saved, nextUnit, routingSignalEdits } = context();
      const changedNodeTypes = unitValueSets.toChangedNodeTypes(
        diffUnits(saved, nextUnit, { routingSignalEdits })
      );

      actor.send({ type: 'unit.discard' });
      expect(actor.getSnapshot().matches({ ready: { unit: 'discarding' } })).toBe(true);
      expect(discarded()).toEqual([]);
      await waitFor(actor, ready);

      expect(changedNodeTypes).not.toEqual([]);
      expect(discarded()).toEqual([
        ['streams-config-discarded', { surface: 'canvas', changed_node_types: changedNodeTypes }],
      ]);
    });

    it('reports nothing when the reload fails, and once when the retry succeeds', async () => {
      await loseSave();
      load.mockRejectedValueOnce(new Error('unavailable'));

      actor.send({ type: 'unit.discard' });
      await waitFor(actor, ready);
      expect(discarded()).toEqual([]);

      actor.send({ type: 'unit.discard' });
      await waitFor(actor, ready);
      expect(discarded()).toHaveLength(1);
    });

    it('reports nothing for a resync after an edit back to the saved unit', async () => {
      await loseSave();

      actor.send({ type: 'unit.restore', unitDefinition: unit });
      await waitFor(actor, ready);

      expect(load).toHaveBeenCalledTimes(2);
      expect(discarded()).toEqual([]);
    });
  });

  describe('discard', () => {
    const addSourceAndLine = async (
      persistUnit: jest.Mock<Promise<Unit>, [Unit]> = jest.fn(
        async (unitDefinition: Unit) => unitDefinition
      )
    ) => {
      const opened = await openSourceCreation({ persist: persistUnit });
      await createSourceInModal(opened.sourcesRef, 'New intake');
      const { nextUnit } = opened.canvas.getSnapshot().context;
      opened.canvas.send({
        type: 'unit.stage',
        unitDefinition: connectLine(
          nextUnit,
          { kind: 'source', id: 'new-intake' },
          { kind: 'destination', id: 'es' }
        ),
      });
      return opened;
    };

    it('drops the credentials of a local destination', async () => {
      stageLocal(unitWithLocal, 'local-es');
      actor.send({ type: 'unit.discard' });
      await waitFor(actor, ready);

      expect(context().nextUnit).toBe(context().unit);
      expect(context().draftDestinations).toEqual({});
    });

    it('discards locally and sends no request', async () => {
      const { canvas, load: loadUnit, persist: persistUnit } = await addSourceAndLine();
      expect(hasUnitChanges(canvas.getSnapshot().context)).toBe(true);

      canvas.send({ type: 'unit.discard' });
      await waitForUnitReady(canvas);

      expect(loadUnit).toHaveBeenCalledTimes(1);
      expect(persistUnit).not.toHaveBeenCalled();
      const { unit: savedUnit, nextUnit } = canvas.getSnapshot().context;
      expect(nextUnit).toBe(savedUnit);
      canvas.stop();
    });

    it('reloads the stored unit when a Discard follows a Save with no answer', async () => {
      const {
        canvas,
        load: loadUnit,
        persist: persistUnit,
        toasts,
      } = await addSourceAndLine(
        jest
          .fn(async (unitDefinition: Unit) => unitDefinition)
          .mockRejectedValueOnce(lostResponse())
      );
      canvas.send({ type: 'unit.save' });
      await waitFor(canvas, failed);

      canvas.send({ type: 'unit.discard' });
      expect(canvas.getSnapshot().matches({ ready: { unit: 'discarding' } })).toBe(true);
      await waitForUnitReady(canvas);

      expect(loadUnit).toHaveBeenCalledTimes(2);
      expect(persistUnit).toHaveBeenCalledTimes(1);
      expect(hasUnitChanges(canvas.getSnapshot().context)).toBe(false);
      expect(canvas.getSnapshot().context.savedUnitChangedOnDiscard).toBeUndefined();
      expect(toasts.addWarning).not.toHaveBeenCalled();
      await expect(waitForUnitSettled(canvas)).resolves.toBe('discarded');
      canvas.stop();
    });

    it('warns when the reload after a Save with no answer brings another unit', async () => {
      const {
        canvas,
        load: loadUnit,
        toasts,
      } = await addSourceAndLine(
        jest
          .fn(async (unitDefinition: Unit) => unitDefinition)
          .mockRejectedValueOnce(lostResponse())
      );
      canvas.send({ type: 'unit.save' });
      await waitFor(canvas, failed);
      const landed = canvas.getSnapshot().context.nextUnit;
      loadUnit.mockResolvedValueOnce(landed);

      canvas.send({ type: 'unit.discard' });
      await waitForUnitReady(canvas);

      const { context: discarded } = canvas.getSnapshot();
      expect(discarded.unit).toBe(landed);
      expect(hasUnitChanges(discarded)).toBe(false);
      expect(discarded.savedUnitChangedOnDiscard).toBe(true);
      expect(toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(toasts.addWarning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'The saved Map has changed' })
      );
      await expect(waitForUnitSettled(canvas)).resolves.toBe('changed');

      canvas.send({
        type: 'unit.stage',
        unitDefinition: disconnectLine(
          landed,
          { kind: 'source', id: 'new-intake' },
          { kind: 'destination', id: 'es' }
        ),
      });
      expect(canvas.getSnapshot().context.savedUnitChangedOnDiscard).toBeUndefined();
      canvas.stop();
    });
  });

  it('does not warn when the first load or a reload brings another unit', async () => {
    const reloaded = connectLine(
      withUnitSources(loadedUnit(), [
        ...getUnitSources(loadedUnit()),
        { id: 'other', type: 'otlp', supported_telemetry: ['logs'] },
      ]),
      { kind: 'source', id: 'other' },
      { kind: 'destination', id: 'es' }
    );
    const {
      canvas,
      load: loadUnit,
      toasts,
    } = startCanvas(async (unitDefinition: Unit) => unitDefinition);
    await waitForUnitReady(canvas);
    loadUnit.mockResolvedValueOnce(reloaded);

    canvas.send({ type: 'unit.reload' });
    await waitForUnitReady(canvas);

    expect(canvas.getSnapshot().context.unit).toBe(reloaded);
    expect(canvas.getSnapshot().context.savedUnitChangedOnDiscard).toBeUndefined();
    expect(toasts.addWarning).not.toHaveBeenCalled();
    canvas.stop();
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

  it('remembers the signal edits applied in the routing flyout until a load, Discard or save', async () => {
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
    const dropMetrics = () => applyInFlyout({ telemetry: ['logs'] }, ['rule-0', 'rule-1']);
    const edits = () => canvas.getSnapshot().context.routingSignalEdits;
    applyInFlyout({ when: 'attributes["a"] == "b"' });
    expect(edits()).toBeUndefined();
    dropMetrics();
    expect(edits()).toEqual({ 'p-src': { removed: ['metrics'], added: [] } });
    const dropped = { unitDefinition: canvas.getSnapshot().context.nextUnit, edits: edits() };

    canvas.send({ type: 'unit.reload' });
    await waitForUnitReady(canvas);
    expect(edits()).toBeUndefined();
    canvas.send({
      type: 'unit.restore',
      unitDefinition: dropped.unitDefinition,
      routingSignalEdits: dropped.edits,
    });
    expect(edits()).toEqual({ 'p-src': { removed: ['metrics'], added: [] } });

    dropMetrics();
    canvas.send({ type: 'unit.discard' });
    await waitForUnitReady(canvas);
    expect(edits()).toBeUndefined();

    dropMetrics();
    expect(edits()).toBeDefined();
    canvas.send({ type: 'unit.save' });
    await waitFor(
      canvas,
      (snapshot) => persist.mock.calls.length > 0 && snapshot.matches({ ready: { unit: 'ready' } })
    );
    expect(canvas.getSnapshot().context.routingSignalEdits).toBeUndefined();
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

describe('canvas telemetry', () => {
  const kibanaRejection = (statusCode: number) =>
    Object.assign(new Error('Rejected'), {
      name: 'HttpFetchError',
      request: {},
      body: { statusCode, error: 'Error', message: 'Rejected' },
    });
  const rejectedWith = (diagnostics: object[]) =>
    Object.assign(new Error('Bad Request'), {
      name: 'HttpFetchError',
      request: {},
      body: { statusCode: 400, attributes: { data: { valid: false, diagnostics } } },
    });
  const reported = (eventType: string) =>
    reportEvent.mock.calls.filter(([type]) => type === eventType).map(([, props]) => props);

  beforeEach(() => {
    reportEvent.mockReset();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const line = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };
  const addRoutingNode = (canvas: Canvas) => {
    canvas.send({ type: 'routing.open', target: { kind: 'line', line } });
    const ref = canvas.getSnapshot().context.routingFlyout?.ref;
    if (!ref) {
      throw new Error('Expected the routing flyout to open');
    }
    ref.send({ type: 'rule.add' });
    ref.send({
      type: 'rule.update',
      key: 'rule-1',
      changes: { when: 'resource.attributes["service.name"] == "x"', action: 'copy' },
    });
    ref.send({ type: 'flyout.save' });
  };

  describe('routing and processing edits', () => {
    it('reports routing-node-added when a draft for a new routing node is applied', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);

      addRoutingNode(canvas);

      expect(reported('streams-routing-node-added')).toEqual([
        { condition_count: 1, destination_count: 1 },
      ]);
      canvas.stop();
    });

    it('reports nothing when a draft for an existing routing node is applied', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);
      addRoutingNode(canvas);
      reportEvent.mockClear();

      canvas.send({ type: 'routing.open', target: { kind: 'pipeline', pipelineId: 'p-src' } });
      const ref = canvas.getSnapshot().context.routingFlyout?.ref;
      ref?.send({ type: 'rule.update', key: 'rule-0', changes: { action: 'copy' } });
      ref?.send({ type: 'flyout.save' });

      expect(canvas.getSnapshot().context.routingFlyout).toBeUndefined();
      expect(reported('streams-routing-node-added')).toEqual([]);
      canvas.stop();
    });

    it('reports processing-step-added with the added processor types when a draft adds a processor', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);

      stageProcessorAndSave(canvas);

      expect(reported('streams-processing-step-added')).toEqual([
        { processor_types: ['add_fields'], processor_count: 1 },
      ]);
      canvas.stop();
    });

    it('reports nothing when a processing draft only edits an existing processor', async () => {
      const saved = loadedUnit();
      saved.unit.processors = [{ id: 'tag', ...processor }];
      saved.unit.pipelines[0].config = [
        { name: 'sources', value: ['src'] },
        { name: 'processors', value: ['tag'] },
        { name: 'destinations', value: ['es'] },
      ];
      const { canvas } = startCanvas(async (unit) => unit, saved);
      await waitForUnitReady(canvas);
      openFlyout(canvas);

      canvas.send({
        type: 'processing.save',
        slot: sourceSlot,
        processors: [{ id: 'tag', ...processor, name: 'Tag' }],
      });

      expect(canvas.getSnapshot().context.processingFlyout).toBeUndefined();
      expect(reported('streams-processing-step-added')).toEqual([]);
      canvas.stop();
    });
  });

  describe('save', () => {
    it('leaves save-attempted to the review: an accepted unit.save reports none', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);
      stageProcessorAndSave(canvas);

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      expect(reported('streams-config-saved')).toHaveLength(1);
      expect(reported('streams-config-save-attempted')).toEqual([]);
      canvas.stop();
    });

    it('reports nothing for unit.save when there are no changes', async () => {
      const persist = jest.fn(async (unit: Unit) => unit);
      const { canvas } = startCanvas(persist);
      await waitForUnitReady(canvas);

      canvas.send({ type: 'unit.save' });

      expect(persist).not.toHaveBeenCalled();
      expect(reported('streams-config-save-attempted')).toEqual([]);
      canvas.stop();
    });

    it('reports config-saved with the changed node types of the save, not an empty list', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);
      stageProcessorAndSave(canvas);
      const { unit, nextUnit } = canvas.getSnapshot().context;
      const changedNodeTypes = unitValueSets.toChangedNodeTypes(diffUnits(unit, nextUnit));

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      expect(changedNodeTypes).not.toEqual([]);
      expect(reported('streams-config-saved')).toEqual([
        { surface: 'canvas', changed_node_types: changedNodeTypes },
      ]);
      canvas.stop();
    });

    it('reports source-created for a component that is new in a Map save', async () => {
      const saved = loadedUnit();
      const { canvas } = startCanvas(async (unit) => unit, saved);
      await waitForUnitReady(canvas);
      canvas.send({
        type: 'unit.stage',
        unitDefinition: withUnitSources(saved, [
          ...getUnitSources(saved),
          { id: 'extra', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
      });

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      expect(reported('streams-source-created')).toEqual([
        expect.objectContaining({ source_type: 'otlp' }),
      ]);
      expect(reported('streams-destination-created')).toEqual([]);
      canvas.stop();
    });
  });

  describe('save failures', () => {
    const failWith = async (error: unknown, configure?: (canvas: Canvas) => void) => {
      const persist = jest.fn(async (unit: Unit) => unit).mockRejectedValueOnce(error);
      const { canvas } = startCanvas(persist);
      await waitForUnitReady(canvas);
      stageProcessorAndSave(canvas);
      configure?.(canvas);
      canvas.send({ type: 'unit.save' });
      await waitFor(canvas, failed);
      return canvas;
    };

    it('reports save-failed with stage persist and request_failed for a Kibana error without diagnostics', async () => {
      const canvas = await failWith(kibanaRejection(400));

      expect(reported('streams-config-save-failed')).toEqual([
        { stage: 'persist', error_codes: ['request_failed'], error_count: 1, surface: 'canvas' },
      ]);
      expect(reported('streams-config-saved')).toEqual([]);
      canvas.stop();
    });

    it('reports save-failed with stage persist and no_response for a network error', async () => {
      const canvas = await failWith(new TypeError('Failed to fetch'));

      expect(reported('streams-config-save-failed')).toEqual([
        { stage: 'persist', error_codes: ['no_response'], error_count: 1, surface: 'canvas' },
      ]);
      canvas.stop();
    });

    it('reports save-failed with stage persist and the allowlisted diagnostic codes', async () => {
      const canvas = await failWith(
        rejectedWith([
          { severity: 'error', code: 'E034_SCHEMA_VIOLATION', message: 'private text one' },
          { severity: 'error', code: 'E012_TELEMETRY_SCOPE_MISMATCH', message: 'private text two' },
          { severity: 'error', code: 'my own code', message: 'private text three' },
          { severity: 'warning', code: 'E101_OTTL_PARSE', message: 'private text four' },
        ])
      );

      expect(reported('streams-config-save-failed')).toEqual([
        {
          stage: 'persist',
          error_codes: ['E012_TELEMETRY_SCOPE_MISMATCH', 'E034_SCHEMA_VIOLATION', 'other'],
          error_count: 3,
          surface: 'canvas',
        },
      ]);
      canvas.stop();
    });

    it('reports save-failed with stage validate when the client validation rejects', async () => {
      const processed = loadedUnit();
      processed.unit.processors = [{ id: 'tag', ...processor }];
      processed.unit.pipelines[0].config = [
        { name: 'sources', value: ['src'] },
        { name: 'processors', value: ['tag'] },
        { name: 'destinations', value: ['es'] },
      ];
      const persist = jest.fn(async (unit: Unit) => unit);
      const { canvas } = startCanvas(persist, processed);
      await waitForUnitReady(canvas);
      canvas.send({
        type: 'unit.stage',
        unitDefinition: disconnectLine(
          processed,
          { kind: 'processing', ref: sourceSlot },
          { kind: 'destination', id: 'es' }
        ),
      });

      canvas.send({ type: 'unit.save' });
      await waitFor(canvas, failed);

      expect(persist).not.toHaveBeenCalled();
      expect(reported('streams-config-save-failed')).toEqual([
        {
          stage: 'validate',
          error_codes: ['processing_without_destination'],
          error_count: 1,
          surface: 'canvas',
        },
      ]);
      canvas.stop();
    });
  });

  describe('discard', () => {
    const stagedUnit = () => {
      const saved = loadedUnit();
      return {
        saved,
        staged: withUnitSources(saved, [
          ...getUnitSources(saved),
          { id: 'extra', type: 'otlp', supported_telemetry: ['logs'] },
        ]),
      };
    };

    it('reports config-discarded once when a local discard is confirmed', async () => {
      const { saved, staged } = stagedUnit();
      const { canvas } = startCanvas(async (unit) => unit, saved);
      await waitForUnitReady(canvas);
      canvas.send({ type: 'unit.stage', unitDefinition: staged });
      const changedNodeTypes = unitValueSets.toChangedNodeTypes(diffUnits(saved, staged));

      canvas.send({ type: 'unit.discard' });

      expect(changedNodeTypes).not.toEqual([]);
      expect(reported('streams-config-discarded')).toEqual([
        { surface: 'canvas', changed_node_types: changedNodeTypes },
      ]);
      canvas.stop();
    });

    it('reports nothing when there is nothing to discard', async () => {
      const { canvas } = startCanvas(async (unit) => unit);
      await waitForUnitReady(canvas);

      canvas.send({ type: 'unit.discard' });

      expect(reported('streams-config-discarded')).toEqual([]);
      canvas.stop();
    });
  });

  describe('a client that fails', () => {
    it('still saves when the telemetry client throws', async () => {
      reportEvent.mockImplementation(() => {
        throw new Error('telemetry is down');
      });
      const persist = jest.fn(async (unit: Unit) => unit);
      const { canvas } = startCanvas(persist);
      await waitForUnitReady(canvas);
      stageProcessorAndSave(canvas);

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      expect(persist).toHaveBeenCalledTimes(1);
      canvas.stop();
    });

    it('still saves when building the payload throws', async () => {
      const buildPayload = jest
        .spyOn(unitValueSets, 'toChangedNodeTypes')
        .mockImplementation(() => {
          throw new Error('payload');
        });
      const persist = jest.fn(async (unit: Unit) => unit);
      const { canvas } = startCanvas(persist);
      await waitForUnitReady(canvas);
      stageProcessorAndSave(canvas);

      canvas.send({ type: 'unit.save' });
      await waitForUnitReady(canvas);

      expect(buildPayload).toHaveBeenCalled();
      expect(persist).toHaveBeenCalledTimes(1);
      expect(canvas.getSnapshot().context.error).toBeUndefined();
      canvas.stop();
    });
  });
});
