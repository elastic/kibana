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
import {
  DASHBOARD_PANELS_UNSAVED_ID,
  getReplayCacheAssetId,
} from '../../services/dashboard_backup_service';
import { dataService } from '../../services/kibana_services';
import type { DashboardApi, DashboardCreationOptions, DashboardInternalApi } from '../types';
import type { InitialSearchSession } from './get_initial_search_session';
import { getInitialSearchSession } from './get_initial_search_session';
import { getReplayCacheContextKey } from './get_replay_cache_context_key';
import { startDashboardSearchSessionIntegration } from './start_dashboard_search_session_integration';

const isSameTimeRange = (left: TimeRange, right: TimeRange) =>
  left.from === right.from && left.to === right.to;

export function initializeSearchSessionManager(
  searchSessionSettings: DashboardCreationOptions['searchSessionSettings'],
  incomingEmbeddables: EmbeddablePackageState[] | undefined,
  dashboardApi: Omit<
    DashboardApi,
    'searchSessionId$' | 'replayCacheLastFetched$' | 'resolvedTimeRange$' | 'resolveTimeRange'
  >,
  dashboardInternalApi: DashboardInternalApi,
  skipReplay = false
) {
  const searchSessionId$ = new BehaviorSubject<string | undefined>(undefined);
  const replayCacheLastFetched$ = new BehaviorSubject<string | undefined>(undefined);
  // The range the session's requests are built from. Panels fetch with it instead of `timeRange$`.
  const resolvedTimeRange$ = new BehaviorSubject<TimeRange | undefined>(undefined);
  const searchSessionGenerationInProgress$ = new BehaviorSubject<boolean>(false);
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

  const unregisterSearchSession = () => replayCache.delete(getAssetId());

  // Restored background searches are never replayed, so the registration goes away.
  const restoreSearchSession = (sessionId: string) => {
    session.restore(sessionId);
    unregisterSearchSession();
    replayCacheLastFetched$.next(undefined);
    publishCurrentTimeRange();
  };

  // Continues the sessions of panels returning from an editor.
  const continueIncomingSessions = () => {
    for (const { searchSessionId } of incomingEmbeddables ?? []) {
      if (searchSessionId && !session.isCurrentSession(searchSessionId)) {
        session.continue(searchSessionId);
      }
    }

    return incomingEmbeddables?.length ? session.getSessionId() : undefined;
  };

  // Applies the decision to the session and the replay cache.
  const applyInitialSearchSession = (initialSearchSession: InitialSearchSession) => {
    if (initialSearchSession.type === 'start') {
      return startSearchSession();
    }

    const { sessionId } = initialSearchSession;
    switch (initialSearchSession.type) {
      case 'restore':
        restoreSearchSession(sessionId);
        break;
      case 'replay':
        if (!session.isCurrentSession(sessionId)) {
          session.continue(sessionId);
        }
        setResolvedTimeRange(initialSearchSession.timeRange);
        replayCacheLastFetched$.next(initialSearchSession.lastFetched);
        break;
      case 'replayEditorSession':
        setResolvedTimeRange(initialSearchSession.timeRange);
        replayCacheLastFetched$.next(initialSearchSession.lastFetched);
        break;
      case 'registerEditorSession':
        registerSearchSession(sessionId);
        break;
      case 'unregisterEditorSession':
        unregisterSearchSession();
        publishCurrentTimeRange();
        break;
      case 'keepEditorSession':
        publishCurrentTimeRange();
        break;
    }

    return sessionId;
  };

  // A dashboard never saved and without unsaved changes.
  const isNewDraft = () =>
    dashboardApi.savedObjectId$.value === undefined &&
    getDashboardBackupService().getState(DASHBOARD_PANELS_UNSAVED_ID) === undefined;

  // Decides and applies the initial session; lookups run only when the decision needs them.
  const getInitialSearchSessionId = (sessionIdToRestore?: string) => {
    const continuedSessionId = sessionIdToRestore ? undefined : continueIncomingSessions();

    const initialSearchSession = getInitialSearchSession({
      sessionIdToRestore,
      continuedSessionId,
      skipReplay,
      isNewDraft,
      isRestore: () => session.isRestore(),
      getReplay: () => replayCache.get(getAssetId(), getContextKey()),
      isStoredSession: (sessionId) => Boolean(session.getSearchOptions(sessionId)?.isStored),
    });

    return applyInitialSearchSession(initialSearchSession);
  };

  let stopSearchSessionIntegration: (() => void) | undefined;
  let timeRangeSubscription: Subscription | undefined;
  let requestSearchSessionId: (() => Promise<string | undefined>) | undefined;
  if (searchSessionSettings) {
    const api = {
      ...dashboardApi,
      searchSessionId$,
      replayCacheLastFetched$,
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

    searchSessionId$.next(getInitialSearchSessionId(searchSessionSettings.sessionIdToRestore));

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
      replayCacheLastFetched$,
      resolvedTimeRange$,
      resolveTimeRange,
      requestSearchSessionId,
      asyncResetToLastSavedState: async () => {
        unregisterSearchSession();
        await dashboardApi.asyncResetToLastSavedState();
      },
      cancelAllRequests: () => {
        unregisterSearchSession();
        dashboardApi.cancelAllRequests();
      },
    },
    cleanup: () => {
      timeRangeSubscription?.unsubscribe();
      stopSearchSessionIntegration?.();
    },
  };
}
