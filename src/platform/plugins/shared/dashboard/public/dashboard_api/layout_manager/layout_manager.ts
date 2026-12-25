/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import deepEqual from 'fast-deep-equal';
import { getSafe } from '@kbn/std';
import { cloneDeep, omit, pick } from 'lodash';
import {
  BehaviorSubject,
  combineLatest,
  combineLatestWith,
  debounceTime,
  distinctUntilChanged,
  map,
  merge,
  of,
  race,
  skip,
  skipWhile,
  Subscription,
  switchMap,
  take,
  tap,
  type Observable,
} from 'rxjs';
import { v4 } from 'uuid';

import { METRIC_TYPE } from '@kbn/analytics';
import { DEFAULT_PINNED_CONTROL_STATE } from '@kbn/controls-constants';
import type {
  PinnedControlLayoutState,
  PinnedControlLayoutState as PinnedPanelLayoutState,
} from '@kbn/controls-schemas';
import type { DefaultEmbeddableApi, EmbeddablePackageState } from '@kbn/embeddable-plugin/public';
import { PanelNotFoundError, PlacementStrategy } from '@kbn/embeddable-plugin/public';
import { i18n } from '@kbn/i18n';
import type { PanelPackage, SerializedTitles } from '@kbn/presentation-publishing';
import {
  apiHasLibraryTransforms,
  apiHasSerializableState,
  apiPublishesDataLoading,
  apiPublishesTitle,
  childrenLatestState$,
  childrenUnsavedChanges$,
  getTitle,
  logStateDiff,
  shouldLogStateDiff,
  UNSAVED_CHANGES_DEBOUNCE,
} from '@kbn/presentation-publishing';
import { asyncForEach } from '@kbn/std';
import type { MaybePromise } from '@kbn/utility-types';

import type { DashboardPanel } from '@kbn/as-code-dashboard-schema';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { DEFAULT_PANEL_HEIGHT, DEFAULT_PANEL_WIDTH } from '../../../common/constants';
import { dashboardClonePanelActionStrings } from '../../dashboard_actions/_dashboard_actions_strings';
import { getPanelAddedSuccessString } from '../../dashboard_app/_dashboard_app_strings';
import { placeClonePanel, runPanelPlacementStrategy } from '../../panel_placement';
import { getPlacementHints } from '../../panel_placement/get_placement_hints';
import { coreServices, usageCollectionService } from '../../services/kibana_services';
import { DASHBOARD_UI_METRIC_ID } from '../../utils/telemetry_constants';
import { reportPanelsRemoved } from '../telemetry/report_panels_removed';
import type { initializeTrackPanel } from '../track_panel';
import type { initializeViewModeManager } from '../view_mode_manager';
import {
  areLayoutsEqual,
  arePanelLayoutsEqual,
  arePinnedPanelLayoutsEqual,
} from '../../../common/dashboard_state/layout/are_layouts_equal';
import { deserializeLayout } from '../../../common/dashboard_state/layout/deserialize_layout';
import { initializeApplyingChildState } from './applying_child_state';
import { initializeGridLayout } from './grid_layout';
import {
  getLayoutBottomRow,
  groupPanelsInSection,
  reorderPinnedPanels,
  unpinPanelFromLayout,
} from './layout_utils';
import { getClonedPanelTitle } from './panel_titles';
import { serializeLayout } from './serialize_layout';
import {
  isDashboardLayoutPanel,
  type DashboardChildren,
  type DashboardLayout,
  type DashboardLayoutPanel,
  type DashboardPinnablePanel,
} from './types';

/** How long a new panel's dataLoading$ must stay falsy before that panel counts as done loading */
const PANEL_SETTLE_DEBOUNCE_MS = 300;

