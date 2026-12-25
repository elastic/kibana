/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assign, fromPromise, sendTo, setup } from 'xstate';
import type { CoreStart } from '@kbn/core/public';
import type { SourceRuntimeMetadata, SourceType } from '../types';
import {
  createSourcesMachineImplementations,
  sourcesStateMachine,
  type SourcesActorRef,
} from './sources_state_machine';
import type { SourceApiKeyGenerationDeps } from '../source_api_keys';
import type { SourceEnvironmentLoader } from '../source_environment';
import { getConfiguredSources } from '../source_models';
import {
  createDefaultUnit,
  type Unit,
  type UnitRepository,
} from '../../../../services/unit_repository';
import { getFormattedError } from '../../../../util/errors';
import type { StreamsTelemetryClient } from '../../../../telemetry/client';
import { safeTrack } from '../../../../telemetry/safe_track';
import { trackCreatedComponents } from '../../track_created_components';

export interface SourcesTableSortingColumn {
  id: string;
  direction: 'asc' | 'desc';
}

export interface SourcesTablePagination {
  pageIndex: number;
  pageSize: number;
}

export interface SourcesTableStateInput {
  unitDefinition?: Unit;
  metadataBySourceId?: Record<string, SourceRuntimeMetadata>;
  apiKeyGenerationDeps: SourceApiKeyGenerationDeps;
  toasts: CoreStart['notifications']['toasts'];
  telemetryClient: StreamsTelemetryClient;
  loadSourceEnvironment?: SourceEnvironmentLoader;
  loadUnitDefinition: UnitRepository['load'];
  persistUnitDefinition: UnitRepository['persist'];
}

export interface SourcesTableStateContext {
  unitDefinition: Unit;
  pendingUnitDefinition?: Unit;
  pendingSourceIds?: string[];
  pendingIntent?: 'create' | 'delete';
  sourcesRef: SourcesActorRef;
  telemetryClient: StreamsTelemetryClient;
  query: string;
  selectedSourceIds: string[];
  selectedTypes: SourceType[];
  sortingColumns: SourcesTableSortingColumn[];
  pagination: SourcesTablePagination;
  visibleColumnIds: string[];
  loadUnitDefinition: () => Promise<Unit>;
  persistUnitDefinition: (unitDefinition: Unit) => Promise<Unit>;
  error?: Error;
}

export type SourcesTableStateEvent =
  | {
      type: 'unit.changed';
      unitDefinition: Unit;
      sourceIds: string[];
      intent: 'create' | 'delete';
    }
  | { type: 'unit.reload' }
  | { type: 'xstate.done.actor.loadUnitDefinition'; output: Unit }
  | { type: 'xstate.error.actor.loadUnitDefinition'; error: unknown }
  | {
      type: 'xstate.done.actor.persistUnitDefinition';
      output: { unitDefinition: Unit; sourceIds: string[] };
    }
  | { type: 'xstate.error.actor.persistUnitDefinition'; error: unknown }
  | { type: 'search.change'; query: string }
  | { type: 'selection.change'; sourceIds: string[] }
  | { type: 'filters.types.change'; sourceTypes: SourceType[] }
  | { type: 'sorting.change'; columns: SourcesTableSortingColumn[] }
  | { type: 'pagination.change'; pagination: SourcesTablePagination }
  | { type: 'visibleColumns.change'; columnIds: string[] };

