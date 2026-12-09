/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import { BehaviorSubject, combineLatest, concatMap, map, merge, of, Subject } from 'rxjs';
import { v4 } from 'uuid';

import type { EuiFlyoutProps } from '@elastic/eui';
import type { EmbeddablePackageState } from '@kbn/embeddable-plugin/public';
import type { ViewMode } from '@kbn/presentation-publishing';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import type { DashboardChangeSource } from '../../common/change_sources';
import { getLastSavedState } from '../../common/default_dashboard_state';
import { DASHBOARD_APP_ID } from '../../common/page_bundle_constants';
import type { DashboardReadResponseBody } from '../../server';
import { initializeAccessControlManager } from './access_control_manager';
import { initializeApproximationManager } from './approximation_manager';
import { initializeChangeSourceTracker, type LatestChangeBySource } from './change_source_tracker';
import { initializeDataLoadingManager } from './data_loading_manager';
import { initializeDataViewsManager } from './data_views_manager';
import { initializeESQLVariablesManager } from './esql_variables_manager';
import { initializeFiltersManager } from './filters_manager';
import { initializeHistoryManager, type DashboardHistoryState } from './history_manager';
import { initializeLayoutManager } from './layout_manager';
import { initializePanelsToSave, type PanelToSaveGetters } from './layout_manager/panels_to_save';
import type { DashboardChildren } from './layout_manager/types';
import { initializePauseFetchManager } from './pause_fetch_manager';
import { initializeProjectRoutingManager } from './project_routing_manager';
import { openSaveModal } from './save_modal/open_save_modal';
import { generateDashboardNotSavedToast, saveDashboard } from './save_modal/save_dashboard';
import { initializeSearchSessionManager } from './search_sessions/search_session_manager';
import { initializeSettingsManager } from './settings_manager';
import { reportDashboardSaved } from './telemetry/report_dashboard_saved';
import { initializeTimesliceManager } from './timeslice_manager';
import { initializeTrackContentfulRender } from './track_contentful_render';
import { initializeTrackOverlay } from './track_overlay';
import { initializeTrackPanel } from './track_panel';
import type { DashboardRedirect } from '../dashboard_app/types';
import { coreServices } from '../services/kibana_services';
import type {
  DashboardApi,
  DashboardCreationOptions,
  DashboardInternalApi,
  DashboardSaveEvent,
  DashboardSetStateOptions,
  DashboardUser,
  UserActivity,
} from './types';
import { DASHBOARD_API_TYPE } from './types';
import { initializeUnifiedSearchManager } from './unified_search_manager';
import { initializeUnsavedChangesManager } from './unsaved_changes_manager';
import { initializeViewModeManager } from './view_mode_manager';