export function initializeLayoutManager(
  viewModeManager: ReturnType<typeof initializeViewModeManager>,
  initialPanels: DashboardState['panels'],
  initialPinnedPanels: DashboardState['pinned_panels'],
  trackPanel: ReturnType<typeof initializeTrackPanel>['api'],
  /** when `true`, the grid is replaced by an awaiting screen, so grid panels are not rendered */
  awaitingRequiredFilters$: Observable<boolean> = of(false)
) {
  // --------------------------------------------------------------------------------------
  // Set up panel state manager
  // --------------------------------------------------------------------------------------
  const { applyingChildState$, setApplyingChildStateWhile } = initializeApplyingChildState();
  const children$ = new BehaviorSubject<DashboardChildren>({});
  const { layout: initialLayout, childState: initialChildState } = deserializeLayout(
    initialPanels,
    initialPinnedPanels
  );
  let currentChildState = cloneDeep(initialChildState);

  const layout$ = new BehaviorSubject<DashboardLayout>(initialLayout); // layout is the source of truth for which panels are in the dashboard.
  const { gridLayout$, cleanup: cleanupGridLayout } = initializeGridLayout(layout$); // source of truth for rendering

  const latestChildrenState$ = childrenLatestState$(children$);
  const childrenChanges$ = childrenUnsavedChanges$(children$);
  const stateChangedSubscription = latestChildrenState$.subscribe((childrenState) => {
    for (const { uuid, latestState } of childrenState) {
      currentChildState[uuid] = latestState;
    }
  });

  /**
   * IDs of the children that will be rendered, i.e. pinned panels + grid panels (unless collapsed or awaiting filters)
   */
  const visibleChildren$ = combineLatest([layout$, awaitingRequiredFilters$]).pipe(
    map(([{ panels, pinnedPanels }, awaitingRequiredFilters]) => {
      const pinnedPanelIds = Object.keys(pinnedPanels); // always rendered
      const gridPanelIds = awaitingRequiredFilters
        ? [] // the grid is replaced by the awaiting screen
        : Object.keys(panels).filter((uuid) => !isSectionCollapsed(panels[uuid].grid.sectionId));
      return [...pinnedPanelIds, ...gridPanelIds];
    }),
    distinctUntilChanged<string[]>(deepEqual)
  );

  /** Publishes `true` while some rendered children's APIs haven't registered yet */
  const childApisPending$ = combineLatest([
    children$,
    visibleChildren$,
    viewModeManager.api.viewMode$,
  ]).pipe(
    map(([children, visibleChildren]) => visibleChildren.some((uuid) => !children[uuid])),
    distinctUntilChanged()
  );

  /**
   * The APIs of the rendered children. An API lingers in `children$` after its panel unmounts, but its
   * subscriptions are gone, so state it published while mounted (e.g. loading) would never be reset
   */
  const renderedChildren$ = combineLatest([children$, visibleChildren$]).pipe(
    map(([children, visibleChildren]) => pick(children, visibleChildren))
  );

  let lastSavedLayout = initialLayout;
  let lastSavedChildState = initialChildState;

  const resetLayout = (state: DashboardState) =>
    setApplyingChildStateWhile(async () => {
      const { layout: layoutToApply, childState: childStateToApply } = deserializeLayout(
        state.panels,
        state.pinned_panels
      );

      if (!areLayoutsEqual(layout$.getValue(), layoutToApply)) {
        layout$.next({ ...layoutToApply }); // triggers removeOrphanedChildrenSubscription to purge orphaned children
      }
      currentChildState = cloneDeep(childStateToApply);

      const setStatePromises: MaybePromise<void>[] = [];
      for (const [uuid, child] of Object.entries(children$.value)) {
        const nextChildState = cloneDeep(childStateToApply[uuid]); // prevent shallow copies from being mutated unexpectedly
        if (nextChildState && apiHasSerializableState(child)) {
          setStatePromises.push(child.applySerializedState(nextChildState));
        }
      }
      await Promise.all(setStatePromises);
    });

  /**
   * When panels are removed from the layout (e.g. a section with panels is deleted, layout is reset),
   * remove their APIs from children$.
   */
  const removeOrphanedChildrenSubscription = layout$.subscribe((layout) => {
    const currentChildren = children$.value;
    const removedUuids = Object.keys(currentChildren).filter(
      (uuid) => !layout.panels[uuid] && !layout.pinnedPanels[uuid]
    );
    if (removedUuids.length === 0) return;

    const updatedChildren = { ...currentChildren };
    for (const uuid of removedUuids) {
      delete updatedChildren[uuid];
      delete currentChildState[uuid];
    }
    children$.next(updatedChildren);
  });

  // --------------------------------------------------------------------------------------
  // Panel placement functions
  // --------------------------------------------------------------------------------------
  const placeNewPanel = async (
    uuid: string,
    panelPackage: PanelPackage,
    grid?: DashboardPanel['grid'],
    beside?: string
  ): Promise<DashboardLayout> => {
    const { panelType: type, serializedState } = panelPackage;
    if (grid) {
      return {
        ...layout$.value,
        panels: {
          ...layout$.value.panels,
          [uuid]: { grid, type },
        },
      };
    }
    const placementHints = await getPlacementHints(type, serializedState);
    const updatedLayout = runPanelPlacementStrategy(placementHints.strategy, {
      currentLayout: layout$.value,
      newPanel: {
        type,
        uuid,
        grid: {
          w: placementHints.width,
          h: placementHints.height,
        },
      },
      beside,
    });

    return updatedLayout;
  };

  // --------------------------------------------------------------------------------------
  // Track incoming panels until they are loaded
  // --------------------------------------------------------------------------------------
  /**
   * Panels added together stay pending until each one is no longer rendered, or its API is registered,
   * it has published its serialized state, and its data has stayed done loading. Undo history
   * waits so the whole addition, including that state, is recorded as one step.
   */
  const pendingPanelIds$ = new BehaviorSubject<ReadonlySet<string>>(new Set());
  const panelsSettling$ = pendingPanelIds$.pipe(
    map((ids) => ids.size > 0),
    distinctUntilChanged()
  );
  const settlingSubscriptions = new Subscription();

  const markPanelSettled = (uuid: string) => {
    if (!pendingPanelIds$.value.has(uuid)) return;
    const pendingIds = new Set(pendingPanelIds$.value);
    pendingIds.delete(uuid);
    pendingPanelIds$.next(pendingIds);
  };

  const waitForPanelsToSettle = (uuids: string[]) => {
    pendingPanelIds$.next(new Set([...pendingPanelIds$.value, ...uuids]));
    for (const uuid of uuids) {
      const panelReady$ = children$.pipe(
        skipWhile((children) => !children[uuid]),
        take(1),
        switchMap((children) => {
          const child = children[uuid];
          // The published state is what undo restores. Wait for it even when the panel never loads data.
          const stateReady$ = apiHasSerializableState(child)
            ? child.latestState$.pipe(take(1))
            : of(undefined);
          // A stable falsy value gives a panel time to start loading before the addition is snapshotted.
          const loadingDone$ = apiPublishesDataLoading(child)
            ? child.dataLoading$.pipe(
                debounceTime(PANEL_SETTLE_DEBOUNCE_MS),
                skipWhile(Boolean),
                take(1)
              )
            : of(undefined);
          return combineLatest([stateReady$, loadingDone$]).pipe(take(1));
        })
      );
      // A removed panel, or one that isn't rendered (awaiting required filters, collapsed section), never registers
      const panelNotRendered$ = visibleChildren$.pipe(
        skipWhile((visibleChildren) => visibleChildren.includes(uuid)),
        take(1)
      );
      settlingSubscriptions.add(
        race(panelReady$, panelNotRendered$).subscribe(() => {
          markPanelSettled(uuid);
        })
      );
    }
  };

  // --------------------------------------------------------------------------------------
  // Place incoming embeddables (used at init and for late arrivals on the same dashboard)
  // --------------------------------------------------------------------------------------
  const addIncomingEmbeddables = (embeddables?: EmbeddablePackageState[]) => {
    if (!embeddables?.length) return;
    const first = embeddables[0];
    if (!first.embeddableId) first.embeddableId = v4(); // give first panel an ID so we can place others around it
    const applyStateThunks: Array<() => MaybePromise<void>> = [];
    let anchorId: string | undefined;

    const addedPanelIds: string[] = [];
    for (const incomingEmbeddable of embeddables) {
      const { serializedState, size, type } = incomingEmbeddable;
      const uuid = incomingEmbeddable.embeddableId ?? v4();
      const existingPanel: DashboardLayoutPanel | undefined = layout$.value.panels[uuid];
      const existingPinnedPanel = layout$.value.pinnedPanels[uuid];

      const sameType = (existingPanel ?? existingPinnedPanel)?.type === type;
      const nextState = {
        ...(sameType && currentChildState[uuid] ? currentChildState[uuid] : {}),
        ...serializedState,
      };
      currentChildState[uuid] = nextState;

      // A mounted child doesn't re-read currentChildState.
      const child = children$.value[uuid];
      if (sameType && child && apiHasSerializableState(child)) {
        const stateToApply = cloneDeep(nextState);
        applyStateThunks.push(() => child.applySerializedState(stateToApply));
      }

      if (!existingPanel && existingPinnedPanel) {
        layout$.next({
          ...layout$.value,
          pinnedPanels: {
            ...layout$.value.pinnedPanels,
            [uuid]: { ...existingPinnedPanel, type },
          },
        });
        continue;
      }

      // Anchor on the first grid panel that lands, so nothing is placed beside or scrolled to a pinned control.
      anchorId ??= uuid;

      const updatedLayout = existingPanel
        ? {
            ...layout$.value,
            panels: {
              ...layout$.value.panels,
              [uuid]: { grid: existingPanel.grid, type },
            },
          }
        : runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
            currentLayout: layout$.value,
            newPanel: {
              uuid,
              type,
              grid: {
                w: size?.width ?? DEFAULT_PANEL_WIDTH,
                h: size?.height ?? DEFAULT_PANEL_HEIGHT,
              },
            },
            /**
             * We can assume that all panels being sent as a single package are related; so,
             * place them close together by grouping them around the first grid embeddable.
             */
            beside: uuid === anchorId ? undefined : anchorId,
          });

      layout$.next(updatedLayout);
      addedPanelIds.push(uuid);
    }
    waitForPanelsToSettle(addedPanelIds);

    if (applyStateThunks.length) {
      void setApplyingChildStateWhile(() =>
        Promise.allSettled(applyStateThunks.map(async (applyState) => applyState()))
      );
    }

    if (anchorId) {
      trackPanel.setScrollToPanelId(anchorId);
      trackPanel.setHighlightPanelId(anchorId);
    }
  };

  // --------------------------------------------------------------------------------------
  // API definition
  // --------------------------------------------------------------------------------------
  function getDashboardPanelFromId(panelId: string) {
    const childLayout =
      getSafe(layout$.value.panels, panelId) ?? getSafe(layout$.value.pinnedPanels, panelId);
    const childApi = children$.value[panelId];
    if (!childApi || !childLayout) throw new PanelNotFoundError();
    const isPinned = !('grid' in childLayout);
    return {
      type: childLayout.type,
      grid: !isPinned ? childLayout.grid : null,
      serializedState: apiHasSerializableState(childApi) ? childApi.serializeState() : {},
    };
  }

  async function getPanelTitles(): Promise<string[]> {
    const titles: string[] = [];
    await asyncForEach(Object.keys(layout$.value.panels), async (id) => {
      const childApi = await getChildApi(id);
      const title = apiPublishesTitle(childApi) ? getTitle(childApi) : '';
      if (title) titles.push(title);
    });
    return titles;
  }

  const createPanel = (panelPackage: PanelPackage) => {
    const { serializedState, maybePanelId } = panelPackage;
    const uuid = maybePanelId ?? v4();

    if (serializedState) currentChildState[uuid] = serializedState;

    return uuid;
  };

  const addNewPanel = async <ApiType>(
    panelPackage: PanelPackage,
    options?: {
      displaySuccessMessage?: boolean;
      scrollToPanel?: boolean;
      beside?: string;
    },
    grid?: DashboardPanel['grid']
  ) => {
    const uuid = createPanel(panelPackage);
    const { serializedState, panelType } = panelPackage;
    usageCollectionService?.reportUiCounter(DASHBOARD_UI_METRIC_ID, METRIC_TYPE.CLICK, panelType);

    layout$.next(await placeNewPanel(uuid, panelPackage, grid, options?.beside));

    const { scrollToPanel, displaySuccessMessage } = {
      scrollToPanel: true,
      displaySuccessMessage: false,
      ...options,
    };
    if (displaySuccessMessage) {
      const title = (serializedState as SerializedTitles)?.title;
      coreServices.notifications.toasts.addSuccess({
        title: getPanelAddedSuccessString(title),
        'data-test-subj': 'addEmbeddableToDashboardSuccess',
      });
    }
    if (scrollToPanel) {
      trackPanel.setScrollToPanelId(uuid);
    }
    trackPanel.setHighlightPanelId(uuid);
    return (await getChildApi(uuid)) as ApiType;
  };

  const applyPanelRemoval = (uuids: string[], reorder: boolean = true): string[] => {
    const currentLayout = layout$.value;
    const gridPanelIds = uuids.filter((uuid) => Boolean(currentLayout.panels[uuid]));
    const pinnedPanelIds = uuids.filter((uuid) => Boolean(currentLayout.pinnedPanels[uuid]));
    if (!gridPanelIds.length && !pinnedPanelIds.length) return [];

    const removedPanelTypes = [
      ...gridPanelIds.map((uuid) => currentLayout.panels[uuid].type),
      ...pinnedPanelIds.map((uuid) => currentLayout.pinnedPanels[uuid].type),
    ];

    // Panels whose API never registered (e.g. in a collapsed section) are not in children$, so
    // removeOrphanedChildrenSubscription would not clear their state
    [...gridPanelIds, ...pinnedPanelIds].forEach((uuid) => delete currentChildState[uuid]);

    // removeOrphanedChildrenSubscription drops the removed panels from children$
    layout$.next({
      ...currentLayout,
      panels: gridPanelIds.length ? omit(currentLayout.panels, gridPanelIds) : currentLayout.panels,
      pinnedPanels: pinnedPanelIds.length
        ? reorder
          ? reorderPinnedPanels(omit(currentLayout.pinnedPanels, pinnedPanelIds))
          : omit(currentLayout.pinnedPanels, pinnedPanelIds)
        : currentLayout.pinnedPanels,
    });

    return removedPanelTypes;
  };

  // Removes grid and pinned panels in a single layout update, so subscribers never see a partial removal
  const removePanels = (uuids: string[]) => {
    const removedPanelTypes = applyPanelRemoval(uuids);
    if (removedPanelTypes.length) reportPanelsRemoved(removedPanelTypes);
  };

  const removePanel = (uuid: string) => removePanels([uuid]);

  const replacePanel = (idToRemove: string, panelPackage: PanelPackage) =>
    setApplyingChildStateWhile(async () => {
      const existingGridData = layout$.value.panels[idToRemove]?.grid;
      const existingPinnedPanelData = layout$.value.pinnedPanels[idToRemove];
      if (!existingGridData && !existingPinnedPanelData) throw new PanelNotFoundError();

      // don't renumber the pinned panels, so the replacement can take the removed panel's `order`
      applyPanelRemoval([idToRemove], false);
      if (existingGridData) {
        const newPanel = await addNewPanel<DefaultEmbeddableApi>(
          panelPackage,
          { displaySuccessMessage: false },
          existingGridData
        );
        return newPanel.uuid;
      } else {
        const prevLayoutState = pick(existingPinnedPanelData, 'grow', 'width', 'order');
        const newPanel = await addPinnedPanel(panelPackage, prevLayoutState);
        return newPanel.uuid;
      }
    });

  const duplicatePanel = async (uuidToDuplicate: string) => {
    const layoutItemToDuplicate = layout$.value.panels[uuidToDuplicate];
    const apiToDuplicate = children$.value[uuidToDuplicate];
    if (!apiToDuplicate || !layoutItemToDuplicate) throw new PanelNotFoundError();

    const allTitles = await getPanelTitles();
    const lastTitle = apiPublishesTitle(apiToDuplicate) ? (getTitle(apiToDuplicate) ?? '') : '';
    const newTitle = getClonedPanelTitle(allTitles, lastTitle);

    const uuidOfDuplicate = v4();
    const serializedState = apiHasLibraryTransforms(apiToDuplicate)
      ? apiToDuplicate.getSerializedStateByValue()
      : apiToDuplicate.serializeState();
    (serializedState as SerializedTitles).title = newTitle;

    currentChildState[uuidOfDuplicate] = serializedState;

    const updatedLayout = placeClonePanel({
      currentLayout: layout$.value,
      newPanel: {
        uuid: uuidOfDuplicate,
        type: layoutItemToDuplicate.type,
        grid: {
          w: layoutItemToDuplicate.grid.w,
          h: layoutItemToDuplicate.grid.h,
          sectionId: layoutItemToDuplicate.grid.sectionId,
        },
      },
      placeBesideId: uuidToDuplicate,
    });
    layout$.next(updatedLayout);

    coreServices.notifications.toasts.addSuccess({
      title: dashboardClonePanelActionStrings.getSuccessMessage(),
      'data-test-subj': 'addObjectToContainerSuccess',
    });
    trackPanel.setScrollToPanelId(uuidOfDuplicate);
    trackPanel.setHighlightPanelId(uuidOfDuplicate);
  };

  const pinPanel = (uuid: string, panelToPin: DashboardPinnablePanel) => {
    // add control panel to the end of the pinned panels
    const newPinnedPanels = { ...layout$.getValue().pinnedPanels };

    newPinnedPanels[uuid] = {
      type: panelToPin.type as PinnedControlLayoutState['type'],
      order: panelToPin.order ?? Object.keys(newPinnedPanels).length,
      width: panelToPin.width ?? DEFAULT_PINNED_CONTROL_STATE.width,
      grow: panelToPin.grow ?? DEFAULT_PINNED_CONTROL_STATE.grow,
    };
    const newPanels = { ...layout$.getValue().panels };
    delete newPanels[uuid];

    // update the layout with the control panel removed and added as a pinned control
    layout$.next({ ...layout$.getValue(), panels: newPanels, pinnedPanels: newPinnedPanels });
  };

  const addPinnedPanel = async (
    panelPackage: PanelPackage,
    prevLayoutState?: Partial<PinnedControlLayoutState>
  ) => {
    const { serializedState } = panelPackage;
    const { grow, width, ...panelState } =
      (serializedState as PinnedControlLayoutState) ?? DEFAULT_PINNED_CONTROL_STATE;
    const newPanelUuid = createPanel({ ...panelPackage, serializedState: panelState });
    const layoutState = {
      ...(serializedState ? { grow, width } : {}),
      ...prevLayoutState,
    };
    const panelToPin = {
      type: panelPackage.panelType,
      ...layoutState,
    };
    pinPanel(newPanelUuid, panelToPin);
    return (await getChildApi(newPanelUuid)) ?? { uuid: newPanelUuid };
  };

  const getChildApi = async (uuid: string): Promise<DefaultEmbeddableApi | undefined> => {
    const { panels, pinnedPanels } = layout$.value;
    // Typescript erroneously believes panels[uuid] cannot be undefined, so we need to add these Object.hasOwn
    // checks to get the type signature of panelLayout to be correct
    const panelLayout = Object.hasOwn(panels, uuid)
      ? panels[uuid]
      : Object.hasOwn(pinnedPanels, uuid)
        ? pinnedPanels[uuid]
        : undefined;
    if (!panelLayout) throw new PanelNotFoundError();
    if (children$.value[uuid]) return children$.value[uuid];

    // if the panel is in a collapsed section and has never been built, then childApi will be undefined
    if (isDashboardLayoutPanel(panelLayout) && isSectionCollapsed(panelLayout.grid.sectionId)) {
      return undefined;
    }

    return new Promise((resolve) => {
      const subscription = merge(children$, layout$).subscribe(() => {
        if (children$.value[uuid]) {
          subscription.unsubscribe();
          resolve(children$.value[uuid]);
        }

        // If we hit this, the panel was removed before the embeddable finished loading.
        if (!Object.hasOwn(panels, uuid) && !Object.hasOwn(pinnedPanels, uuid)) {
          subscription.unsubscribe();
          resolve(undefined);
        }
      });
    });
  };

  function isSectionCollapsed(sectionId?: string): boolean {
    const { sections } = layout$.getValue();
    return Boolean(sectionId && sections[sectionId].collapsed);
  }

  return {
    internalApi: {
      anyStateChange$: merge(
        layout$.pipe(skip(1)),
        latestChildrenState$.pipe(debounceTime(UNSAVED_CHANGES_DEBOUNCE))
      ).pipe(
        debounceTime(0), // batch state + layout updates
        map(() => undefined)
      ),
      applyingChildState$,
      getSerializedStateForPanel: (panelId: string) => currentChildState[panelId],
      getLastSavedStateForPanel: (panelId: string) => lastSavedChildState[panelId],
      gridLayout$,
      visibleChildren$,
      renderedChildren$,
      childApisPending$,
      panelsSettling$,
      reset: resetLayout,
      serializeLayout: () => serializeLayout(layout$.value, currentChildState),

      startComparing: (
        lastSavedState$: BehaviorSubject<DashboardState>
      ): Observable<{
        panels?: DashboardState['panels'];
        pinned_panels?: DashboardState['pinned_panels'];
      }> => {
        return combineLatest([layout$, childrenChanges$]).pipe(
          debounceTime(100),
          combineLatestWith(
            lastSavedState$.pipe(
              map((lastSaved) => deserializeLayout(lastSaved.panels, lastSaved.pinned_panels)),
              tap(({ layout, childState }) => {
                lastSavedChildState = childState;
                lastSavedLayout = layout;
              })
            )
          ),
          map(([[currentLayout, childrenChanges]]) => {
            const hasPanelChanges =
              childrenChanges.some(
                (childChanges) =>
                  childChanges.hasUnsavedChanges && childChanges.uuid in currentLayout.panels
              ) || !arePanelLayoutsEqual(lastSavedLayout, currentLayout);
            const hasPinnedPanelChanges =
              childrenChanges.some(
                (childChanges) =>
                  childChanges.hasUnsavedChanges && childChanges.uuid in currentLayout.pinnedPanels
              ) || !arePinnedPanelLayoutsEqual(lastSavedLayout, currentLayout);

            if (!hasPanelChanges && !hasPinnedPanelChanges) {
              return {};
            }

            const { pinned_panels, panels } = serializeLayout(currentLayout, currentChildState);
            if (shouldLogStateDiff()) {
              const { pinned_panels: oldPinnedPanels, panels: oldPanels } = serializeLayout(
                lastSavedLayout,
                lastSavedChildState
              );
              if (hasPanelChanges) {
                logStateDiff('dashboard panels', oldPanels, panels);
              }
              if (hasPinnedPanelChanges) {
                logStateDiff('dashboard pinned panels', oldPinnedPanels, pinned_panels);
              }
            }

            return {
              ...(hasPanelChanges ? { panels } : {}),
              ...(hasPinnedPanelChanges ? { pinned_panels } : {}),
            };
          })
        );
      },

      isSectionCollapsed,
    },
    api: {
      layout$,
      getLayout: (id: string) => {
        const layout = layout$.getValue();
        return layout.panels[id] ?? layout.pinnedPanels[id];
      },
      setLayout: (id: string, newLayout: DashboardLayoutPanel | PinnedPanelLayoutState) => {
        const layout = { ...layout$.getValue() };
        if (layout.panels[id] && 'grid' in newLayout) {
          layout.panels[id] = newLayout;
        } else if (layout.pinnedPanels[id] && 'width' in newLayout) {
          layout.pinnedPanels[id] = newLayout;
        }
        layout$.next(layout);
      },
      registerChildApi: (api: DefaultEmbeddableApi) => {
        children$.next({
          ...children$.value,
          [api.uuid]: api,
        });
      },

      /** Panels */
      children$,
      getChildApi,
      addNewPanel,
      addIncomingEmbeddables,
      removePanel: (panelId: string) => removePanel(panelId),
      removePanels: (panelIds: string[]) => removePanels(panelIds),
      replacePanel,
      duplicatePanel,
      getDashboardPanelFromId,
      getPanelCount: () => Object.keys(layout$.value.panels).length,
      canRemovePanels: () => trackPanel.expandedPanelId$.value === undefined,

      /** Pinned panels (only controls can currently be pinned) */
      panelIsPinned: (uuid: string) => {
        return Object.keys(layout$.getValue().pinnedPanels).includes(uuid);
      },
      unpinPanel: (uuid: string) => {
        const updatedLayout = unpinPanelFromLayout(layout$.getValue(), uuid);
        if (updatedLayout) layout$.next(updatedLayout);
      },
      pinPanel: (uuid: string) => {
        const controlToPin = layout$.getValue().panels[uuid];
        if (!controlToPin) return;

        pinPanel(uuid, controlToPin);
      },
      addPinnedPanel,

      /** Sections */
      addNewSection: () => {
        const currentLayout = layout$.getValue();
        layout$.next({
          ...currentLayout,
          sections: {
            ...currentLayout.sections,
            [v4()]: {
              grid: { y: getLayoutBottomRow(currentLayout) },
              title: getDefaultSectionTitle(),
              collapsed: false,
            },
          },
        });
        trackPanel.scrollToBottom$.next();
      },
      groupPanelsInSection: (panelIds: string[]) => {
        const updatedLayout = groupPanelsInSection(layout$.getValue(), panelIds, {
          id: v4(),
          title: getDefaultSectionTitle(),
        });
        if (!updatedLayout) return;
        layout$.next(updatedLayout);
        trackPanel.scrollToBottom$.next();
      },
      getPanelSection: (uuid: string) => {
        return layout$.getValue().panels[uuid]?.grid?.sectionId;
      },
      panelSection$: (uuid: string) => {
        return layout$.pipe(
          // pinned panels and panels in global section are treated identically; i.e. their section is `undefined`
          map((layout) => layout.panels[uuid]?.grid?.sectionId),
          distinctUntilChanged() // only trigger re-fetch when section changes
        );
      },
    },
    cleanup: () => {
      stateChangedSubscription.unsubscribe();
      cleanupGridLayout();
      removeOrphanedChildrenSubscription.unsubscribe();
      settlingSubscriptions.unsubscribe();
    },
  };
}

const getDefaultSectionTitle = () =>
  i18n.translate('dashboard.defaultSectionTitle', {
    defaultMessage: 'New collapsible section',
  });
