/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useActorRef, useSelector } from '@xstate/react';
import { isEqual, sortBy } from 'lodash';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProcessingNodeRef } from '../../../services/unit_graph';
import type { UnitSignal } from '../../../services/unit_pipeline';
import type { FlattenableSignal } from '../../../services/unit_preview/flatten_otlp';
import {
  getPreviewNodeSignals,
  toPreviewRequestTarget,
  type PreviewRequestTarget,
} from '../../../services/unit_preview/preview_node';
import {
  isSameSimulateRequest,
  toSimulateRequest,
  type KeyedProcessor,
} from '../../../services/unit_preview/simulate_target';
import { canSampleUnit } from '../../../services/unit_preview_client/can_sample';
import { PREVIEW_FAILURE_KIND } from '../../../services/unit_preview_client/preview_failure';
import type { UnitPreviewClient } from '../../../services/unit_preview_client/types';
import type { Unit } from '../../../services/unit_repository';
import { toSimulateView, type SimulateView } from './state_management/simulate_view';
import type { UnitPreviewSession } from './state_management/unit_preview_session';
import {
  SAMPLE_STATUS,
  unitSampleMachine,
  type SignalSampleState,
  type UnitSampleInput,
} from './state_management/unit_sample_machine';
import {
  SIMULATE_MODE,
  unitSimulateMachine,
  type SimulateMode,
  type UnitSimulateInput,
} from './state_management/unit_simulate_machine';

// The switcher lists the signals the preview shows first, in the order of the Map.
const SIGNAL_ORDER: readonly UnitSignal[] = ['logs', 'docs', 'traces', 'metrics', 'profiles'];

const NO_PROCESSORS: readonly KeyedProcessor[] = [];

const isFlattenable = (signal: UnitSignal | undefined): signal is FlattenableSignal =>
  signal === 'logs' || signal === 'docs' || signal === 'traces';

/** The value of an earlier render for as long as the new one has the same content. */
const useSameContent = <T>(value: T): T => {
  const [kept, setKept] = useState(value);
  if (kept === value || isEqual(kept, value)) {
    return kept;
  }
  setKept(value);
  return value;
};

export interface UseUnitPreviewParams {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
  /** The staged unit, as applying the flyout to the map would make it. */
  unit: Unit;
  slot: ProcessingNodeRef;
  readOnly: boolean;
  /**
   * The processors to simulate on the sampled records, each under the key its results are read
   * by. Every new array is looked at, so the caller keeps it while nothing changes.
   */
  processors?: readonly KeyedProcessor[];
  /** How the processors are to be simulated: see `SIMULATE_MODE`. */
  mode?: SimulateMode;
  /** The key of the processor whose output the records are shown with, instead of the last. */
  outputAtKey?: string;
  /** Ids a new processor must not take, as when the list is applied to the map. */
  reservedIds?: ReadonlySet<string>;
  /** Called when Kibana has no preview service (`xpack.streams.preview.url` is not set). */
  onNotConfigured?: () => void;
}

/** The preview of one open processing node: its sampled records and what the processors do to them. */
export interface UnitPreviewState {
  /** Whether the user may sample the unit. Nothing is called otherwise. */
  canSample: boolean;
  /** The unit as sent and the node in it. `undefined` when the node is not in the sent unit. */
  target: PreviewRequestTarget | undefined;
  signals: readonly UnitSignal[];
  selectedSignal: UnitSignal | undefined;
  /** The sample of the selected signal. */
  sample: SignalSampleState | undefined;
  /** A call answered that sampling is pointless for this page. */
  isSampleStopped: boolean;
  simulate: SimulateView;
  /**
   * The processors of the list are being simulated on records that have no answer yet. The
   * records are not shown until it arrives, so that the table does not change under the reader.
   */
  isAwaitingFirstSimulate: boolean;
  selectSignal: (signal: UnitSignal) => void;
  /** Samples the selected signal again. */
  refresh: () => void;
  /** Makes the `simulate` call that failed again. */
  retrySimulate: () => void;
}

/**
 * Samples the records that reach a processing node of the staged unit and simulates the
 * processors on them. The flyout owns both, so the list of processors and the preview pane read
 * the same answer. The unit is sampled as save would send it: a node that is not in that unit
 * yet, and a user who may not manage the unit, get no call.
 */
