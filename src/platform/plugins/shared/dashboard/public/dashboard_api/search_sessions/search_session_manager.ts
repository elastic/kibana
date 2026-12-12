/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, type Subscription } from 'rxjs';

import { getAbsoluteTimeRange } from '@kbn/data-plugin/common';
import type { EmbeddablePackageState } from '@kbn/embeddable-plugin/public';
import type { TimeRange } from '@kbn/es-query';

import { getDashboardBackupService } from '../../services/dashboard_api_services';
import { DASHBOARD_PANELS_UNSAVED_ID } from '../../services/dashboard_backup_service';
import { dataService } from '../../services/kibana_services';
import type { DashboardApi, DashboardCreationOptions, DashboardInternalApi } from '../types';
import { getReplayCacheAssetId } from './get_replay_cache_asset_id';
import { getReplayCacheContextKey } from './get_replay_cache_context_key';
import { startDashboardSearchSessionIntegration } from './start_dashboard_search_session_integration';

const isSameTimeRange = (left: TimeRange, right: TimeRange) =>
  left.from === right.from && left.to === right.to;

export function initializeSearchSessionManager(
  searchSessionSettings: DashboardCreationOptions['searchSessionSettings'],
  incomingEmbeddables: EmbeddablePackageState[] | undefined,
  dashboardApi: Omit<DashboardApi, 'searchSessionId$' | 'resolvedTimeRange$' | 'resolveTimeRange'>,
  dashboardInternalApi: DashboardInternalApi,
  skipReplay = false
) {
  const searchSessionId$ = new BehaviorSubject<string | undefined>(undefined);
  // The range the session's requests are built from. Panels fetch with it instead of `timeRange$`.
  const resolvedTimeRange$ = new BehaviorSubject<TimeRange | undefined>(undefined);
  const searchSessionGenerationInProgress$ = new BehaviorSubject<boolean>(false);
  const { replayCacheLastFetched$ } = dashboardInternalApi;
  const { replayCache, search, query } = dataService;
  const { session } = search;
  const { timefilter } = query.timefilter;

  const getAssetId = () => getReplayCacheAssetId(dashboardApi.savedObjectId$.value);

  const getContextKey = () =>
    getReplayCacheContextKey({
      timeRange: dashboardApi.timeRange$.value,
      pinnedFilters: query.filterManager.getGlobalFilters(),
      projectRouting: dashboardApi.projectRouting$?.value,
    });

  const getCurrentTimeRange = () => dashboardApi.timeRange$.value ?? timefilter.getTime();

  // Resolves against the reference time of the current session.
  const resolveTimeRange = (timeRange: TimeRange) =>
    getAbsoluteTimeRange(timeRange, { forceNow: dataService.nowProvider.get() });

  // The time picker selection the published range was resolved for.
  let resolvedFor: TimeRange | undefined;

  const setResolvedTimeRange = (timeRange: TimeRange) => {
    resolvedFor = getCurrentTimeRange();
    resolvedTimeRange$.next(timeRange);
  };

  // For sessions without a replay cache entry, which have no cached range to publish.
  const publishCurrentTimeRange = () =>
    setResolvedTimeRange(resolveTimeRange(getCurrentTimeRange()));

  // Registers a session with the range it loads with, so the next visit can replay it.
  const registerSearchSession = (sessionId: string) => {
    const timeRange = { ...resolveTimeRange(getCurrentTimeRange()), mode: 'absolute' as const };

    replayCache.set(getAssetId(), {
      sessionId,
      timeRange,
      contextKey: getContextKey(),
    });

    setResolvedTimeRange(timeRange);
  };

  // Starts a new session and registers it, so the next visit can replay it.
  const startSearchSession = () => {
    const sessionId = session.start();
    replayCacheLastFetched$.next(undefined);
    registerSearchSession(sessionId);

    return sessionId;
  };

  const restoreSearchSession = (sessionId: string) => {
    session.restore(sessionId);
    // Restored background searches are never replayed, so the registration goes away.
    replayCache.delete(getAssetId());
    replayCacheLastFetched$.next(undefined);
    publishCurrentTimeRange();
  };

  let stopSearchSessionIntegration: (() => void) | undefined;
  let timeRangeSubscription: Subscription | undefined;
  let requestSearchSessionId: (() => Promise<string | undefined>) | undefined;
  if (searchSessionSettings) {
    const api = {
      ...dashboardApi,
      searchSessionId$,
      resolvedTimeRange$,
      resolveTimeRange,
    };
    stopSearchSessionIntegration = startDashboardSearchSessionIntegration(
      api,
      dashboardInternalApi,
      searchSessionSettings,
      (searchSessionId: string) => searchSessionId$.next(searchSessionId),
      searchSessionGenerationInProgress$,
      startSearchSession,
      restoreSearchSession
    );

    const isNewDraft =
      dashboardApi.savedObjectId$.value === undefined &&
      getDashboardBackupService().getState(DASHBOARD_PANELS_UNSAVED_ID) === undefined;

    const replay = replayCache.get(getAssetId(), getContextKey());

    const incomingSessionId = incomingEmbeddables?.find(
      ({ searchSessionId }) => searchSessionId
    )?.searchSessionId;

    let initialSearchSessionId: string;

    if (incomingSessionId) {
      // here we have received a session ID when navigating back from a full-page
      // editor app for a panel
      if (!session.isCurrentSession(incomingSessionId)) {
        session.continue(incomingSessionId);
      }
      // The editor may have started a new session. Panels will now fetch under this session on return,
      // so the replay cache entry needs to be updated to match this new session.
      // If it is the registered one, this is a replay, so panels use its cached range.
      const isRegistered = replay.hit && replay.sessionId === incomingSessionId;
      if (isRegistered) {
        setResolvedTimeRange(replay.timeRange);
        replayCacheLastFetched$.next(replay.lastFetched);
      } else {
        registerSearchSession(incomingSessionId);
      }
      initialSearchSessionId = incomingSessionId;
    } else if (searchSessionSettings.sessionIdToRestore) {
      // here we restore a background search
      restoreSearchSession(searchSessionSettings.sessionIdToRestore);
      initialSearchSessionId = searchSessionSettings.sessionIdToRestore;
    } else if (replay.hit && !skipReplay && !isNewDraft) {
      // Here we are returning to a previously loaded dashboard and the replay cache
      // remembers the search session that was used to load this dashboard previously.
      // Continuing it and using the cached time range makes it so panels will hit the
      // client-side response cache. This is the main replay case.
      session.continue(replay.sessionId);
      setResolvedTimeRange(replay.timeRange);
      replayCacheLastFetched$.next(replay.lastFetched);
      initialSearchSessionId = replay.sessionId;
    } else {
      // here we are either on a new draft or skipping replay for another reason, so we start a fresh session
      initialSearchSessionId = startSearchSession();
    }

    searchSessionId$.next(initialSearchSessionId);

    // A session only starts when fetch is not paused, so a time picker change made while it is
    // paused would otherwise leave the published range on the previous selection.
    timeRangeSubscription = dashboardApi.timeRange$.subscribe(() => {
      if (!resolvedFor || isSameTimeRange(getCurrentTimeRange(), resolvedFor)) return;
      publishCurrentTimeRange();
    });

    // `requestSearchSessionId` should be used when you need to ensure that you have the up-to-date search session ID
    requestSearchSessionId = async () => {
      if (!searchSessionGenerationInProgress$.getValue()) return searchSessionId$.getValue();
      return new Promise((resolve) => {
        const subscription = searchSessionGenerationInProgress$.subscribe((inProgress) => {
          if (!inProgress) {
            resolve(searchSessionId$.getValue());
            subscription.unsubscribe();
          }
        });
      });
    };
  }
  return {
    api: {
      searchSessionId$,
      resolvedTimeRange$,
      resolveTimeRange,
      requestSearchSessionId,
    },
    internalApi: {
      // Removes the replay cache entry so a cancelled load's partial results are not replayed.
      clearReplayCache: () => replayCache.delete(getAssetId()),
    },
    cleanup: () => {
      timeRangeSubscription?.unsubscribe();
      stopSearchSessionIntegration?.();
    },
  };
}
