/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useContext, useRef, useMemo } from 'react';
import { createActorContext } from '@xstate/react';
import type { SnapshotFrom } from 'xstate';
import type { XYPosition } from '@xyflow/react';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { Unit } from '../../../../../services/unit_repository';
import type { RoutingDiagnostic } from '../../../../../services/unit_diagnostics';
import {
  diffUnits,
  type RoutingSignalEdits,
  type UnitChange,
} from '../../../../../services/unit_changes';
import type { ProcessingNodeRef, UnitLine } from '../../../../../services/unit_graph';
import type { RoutingFlyoutTarget } from '../../../../stream_routing_flyout/state_management/routing_flyout_machine';
import type { ProcessingStepPosition } from '../../../../stream_processing_flyout/state_management/processing_flyout_machine';
import type {
  CanvasCreateHistoryHandlers,
  CanvasFlyoutKind,
  CanvasStateServiceDeps,
} from './types';
import { canvasStateMachine, createCanvasMachineImplementations } from './canvas_state_machine';
import { getUnitSaveRequest, type UnitSaveRequest } from './unit_save_request';

const CanvasStateContext = createActorContext(canvasStateMachine);
const CanvasCreateHistoryContext =
  React.createContext<React.MutableRefObject<CanvasCreateHistoryHandlers> | null>(null);

const noopCreateHistory: CanvasCreateHistoryHandlers = {
  record: () => {},
  reset: () => {},
  rebase: () => {},
};

const useCanvasStateSelector = CanvasStateContext.useSelector;

export const CanvasStateContextProvider = ({
  children,
  ...deps
}: React.PropsWithChildren<CanvasStateServiceDeps>) => {
  const createHistoryRef = useRef<CanvasCreateHistoryHandlers>(noopCreateHistory);

  return (
    <CanvasCreateHistoryContext.Provider value={createHistoryRef}>
      <CanvasStateContext.Provider
        logic={canvasStateMachine.provide(
          createCanvasMachineImplementations({ ...deps, createHistoryRef })
        )}
      >
        {children}
      </CanvasStateContext.Provider>
    </CanvasCreateHistoryContext.Provider>
  );
};

/** Point the canvas machine's create transitions at the live undo stack. */
export const useBindCanvasCreateHistory = (handlers: CanvasCreateHistoryHandlers) => {
  const createHistoryRef = useContext(CanvasCreateHistoryContext);
  if (!createHistoryRef) {
    throw new Error('useBindCanvasCreateHistory must be used within CanvasStateContextProvider');
  }
  createHistoryRef.current = handlers;
};

export const useCanvasUrlRef = () => {
  return useCanvasStateSelector((state) => state.context.urlState);
};

export const useCanvasUnitDefinition = () => {
  return useCanvasStateSelector((state) => state.context.nextUnit);
};

/** The unit as it was last loaded or saved, without unsaved edits. Stats describe this one. */
export const useCanvasPersistedUnit = () => {
  return useCanvasStateSelector((state) => state.context.unit);
};

const NO_NEW_SOURCES: readonly string[] = [];

export const useCanvasNewSourceIds = (): readonly string[] =>
  useCanvasStateSelector((state) => state.context.newSourceIds ?? NO_NEW_SOURCES);

/** Sources the Map already shows while their create saves. The change list has them only once it answers. */
export const selectSavingSourceIds = (
  state: SnapshotFrom<typeof canvasStateMachine>
): readonly string[] =>
  state.matches({ ready: { unit: 'savingSource' } })
    ? (state.context.sourceSave?.sourceIds ?? NO_NEW_SOURCES)
    : NO_NEW_SOURCES;

export const useCanvasSavingSourceIds = (): readonly string[] =>
  useCanvasStateSelector(selectSavingSourceIds);

export const useCanvasRoutingSignalEdits = (): RoutingSignalEdits | undefined =>
  useCanvasStateSelector((state) => state.context.routingSignalEdits);

export const useCanvasUnitChanges = (): UnitChange[] => {
  const unit = useCanvasStateSelector((state) => state.context.unit);
  const nextUnit = useCanvasStateSelector((state) => state.context.nextUnit);
  const newSourceIds = useCanvasNewSourceIds();
  const routingSignalEdits = useCanvasRoutingSignalEdits();
  return useMemo(
    () => diffUnits(unit, nextUnit, { newSourceIds, routingSignalEdits }),
    [unit, nextUnit, newSourceIds, routingSignalEdits]
  );
};

/** The unit and secrets a Save would send now, before it mints any destination key. */
export const useCanvasUnitSaveRequest = (): UnitSaveRequest => {
  const nextUnit = useCanvasStateSelector((state) => state.context.nextUnit);
  const draftDestinations = useCanvasStateSelector((state) => state.context.draftDestinations);
  return useMemo(
    () => getUnitSaveRequest({ nextUnit, draftDestinations }),
    [nextUnit, draftDestinations]
  );
};

export const useCanvasSaveError = (): Error | undefined =>
  useCanvasStateSelector((state) =>
    state.matches({ ready: { unit: 'saveFailed' } }) ? state.context.error : undefined
  );

export const useCanvasSaveDiagnostics = (): string[] => {
  const routing = useCanvasStateSelector((state) => state.context.routingDiagnostics);
  const processing = useCanvasStateSelector((state) => state.context.processingDiagnostics);
  return useMemo(
    () => [...(routing ?? []), ...(processing ?? [])].map(({ message }) => message),
    [routing, processing]
  );
};