export function getDashboardApi({
  creationOptions,
  panelFlyoutType,
  incomingEmbeddables,
  initialState,
  readResult,
  savedObjectId,
  user,
  isAccessControlEnabled,
  changedBy,
  viewMode,
  initiallyAwaitingFilters = false,
  panelToSaveGetters,
}: {
  creationOptions?: DashboardCreationOptions;
  panelFlyoutType?: EuiFlyoutProps['type'];
  incomingEmbeddables: EmbeddablePackageState[] | undefined;
  initialState: DashboardState;
  readResult?: DashboardReadResponseBody;
  savedObjectId?: string;
  user?: DashboardUser;
  isAccessControlEnabled?: boolean;
  changedBy?: readonly DashboardChangeSource[];
  viewMode?: ViewMode;
  /** Whether required controls are expected to await filters, resolved before any control is mounted */
  initiallyAwaitingFilters?: boolean;
  /** The `getPanelToSave` members of the initial panel types, loaded so a save can use them at once */
  panelToSaveGetters?: PanelToSaveGetters;
}) {
  const fullScreenMode$ = new BehaviorSubject(creationOptions?.fullScreenMode ?? false);
  const isManaged = readResult?.meta.managed ?? false;
  const savedObjectId$ = new BehaviorSubject<string | undefined>(savedObjectId);
  const onSave$ = new Subject<DashboardSaveEvent>();
  const changeSourceTracker = initializeChangeSourceTracker(changedBy);
  const dashboardContainerRef$ = new BehaviorSubject<HTMLElement | null>(null);
  const userActivity$ = new Subject<UserActivity>();

  const accessControlManager = initializeAccessControlManager(readResult, savedObjectId$);

  const viewModeManager = initializeViewModeManager({
    incomingEmbeddables,
    isManaged,
    savedObjectId,
    accessControl: {
      accessMode: readResult?.data?.access_control?.access_mode,
      owner: readResult?.meta?.owner,
    },
    createdBy: readResult?.meta?.created_by,
    user,
    viewMode,
  });

  const childrenSubject$: BehaviorSubject<Observable<DashboardChildren>> = new BehaviorSubject(
    of({})
  );
  const trackPanel = initializeTrackPanel(
    async (id: string) => {
      await layoutManager.api.getChildApi(id);
    },
    childrenSubject$.pipe(concatMap((children) => children)),
    viewModeManager.api.viewMode$
  );

  // written by the filters manager, read by the layout manager to know which children are going to be rendered
  const awaitingRequiredFilters$ = new BehaviorSubject<boolean>(initiallyAwaitingFilters);

  const layoutManager = initializeLayoutManager(
    viewModeManager,
    initialState.panels,
    initialState.pinned_panels,
    trackPanel.api,
    awaitingRequiredFilters$
  );
  childrenSubject$.next(layoutManager.api.children$);
  const panelsToSave = initializePanelsToSave(layoutManager.api.layout$, panelToSaveGetters);

  const dataLoadingManager = initializeDataLoadingManager(
    layoutManager.api.children$,
    layoutManager.internalApi.renderedChildren$
  );
  const dataViewsManager = initializeDataViewsManager(layoutManager.api.children$);
  const settingsManager = initializeSettingsManager(initialState);

  const forcePublishOnReset$ = new Subject<void>();

  const esqlVariablesManager = initializeESQLVariablesManager(
    layoutManager.api.children$,
    settingsManager,
    forcePublishOnReset$
  );
  const timesliceManager = initializeTimesliceManager(
    layoutManager.api.children$,
    settingsManager,
    forcePublishOnReset$
  );

  const unifiedSearchManager = initializeUnifiedSearchManager(
    initialState,
    settingsManager.api.timeRestore$,
    dataLoadingManager.internalApi.waitForPanelsToLoad$,
    () => unsavedChangesManager.internalApi.getLastSavedState(),
    userActivity$,
    creationOptions
  );
  const filtersManager = initializeFiltersManager(
    unifiedSearchManager,
    layoutManager,
    settingsManager,
    forcePublishOnReset$,
    awaitingRequiredFilters$
  );
  const projectRoutingManager = initializeProjectRoutingManager(
    initialState,
    settingsManager.api.projectRoutingRestore$
  );

  const approximationManager = initializeApproximationManager(initialState);

  async function setState(state: DashboardState, options?: DashboardSetStateOptions) {
    changeSourceTracker.recordChange(options?.changedBy ?? []);
    await layoutManager.internalApi.reset(state);
    unifiedSearchManager.internalApi.reset(state);
    projectRoutingManager?.internalApi.reset(state);
    approximationManager.internalApi.reset(state);
    settingsManager.internalApi.reset(state);

    // when auto-apply is `false`, wait for children to update their filters + time slice + variables, then publish
    if (!settingsManager.api.settings.autoApplyFilters$.getValue()) {
      forcePublishOnReset$.next();
    }
  }

  function getState() {
    const { panels, pinned_panels } = layoutManager.internalApi.serializeLayout();
    const unifiedSearchState = unifiedSearchManager.internalApi.getState();
    const projectRoutingState = projectRoutingManager?.internalApi.getState();
    const approximationState = approximationManager.internalApi.getState();
    const accessControlState = accessControlManager.internalApi.getState();
    return {
      ...settingsManager.internalApi.serializeSettings(),
      ...unifiedSearchState,
      ...projectRoutingState,
      ...approximationState,
      ...accessControlState,
      panels,
      pinned_panels,
    } satisfies DashboardState;
  }

  /** The state to store, which can differ from the loaded state, see `getPanelsToSave`. */
  function getStateToSave(state: DashboardState = getState()): DashboardState {
    return { ...state, ...panelsToSave.getPanelsToSave(state) };
  }

  const trackOverlayApi = initializeTrackOverlay(trackPanel.api);

  const lastSavedState = getLastSavedState(readResult);
  const anyStateChange$ = merge(
    settingsManager.internalApi.anyStateChange$,
    unifiedSearchManager.internalApi.anyStateChange$,
    layoutManager.internalApi.anyStateChange$,
    projectRoutingManager?.internalApi.anyStateChange$ ?? of(),
    approximationManager.internalApi.anyStateChange$
  );

  const unsavedChangesManager = initializeUnsavedChangesManager({
    viewMode$: viewModeManager.api.viewMode$,
    storeUnsavedChanges: creationOptions?.useSessionStorageIntegration,
    lastSavedState,
    layoutManager,
    savedObjectId$,
    settingsManager,
    unifiedSearchManager,
    projectRoutingManager,
    approximationManager,
    setState,
    onSave$: onSave$.asObservable(),
    changeSourceTracker,
  });

  const publishSave = (
    saveEvent: DashboardSaveEvent,
    latestChangeBySource: LatestChangeBySource
  ) => {
    // the dashboard is already saved at this point, so do not surface failures as a save error
    try {
      const savedChangedBy = changeSourceTracker.markSaved(latestChangeBySource);
      onSave$.next(saveEvent);
      // Reports the panels as they are stored, see `getStateToSave`.
      reportDashboardSaved({
        ...saveEvent,
        dashboardState: getStateToSave(saveEvent.dashboardState),
        changedBy: savedChangedBy,
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('Error encountered publishing dashboard save', error);
    }
  };

  const getHistoryState = (): DashboardHistoryState => ({
    ...getState(),
    latestChangeBySource: changeSourceTracker.getLatestChanges(),
  });
  const initialState$ = new Subject<DashboardHistoryState>();
  const historyManager = initializeHistoryManager({
    anyStateChange$,
    hasOverlays$: trackOverlayApi.hasOverlays$,
    setState: async ({ latestChangeBySource, ...state }) => {
      changeSourceTracker.restoreLatestChanges(latestChangeBySource);
      await setState(state);
    },
    getState: getHistoryState,
    dataLoading$: combineLatest([
      layoutManager.internalApi.applyingChildState$,
      layoutManager.internalApi.childApisPending$,
      dataLoadingManager.api.dataLoading$,
    ]).pipe(
      map(([isApplyingChildState, hasPendingChildApis, isDataLoading]) =>
        Boolean(isApplyingChildState || hasPendingChildApis || isDataLoading)
      )
    ),
    initialState$,
  });

  if (incomingEmbeddables?.length) {
    // allow incoming embeddables to be undone
    initialState$.next(getHistoryState());
    layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);
  }

  const pauseFetchManager = initializePauseFetchManager(
    filtersManager.internalApi.initialPublishPending$
  );

  const canCancel$ = new BehaviorSubject<boolean>(false);
  const canCancelSubscription = combineLatest([
    dataLoadingManager.api.dataLoading$,
    filtersManager.api.childFiltersSettled$,
  ])
    .pipe(
      map(([dataLoading, childFiltersSettled]) => {
        // Only allow cancel when data is loading AND the child filters have settled
        return Boolean(dataLoading && childFiltersSettled);
      })
    )
    .subscribe((value) => canCancel$.next(value));

  const dashboardApi = {
    ...viewModeManager.api,
    ...dataLoadingManager.api,
    ...dataViewsManager.api,
    ...layoutManager.api,
    ...settingsManager.api,
    ...filtersManager.api,
    ...trackPanel.api,
    ...unifiedSearchManager.api,
    ...unsavedChangesManager.api,
    ...projectRoutingManager?.api,
    ...approximationManager.api,
    ...trackOverlayApi,
    panelFlyoutType,
    esqlVariables$: esqlVariablesManager.api.publishedEsqlVariables$,
    ...timesliceManager.api,
    ...pauseFetchManager.api,
    canCancel$,
    ...initializeTrackContentfulRender(),
    anyStateChange$,
    executionContext: {
      type: 'dashboard',
      description: settingsManager.api.title$.value,
    },
    fullScreenMode$,
    onSave$: onSave$.asObservable(),
    getAppContext: () => {
      const embeddableAppContext = creationOptions?.getEmbeddableAppContext?.(savedObjectId$.value);
      return {
        ...embeddableAppContext,
        currentAppId: embeddableAppContext?.currentAppId ?? DASHBOARD_APP_ID,
      };
    },
    isEmbeddedExternally: Boolean(creationOptions?.isEmbeddedExternally),
    isManaged,
    getSerializedState: () => ({
      attributes: getStateToSave(),
    }),
    setState,
    runInteractiveSave: (redirectTo?: DashboardRedirect) => {
      trackOverlayApi.clearOverlays();
      const previousDashboardId = savedObjectId$.value;

      const {
        description,
        tags,
        time_restore: timeRestore,
        project_routing_restore: projectRoutingRestore,
        title,
      } = settingsManager.api.getSettings();

      let resolve: ((results: { id: string } | undefined) => void) | undefined;
      const promise = new Promise<{ id: string } | undefined>((_resolve) => (resolve = _resolve));

      let latestChangeBySource: LatestChangeBySource = {};
      openSaveModal({
        description,
        isManaged,
        lastSavedId: savedObjectId$.value,
        serializeState: () => {
          latestChangeBySource = changeSourceTracker.getLatestChanges();
          return getStateToSave();
        },
        setTimeRestore: (newTimeRestore: boolean) =>
          settingsManager.api.setSettings({ time_restore: newTimeRestore }),
        setProjectRoutingRestore: (newProjectRoutingRestore: boolean) =>
          settingsManager.api.setSettings({
            project_routing_restore: newProjectRoutingRestore,
          }),
        tags,
        timeRestore,
        projectRoutingRestore,
        title,
        viewMode: viewModeManager.api.viewMode$.value,
        accessControl: accessControlManager.api.accessControl$.value,
        onSave: ({ id, redirectRequired, savedState }) => {
          const settings = settingsManager.api.getSettings();
          settingsManager.api.setSettings({
            ...settings,
            hide_panel_titles: settings.hide_panel_titles ?? false,
            description: savedState.description,
            tags: savedState.tags,
            title: savedState.title,
          });
          savedObjectId$.next(id);
          publishSave(
            { previousDashboardId, dashboardId: id, dashboardState: getState() },
            latestChangeBySource
          );
          if (redirectTo && redirectRequired) {
            redirectTo({
              id,
              editMode: true,
              useReplace: true,
              destination: 'dashboard',
            });
          }
          resolve?.({ id });
        },
        onClose: () => resolve?.(undefined),
      });

      return promise;
    },
    runQuickSave: async (options: { restored?: boolean } = {}) => {
      if (isManaged) return;
      let latestChangeBySource: LatestChangeBySource;
      let dashboardState: DashboardState;
      let previousDashboardId: string | undefined;
      try {
        latestChangeBySource = changeSourceTracker.getLatestChanges();
        dashboardState = getState();
        previousDashboardId = savedObjectId$.value;
      } catch (error) {
        coreServices.notifications.toasts.addDanger(
          generateDashboardNotSavedToast(settingsManager.api.title$.value ?? '', error.message)
        );
        return;
      }

      // do not update the saved object when restoring a dashboard, since this would result in duplicate change history entries
      const saveResult = options.restored
        ? undefined
        : await saveDashboard({
            dashboardState: getStateToSave(dashboardState),
            saveOptions: {},
            lastSavedId: savedObjectId$.value,
            accessMode: accessControlManager.api.accessControl$.value?.accessMode,
          });

      if (saveResult && 'error' in saveResult) return;

      publishSave(
        {
          previousDashboardId,
          dashboardId: saveResult?.id ?? previousDashboardId,
          dashboardState,
        },
        latestChangeBySource
      );
    },
    savedObjectId$,
    setFullScreenMode: (fullScreenMode: boolean) => fullScreenMode$.next(fullScreenMode),
    getSerializedStateForChild: (childId: string) =>
      layoutManager.internalApi.getSerializedStateForPanel(childId),
    setSavedObjectId: (id: string | undefined) => savedObjectId$.next(id),
    type: DASHBOARD_API_TYPE as 'dashboard',
    uuid: v4(),
    createdBy: readResult?.meta?.created_by,
    user,
    userActivity$,
    // TODO: accessControl$ and changeAccessMode should be moved to internalApi
    accessControl$: accessControlManager.api.accessControl$,
    changeAccessMode: accessControlManager.api.changeAccessMode,
    isAccessControlEnabled: Boolean(isAccessControlEnabled),
  } as Omit<DashboardApi, 'searchSessionId$'>;

  const internalApi: DashboardInternalApi = {
    ...historyManager.internalApi,
    ...layoutManager.internalApi,
    ...unifiedSearchManager.internalApi,
    ...unsavedChangesManager.internalApi,
    ...esqlVariablesManager.api,
    requiredChildIds$: filtersManager.internalApi.requiredChildIds$,
    dashboardContainerRef$,
    setDashboardContainerRef: (ref: HTMLElement | null) => dashboardContainerRef$.next(ref),
  };

  const searchSessionManager = initializeSearchSessionManager(
    creationOptions?.searchSessionSettings,
    incomingEmbeddables,
    dashboardApi,
    internalApi
  );

  return {
    api: {
      ...dashboardApi,
      ...searchSessionManager.api,
    } as DashboardApi,
    internalApi,
    cleanup: () => {
      trackOverlayApi.clearOverlays();
      dataLoadingManager.cleanup();
      dataViewsManager.cleanup();
      searchSessionManager.cleanup();
      unifiedSearchManager.cleanup();
      unsavedChangesManager.cleanup();
      onSave$.complete();
      layoutManager.cleanup();
      esqlVariablesManager.cleanup();
      timesliceManager.cleanup();
      projectRoutingManager?.cleanup();
      pauseFetchManager.cleanup();
      canCancelSubscription.unsubscribe();
      canCancel$.complete();
      trackPanel.cleanup();
      historyManager.cleanup();
      panelsToSave.cleanup();
    },
  };
}
