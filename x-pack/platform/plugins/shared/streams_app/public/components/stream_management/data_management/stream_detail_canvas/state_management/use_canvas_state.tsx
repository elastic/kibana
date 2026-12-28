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
import type {
  Unit,
  UnitConflict,
  UnitPersistOptions,
} from '../../../../../services/unit_repository';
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

export const useCanvasRoutingSignalEdits = (): RoutingSignalEdits | undefined =>
  useCanvasStateSelector((state) => state.context.routingSignalEdits);

export const useCanvasUnitChanges = (): UnitChange[] => {
  const unit = useCanvasStateSelector((state) => state.context.unit);
  const nextUnit = useCanvasStateSelector((state) => state.context.nextUnit);
  const routingSignalEdits = useCanvasRoutingSignalEdits();
  return useMemo(
    () => diffUnits(unit, nextUnit, { routingSignalEdits }),
    [unit, nextUnit, routingSignalEdits]
  );
};

/** The unit and secrets a Save would send now. */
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

/** The stored unit was not the one this Map holds when its last Save was refused. */
export const useCanvasSaveConflict = (): UnitConflict | undefined =>
  useCanvasStateSelector((state) => state.context.saveConflict);

/** The Map is idle and editable, so a check of the stored unit cannot race a load or Save. */
export const useCanvasCanWatchSavedUnit = (): boolean =>
  useCanvasStateSelector(
    (state) =>
      state.matches({ ready: { unit: 'ready' } }) ||
      state.matches({ ready: { unit: 'saveFailed' } })
  );

export const useCanvasIsReloading = (): boolean =>
  useCanvasStateSelector((state) => state.matches({ ready: { unit: 'reloading' } }));

export const useCanvasIsSaving = () => {
  return useCanvasStateSelector(
    (state) =>
      state.matches({ ready: { unit: 'validating' } }) ||
      state.matches({ ready: { unit: 'persisting' } })
  );
};

export const selectIsDiscardRunning = (state: SnapshotFrom<typeof canvasStateMachine>): boolean =>
  state.matches({ ready: { unit: 'discarding' } });

export const useCanvasIsDiscarding = (): boolean => useCanvasStateSelector(selectIsDiscardRunning);

export const useCanvasDiscardError = (): Error | undefined =>
  useCanvasStateSelector((state) => state.context.discardError);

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
      /** Returns whether the Map started saving. `canSaveUnit` can refuse. */
      saveUnit: (options?: UnitPersistOptions): boolean => {
        service.send({ type: 'unit.save', options });
        return service.getSnapshot().matches({ ready: { unit: 'validating' } });
      },
      /**
       * Returns whether a reload over the draft runs after the call, which is also true while an
       * earlier one runs. A retry after a failed first load starts a load but returns false.
       */
      reloadUnit: (): boolean => {
        service.send({ type: 'unit.reload' });
        return service.getSnapshot().matches({ ready: { unit: 'reloading' } });
      },
      /** Returns whether the Map discarded locally or started loading the stored unit. */
      discardUnit: (): boolean => {
        const before = service.getSnapshot().context;
        service.send({ type: 'unit.discard' });
        const after = service.getSnapshot();
        // Only an edited Map changes when it discards locally.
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