export const sourcesTableStateMachine = setup({
  types: {
    input: {} as SourcesTableStateInput,
    context: {} as SourcesTableStateContext,
    events: {} as SourcesTableStateEvent,
  },
  actors: {
    loadUnitDefinition: fromPromise(async ({ input }: { input: () => Promise<Unit> }) => input()),
    persistUnitDefinition: fromPromise(
      async ({
        input,
      }: {
        input: {
          persist: UnitRepository['persist'];
          unitDefinition: Unit;
          sourceIds: string[];
        };
      }) => ({
        unitDefinition: await input.persist(input.unitDefinition),
        sourceIds: input.sourceIds,
      })
    ),
  },
  actions: {
    storePendingUnitDefinition: assign({
      pendingUnitDefinition: ({ event }) =>
        event.type === 'unit.changed' ? event.unitDefinition : undefined,
      pendingSourceIds: ({ event }) =>
        event.type === 'unit.changed' ? event.sourceIds : undefined,
      pendingIntent: ({ event }) => (event.type === 'unit.changed' ? event.intent : undefined),
      error: undefined,
    }),
    storeLoadedUnitDefinition: assign({
      unitDefinition: ({ context, event }) =>
        event.type === 'xstate.done.actor.loadUnitDefinition'
          ? event.output
          : context.unitDefinition,
      pendingUnitDefinition: undefined,
      pendingSourceIds: undefined,
      pendingIntent: undefined,
      selectedSourceIds: ({ context, event }) => {
        if (event.type !== 'xstate.done.actor.loadUnitDefinition') {
          return context.selectedSourceIds;
        }
        const loadedSourceIds = new Set(getConfiguredSources(event.output).map(({ id }) => id));
        return context.selectedSourceIds.filter((sourceId) => loadedSourceIds.has(sourceId));
      },
      error: undefined,
    }),
    trackCreatedComponents: ({ context, event }) => {
      if (
        context.pendingIntent !== 'create' ||
        event.type !== 'xstate.done.actor.persistUnitDefinition'
      ) {
        return;
      }
      safeTrack(() =>
        trackCreatedComponents(
          context.telemetryClient,
          context.unitDefinition,
          event.output.unitDefinition
        )
      );
    },
    storePersistedUnitDefinition: assign({
      unitDefinition: ({ context, event }) =>
        event.type === 'xstate.done.actor.persistUnitDefinition'
          ? event.output.unitDefinition
          : context.unitDefinition,
      pendingUnitDefinition: undefined,
      pendingSourceIds: undefined,
      pendingIntent: undefined,
      error: undefined,
    }),
    storeFailure: assign({
      error: ({ event }) =>
        event.type === 'xstate.error.actor.loadUnitDefinition' ||
        event.type === 'xstate.error.actor.persistUnitDefinition'
          ? getFormattedError(event.error)
          : undefined,
    }),
    syncLoadedUnitDefinition: sendTo(
      ({ context }) => context.sourcesRef,
      ({ event }) => {
        if (event.type !== 'xstate.done.actor.loadUnitDefinition') {
          throw new Error('Expected a loaded unit definition');
        }
        return {
          type: 'unit.loaded',
          unitDefinition: event.output,
        };
      }
    ),
    syncPersistedUnitDefinition: sendTo(
      ({ context }) => context.sourcesRef,
      ({ event }) => {
        if (event.type !== 'xstate.done.actor.persistUnitDefinition') {
          throw new Error('Expected a persisted unit definition');
        }
        return {
          type: 'unit.persisted',
          sourceIds: event.output.sourceIds,
          unitDefinition: event.output.unitDefinition,
        };
      }
    ),
    syncPersistenceFailure: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context, event }) => {
        if (event.type !== 'xstate.error.actor.persistUnitDefinition') {
          throw new Error('Expected a unit persistence failure');
        }
        if (!context.pendingSourceIds?.length || !context.pendingIntent) {
          throw new Error('Expected a pending source mutation');
        }
        return {
          type: 'unit.persistenceFailed',
          sourceIds: context.pendingSourceIds,
          unitDefinition: context.unitDefinition,
          message: getFormattedError(event.error).message,
          intent: context.pendingIntent,
        };
      }
    ),
    updateQuery: assign({
      query: ({ context, event }) => (event.type === 'search.change' ? event.query : context.query),
      pagination: ({ context, event }) =>
        event.type === 'search.change'
          ? { ...context.pagination, pageIndex: 0 }
          : context.pagination,
    }),
    updateSelection: assign({
      selectedSourceIds: ({ context, event }) =>
        event.type === 'selection.change' ? event.sourceIds : context.selectedSourceIds,
    }),
    updateTypeFilters: assign({
      selectedTypes: ({ context, event }) =>
        event.type === 'filters.types.change' ? event.sourceTypes : context.selectedTypes,
      pagination: ({ context, event }) =>
        event.type === 'filters.types.change'
          ? { ...context.pagination, pageIndex: 0 }
          : context.pagination,
    }),
    updateSorting: assign({
      sortingColumns: ({ context, event }) =>
        event.type === 'sorting.change' ? event.columns : context.sortingColumns,
    }),
    updatePagination: assign({
      pagination: ({ context, event }) =>
        event.type === 'pagination.change' ? event.pagination : context.pagination,
    }),
    updateVisibleColumns: assign({
      visibleColumnIds: ({ context, event }) =>
        event.type === 'visibleColumns.change' ? event.columnIds : context.visibleColumnIds,
    }),
    notifyUnitSaveStarted: sendTo(
      ({ context }) => context.sourcesRef,
      () => ({ type: 'unit.save.started' as const })
    ),
    notifyUnitSaveFinished: sendTo(
      ({ context }) => context.sourcesRef,
      () => ({ type: 'unit.save.finished' as const })
    ),
  },
}).createMachine({
  id: 'streamsSourcesTable',
  context: ({ input, self, spawn }) => {
    const unitDefinition = input.unitDefinition ?? createDefaultUnit();
    return {
      unitDefinition,
      pendingUnitDefinition: undefined,
      pendingSourceIds: undefined,
      pendingIntent: undefined,
      query: '',
      selectedSourceIds: [],
      selectedTypes: [],
      sortingColumns: [{ id: 'name', direction: 'asc' }],
      pagination: { pageIndex: 0, pageSize: 10 },
      visibleColumnIds: ['name', 'type', 'destinations'],
      loadUnitDefinition: input.loadUnitDefinition,
      persistUnitDefinition: input.persistUnitDefinition,
      telemetryClient: input.telemetryClient,
      error: undefined,
      sourcesRef: spawn(
        sourcesStateMachine.provide(
          createSourcesMachineImplementations({
            apiKeyGenerationDeps: input.apiKeyGenerationDeps,
            toasts: input.toasts,
            loadSourceEnvironment: input.loadSourceEnvironment,
          })
        ),
        {
          input: {
            unitDefinition,
            metadataBySourceId: input.metadataBySourceId ?? {},
            parentRef: self,
          },
        }
      ),
    };
  },
  on: {
    'search.change': { actions: ['updateQuery'] },
    'selection.change': { actions: ['updateSelection'] },
    'filters.types.change': { actions: ['updateTypeFilters'] },
    'sorting.change': { actions: ['updateSorting'] },
    'pagination.change': { actions: ['updatePagination'] },
    'visibleColumns.change': { actions: ['updateVisibleColumns'] },
  },
  initial: 'loading',
  states: {
    loading: {
      entry: 'notifyUnitSaveStarted',
      invoke: {
        id: 'loadUnitDefinition',
        src: 'loadUnitDefinition',
        input: ({ context }) => context.loadUnitDefinition,
        onDone: {
          target: 'ready',
          actions: ['storeLoadedUnitDefinition', 'syncLoadedUnitDefinition'],
        },
        onError: {
          target: 'loadFailed',
          actions: ['storeFailure'],
        },
      },
    },
    loadFailed: {
      on: {
        'unit.reload': { target: 'loading' },
      },
    },
    ready: {
      entry: 'notifyUnitSaveFinished',
      on: {
        'unit.changed': {
          target: 'persisting',
          actions: ['storePendingUnitDefinition'],
        },
        'unit.reload': { target: 'reloading' },
      },
    },
    reloading: {
      entry: 'notifyUnitSaveStarted',
      invoke: {
        id: 'loadUnitDefinition',
        src: 'loadUnitDefinition',
        input: ({ context }) => context.loadUnitDefinition,
        onDone: {
          target: 'ready',
          actions: ['storeLoadedUnitDefinition', 'syncLoadedUnitDefinition'],
        },
        onError: {
          target: 'failed',
          actions: ['storeFailure'],
        },
      },
    },
    persisting: {
      entry: 'notifyUnitSaveStarted',
      invoke: {
        id: 'persistUnitDefinition',
        src: 'persistUnitDefinition',
        input: ({ context }) => ({
          persist: context.persistUnitDefinition,
          unitDefinition: context.pendingUnitDefinition ?? context.unitDefinition,
          sourceIds: context.pendingSourceIds ?? [],
        }),
        onDone: {
          target: 'ready',
          actions: [
            'trackCreatedComponents',
            'storePersistedUnitDefinition',
            'syncPersistedUnitDefinition',
          ],
        },
        onError: {
          target: 'failed',
          actions: ['storeFailure', 'syncPersistenceFailure'],
        },
      },
    },
    failed: {
      entry: 'notifyUnitSaveFinished',
      on: {
        'unit.changed': {
          target: 'persisting',
          actions: ['storePendingUnitDefinition'],
        },
        'unit.reload': { target: 'reloading' },
      },
    },
  },
});
