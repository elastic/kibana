/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useMemo } from 'react';
import { isEqual, omit } from 'lodash';
import { isOfAggregateQueryType } from '@kbn/es-query';
import {
  reportStepPreviewEvent,
  type StepPreviewHost,
  type StepPreviewRequest,
} from '@kbn/esql-browser';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import {
  closeStepPreview,
  findLastStepWithRows,
  runStepPreview,
  type StepPreviewContext,
} from '../../data_fetching/fetch_step_preview';
import { useIsEsqlMode } from '../../hooks/use_is_esql_mode';
import {
  internalStateActions,
  selectTab,
  selectTabRuntimeState,
  useAppStateSelector,
  useCurrentTabRuntimeState,
  useCurrentTabSelector,
  useInternalStateDispatch,
  useInternalStateGetState,
  useRuntimeStateManager,
} from '../../state_management/redux';
import type { TabState } from '../../state_management/redux';
import { getLiveQuery } from '../../utils/get_live_query';

const getContext = ({
  globalState,
  dataRequestParams,
  esqlVariables,
  appState,
}: Pick<
  TabState,
  'globalState' | 'dataRequestParams' | 'esqlVariables' | 'appState'
>): StepPreviewContext => ({
  timeRange: globalState.timeRange,
  timeRangeAbsolute: dataRequestParams.timeRangeAbsolute,
  esqlVariables,
  esqlApproximation: appState.esqlApproximation ?? false,
});

/** The step preview of the current tab, or nothing when none is open. */
export const useCurrentStepPreview = () => {
  const isEsqlMode = useIsEsqlMode();
  const preview = useCurrentTabRuntimeState((tab) => tab.stepPreview$);
  return isEsqlMode ? preview : undefined;
};

/** Opens, moves and closes the step preview of the current tab. */
export const useStepPreviewActions = () => {
  const services = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const getState = useInternalStateGetState();
  const runtimeStateManager = useRuntimeStateManager();
  const tabId = useCurrentTabSelector((tab) => tab.id);
  const { analytics } = services;

  const getDependencies = useCallback(() => {
    const { scopedProfilesManager$ } = selectTabRuntimeState(runtimeStateManager, tabId);
    return {
      services,
      scopedProfilesManager: scopedProfilesManager$.getValue(),
      context: getContext(selectTab(getState(), tabId)),
    };
  }, [getState, runtimeStateManager, services, tabId]);

  const openPreview = useCallback(
    (request: StepPreviewRequest) => {
      const { stepPreview$ } = selectTabRuntimeState(runtimeStateManager, tabId);
      void runStepPreview({ request, stepPreview$, ...getDependencies() });
    },
    [getDependencies, runtimeStateManager, tabId]
  );

  const closePreview = useCallback(() => {
    closeStepPreview(selectTabRuntimeState(runtimeStateManager, tabId).stepPreview$);
  }, [runtimeStateManager, tabId]);

  const goToStep = useCallback(
    (request: StepPreviewRequest, activeIndex: number) => {
      reportStepPreviewEvent(analytics, {
        action: 'navigated',
        stepIndex: activeIndex,
        stepCount: request.steps.length,
      });
      openPreview({ ...request, activeIndex });
    },
    [analytics, openPreview]
  );

  const continueInNewTab = useCallback(
    ({ steps, activeIndex }: StepPreviewRequest) => {
      const { name, query } = steps[activeIndex];
      reportStepPreviewEvent(analytics, {
        action: 'continued_in_new_tab',
        stepIndex: activeIndex,
        stepCount: steps.length,
      });
      void dispatch(
        internalStateActions.openInNewTab({
          tabLabel: name,
          appState: { query: { esql: query } },
        })
      );
    },
    [analytics, dispatch]
  );

  const openLastStepWithRows = useCallback(
    async ({ query, steps }: Omit<StepPreviewRequest, 'activeIndex'>, abortSignal: AbortSignal) => {
      const activeIndex = await findLastStepWithRows({ steps, abortSignal, ...getDependencies() });
      if (abortSignal.aborted) {
        return;
      }
      reportStepPreviewEvent(analytics, {
        action: 'opened',
        trigger: 'no_results',
        stepIndex: activeIndex,
        stepCount: steps.length,
      });
      openPreview({ query, steps, activeIndex });
    },
    [analytics, getDependencies, openPreview]
  );

  return { openPreview, closePreview, goToStep, continueInNewTab, openLastStepWithRows };
};

/** What the ES|QL editor needs to open previews and to highlight the open one. */
export const useStepPreviewHost = (): StepPreviewHost => {
  const preview = useCurrentStepPreview();
  const { openPreview } = useStepPreviewActions();
  const query = preview?.request.query;
  const index = preview?.request.activeIndex;

  return useMemo(
    () => ({
      onPreview: openPreview,
      active: query !== undefined && index !== undefined ? { query, index } : undefined,
    }),
    [openPreview, query, index]
  );
};

/** Whether the tab would now run something else than what the preview ran. */
export const useIsStepPreviewOutOfDate = (
  request: StepPreviewRequest,
  context: StepPreviewContext
): boolean => {
  const query = useAppStateSelector((state) => state.query);
  const draft = useCurrentTabSelector((tab) => tab.uiState.searchDraft);
  // The absolute time range moves on with every refresh, which does not change what was asked for.
  const currentContext = useCurrentTabSelector(
    (tab) => omit(getContext(tab), 'timeRangeAbsolute'),
    isEqual
  );
  const liveQuery = getLiveQuery(draft, query);

  return (
    !isOfAggregateQueryType(liveQuery) ||
    liveQuery.esql.trim() !== request.query.trim() ||
    !isEqual(omit(context, 'timeRangeAbsolute'), currentContext)
  );
};