export const useUnitPreview = ({
  client,
  session,
  unit,
  slot,
  readOnly,
  processors = NO_PROCESSORS,
  mode = SIMULATE_MODE.list,
  outputAtKey,
  reservedIds,
  onNotConfigured,
}: UseUnitPreviewParams): UnitPreviewState => {
  const canSample = canSampleUnit({ readOnly });
  const builtTarget = useMemo(() => toPreviewRequestTarget(unit, slot), [unit, slot]);
  // A staged unit is a new object after every change of the map, also one that leaves this node
  // and the unit as sent as they were. The sample only starts over for another content.
  const target = useSameContent(builtTarget);
  const signals = useMemo(
    () =>
      target ? sortBy(getPreviewNodeSignals(target), (signal) => SIGNAL_ORDER.indexOf(signal)) : [],
    [target]
  );

  // The machines read their input once, so a later one is sent to them.
  const sampleInput = useMemo<UnitSampleInput>(
    () => ({ client, session, target, signals, canSample }),
    [client, session, target, signals, canSample]
  );
  const sampleRef = useActorRef(unitSampleMachine, { input: sampleInput });
  const sentSampleInput = useRef(sampleInput);
  useEffect(() => {
    if (sentSampleInput.current !== sampleInput) {
      sentSampleInput.current = sampleInput;
      sampleRef.send({ type: 'input.changed', input: sampleInput });
    }
  }, [sampleRef, sampleInput]);

  const simulateInput = useMemo<UnitSimulateInput>(() => ({ client, session }), [client, session]);
  const simulateRef = useActorRef(unitSimulateMachine, { input: simulateInput });
  const sentSimulateInput = useRef(simulateInput);
  useEffect(() => {
    if (sentSimulateInput.current !== simulateInput) {
      sentSimulateInput.current = simulateInput;
      simulateRef.send({ type: 'input.changed', input: simulateInput });
    }
  }, [simulateRef, simulateInput]);

  const selectedSignal = useSelector(sampleRef, ({ context }) => context.selectedSignal);
  const sample = useSelector(sampleRef, ({ context }) =>
    context.selectedSignal ? context.bySignal[context.selectedSignal] : undefined
  );
  const sampledTarget = useSelector(sampleRef, ({ context }) => context.target);
  const sampleStopped = useSelector(sampleRef, ({ context }) => context.sessionStopped);

  // The records as they came: the request and its answer are told apart by this array.
  const sampled =
    sample?.status === SAMPLE_STATUS.loaded && sampledTarget === target
      ? sample.records
      : undefined;
  const simulatedSignal = isFlattenable(selectedSignal) ? selectedSignal : undefined;
  const request = useMemo(
    () =>
      canSample && sampled && simulatedSignal
        ? toSimulateRequest({
            unit,
            slot,
            reservedIds,
            signal: simulatedSignal,
            sampled,
            processors,
            outputAtKey,
          })
        : undefined,
    [canSample, sampled, simulatedSignal, unit, slot, reservedIds, processors, outputAtKey]
  );
  useEffect(() => {
    simulateRef.send({ type: 'request.set', request, mode });
  }, [simulateRef, request, mode]);

  const simulateContext = useSelector(simulateRef, ({ context }) => context);
  const isSimulating = useSelector(
    simulateRef,
    (snapshot) =>
      snapshot.matches('debouncing') ||
      snapshot.matches('running') ||
      snapshot.matches('waitingBusy')
  );
  const simulate = useMemo(
    () =>
      toSimulateView({
        context: simulateContext,
        isRunning: isSimulating,
        signal: simulatedSignal,
        sampled,
      }),
    [simulateContext, isSimulating, simulatedSignal, sampled]
  );

  // The machine hears of a request after the render that made it, so a request it does not want
  // yet is one it is about to run. Typing is not waited for: the records stay while it is.
  const { wanted, sessionStopped: simulateStopped } = simulateContext;
  const isAwaitingFirstSimulate =
    request !== undefined &&
    mode === SIMULATE_MODE.list &&
    simulate.result === undefined &&
    simulateStopped === undefined &&
    (isSimulating || wanted === undefined || !isSameSimulateRequest(wanted, request));

  const isNotConfigured =
    sampleStopped?.kind === PREVIEW_FAILURE_KIND.notConfigured ||
    simulateContext.sessionStopped?.kind === PREVIEW_FAILURE_KIND.notConfigured;
  useEffect(() => {
    if (isNotConfigured) {
      onNotConfigured?.();
    }
  }, [isNotConfigured, onNotConfigured]);

  const selectSignal = useCallback(
    (signal: UnitSignal) => sampleRef.send({ type: 'signal.select', signal }),
    [sampleRef]
  );
  const refresh = useCallback(() => {
    if (selectedSignal) {
      sampleRef.send({ type: 'signal.refresh', signal: selectedSignal });
    }
  }, [sampleRef, selectedSignal]);
  const retrySimulate = useCallback(
    () => simulateRef.send({ type: 'request.retry' }),
    [simulateRef]
  );

  return useMemo(
    () => ({
      canSample,
      target,
      signals,
      selectedSignal,
      sample,
      isSampleStopped: sampleStopped !== undefined,
      simulate,
      isAwaitingFirstSimulate,
      selectSignal,
      refresh,
      retrySimulate,
    }),
    [
      canSample,
      target,
      signals,
      selectedSignal,
      sample,
      sampleStopped,
      simulate,
      isAwaitingFirstSimulate,
      selectSignal,
      refresh,
      retrySimulate,
    ]
  );
};