export const useCanvasIsSaving = () => {
  return useCanvasStateSelector(
    (state) =>
      state.matches({ ready: { unit: 'validating' } }) ||
      state.matches({ ready: { unit: 'persisting' } })
  );
};

/** Includes the reload after a Discard whose PUT got no answer. */
export const selectIsDiscardRunning = (state: SnapshotFrom<typeof canvasStateMachine>): boolean =>
  state.matches({ ready: { unit: 'discarding' } }) ||
  (state.matches({ ready: { unit: 'reloading' } }) && state.context.discardUnconfirmed === true);

export const useCanvasIsDiscarding = (): boolean => useCanvasStateSelector(selectIsDiscardRunning);

export const useCanvasDiscardError = (): Error | undefined =>
  useCanvasStateSelector((state) => state.context.discardError);

/** A Discard PUT got no answer and the reload failed or still found new sources. */
export const useCanvasIsDiscardUnconfirmed = (): boolean =>
  useCanvasStateSelector((state) => state.context.discardUnconfirmed === true);

export const useCanvasFlyoutStagedUnit = (): Unit | undefined =>
  useCanvasStateSelector((state) => state.context.flyoutStagedUnit);

export const useCanvasIsInitializing = () => {
  return useCanvasStateSelector(
    (state) => state.matches('initializingFromUrl') || state.matches({ ready: { unit: 'loading' } })
  );
};

export const useCanvasIsUnitUnavailable = () => {
  return useCanvasStateSelector((state) => state.matches({ ready: { unit: 'loadFailed' } }));
};

export const useCanvasSourcesRef = () => {
  return useCanvasStateSelector((state) => state.context.sourcesRef);
};

export const useCanvasDestinationsRef = () => {
  return useCanvasStateSelector((state) => state.context.destinationsRef);
};

export const useCanvasNodePositions = () => {
  return useCanvasStateSelector((state) => state.context.nodePositions);
};

export const useCanvasRoutingFlyout = () => {
  return useCanvasStateSelector((state) => state.context.routingFlyout);
};

const NO_ROUTING_DIAGNOSTICS: RoutingDiagnostic[] = [];

/** Diagnostics of the last failed save that point at routing nodes. */
export const useCanvasRoutingDiagnostics = (): RoutingDiagnostic[] =>
  useCanvasStateSelector((state) => state.context.routingDiagnostics ?? NO_ROUTING_DIAGNOSTICS);

export const useCanvasProcessingFlyout = () => {
  return useCanvasStateSelector((state) => state.context.processingFlyout);
};

export const useCanvasEvents = () => {
  const service = CanvasStateContext.useActorRef();

  return useMemo(
    () => ({
      service,
      openFlyout: (flyoutName: string, flyoutKind?: CanvasFlyoutKind) => {
        service.send({ type: 'flyout.open', flyoutName, flyoutKind });
      },
      closeFlyout: () => {
        service.send({ type: 'flyout.close' });
      },
      selectTab: (flyoutTab: string) => {
        service.send({ type: 'flyout.tab', flyoutTab });
      },
      changeSearchQuery: (query: string) => {
        service.send({ type: 'search.change', query });
      },
      updateNodePositions: (positions: Record<string, XYPosition>) => {
        service.send({ type: 'nodes.positions.change', positions });
      },
      restoreNodePositions: (positions: Record<string, XYPosition>) => {
        service.send({ type: 'nodes.positions.restore', positions });
      },
      /** Resolves whether the Map started saving, which `canSaveUnit` can refuse. */
      saveUnit: (): boolean => {
        service.send({ type: 'unit.save' });
        return service.getSnapshot().matches({ ready: { unit: 'validating' } });
      },
      /** Resolves whether the Map discarded locally or started the Discard request. */
      discardUnit: (): boolean => {
        const before = service.getSnapshot().context;
        service.send({ type: 'unit.discard' });
        const after = service.getSnapshot();
        // A local Discard puts back the saved unit, which only an edited Map does not already show.
        const discardedLocally =
          before.nextUnit !== before.unit && after.context.nextUnit === after.context.unit;
        return after.matches({ ready: { unit: 'discarding' } }) || discardedLocally;
      },
      markCheckDiagnostics: (diagnostics: StreamsUnit.Diagnostic[]) => {
        service.send({ type: 'unit.check.invalid', diagnostics });
      },
      changeUnitConnection: (unitDefinition: Unit) => {
        service.send({ type: 'unit.stage', unitDefinition });
      },
      restoreUnit: (unitDefinition: Unit, routingSignalEdits?: RoutingSignalEdits) => {
        service.send({ type: 'unit.restore', unitDefinition, routingSignalEdits });
      },
      /** `readOnly` opens the rules without editing, for users who cannot manage the stream. */
      openRoutingFlyout: (target: RoutingFlyoutTarget, readOnly = false) => {
        service.send({ type: 'routing.open', target, readOnly });
      },
      closeRoutingFlyout: () => {
        service.send({ type: 'routing.close' });
      },
      openProcessingFlyout: (slot: ProcessingNodeRef, position?: ProcessingStepPosition) => {
        service.send({ type: 'processing.open', slot, position });
      },
      openLineProcessingFlyout: (line: UnitLine) => {
        service.send({ type: 'processing.open', line });
      },
      closeProcessingFlyout: () => {
        service.send({ type: 'processing.close' });
      },
    }),
    [service]
  );
};
