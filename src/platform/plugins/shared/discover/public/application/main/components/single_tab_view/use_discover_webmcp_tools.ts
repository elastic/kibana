/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect } from 'react';
import type { TimeRange } from '@kbn/es-query';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import {
  internalStateActions,
  selectTab,
  selectTabRuntimeState,
  useInternalStateDispatch,
  useInternalStateGetState,
  useRuntimeStateManager,
} from '../../state_management/redux';
import type { DiscoverToolSnapshot } from '../../../../webmcp/tool_context';

/**
 * Headless: registers Discover's WebMCP pilot tools for as long as the tab
 * view is mounted, and renders nothing. It lives here, not in `plugin.start`,
 * because the store and the per-tab data container only exist once the app
 * is mounted and are reachable through these hooks.
 *
 * The tool context reads the store and runtime state at call time rather
 * than values captured at render: the tab view is keyed by the active tab,
 * so a tool that opens or switches tabs outlives the render it started in.
 *
 * Everything behind the `import()` is stripped from production bundles by
 * the `NODE_ENV` guard (see the webmcp plugin's research/ENGINEERING_PLAN.md);
 * `webmcp` itself is a devOnly plugin and is undefined outside dev mode.
 */
export const useDiscoverWebmcpTools = () => {
  const { webmcp, timefilter } = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const getState = useInternalStateGetState();
  const runtimeStateManager = useRuntimeStateManager();

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !webmcp) {
      return;
    }
    const registration = new AbortController();

    const currentTabId = () => getState().tabs.unsafeCurrentId;
    const container = (tabId: string) =>
      selectTabRuntimeState(runtimeStateManager, tabId).dataStateContainer$.getValue();
    const snapshot = (): DiscoverToolSnapshot | undefined => {
      const tabId = currentTabId();
      const tab = selectTab(getState(), tabId);
      const data = container(tabId);
      if (!tab || !data) return undefined;
      return {
        tabId,
        query: tab.appState.query,
        timeRange: tab.globalState.timeRange,
        fetchStatus: data.data$.main$.getValue().fetchStatus,
      };
    };
    const data = () => container(currentTabId());
    // The same path as the search bar's submit: update the ES|QL query, then fetch.
    const runEsql = (esql: string) => {
      const tabId = currentTabId();
      dispatch(internalStateActions.updateESQLQuery({ tabId, queryOrUpdater: esql }));
      container(tabId)?.fetch();
    };
    const openEsqlTab = (esql: string, timeRange: TimeRange) => {
      dispatch(
        internalStateActions.openInNewTab({
          appState: { query: { esql } },
          globalState: { timeRange },
        })
      );
    };

    // The time picker's path: the time filter service emits a fetch, Discover follows it.
    const setTimeRange = (timeRange: TimeRange) => timefilter.setTime(timeRange);

    import('../../../../webmcp/register_discover_tools').then(({ registerDiscoverTools }) => {
      if (!registration.signal.aborted) {
        registerDiscoverTools(
          webmcp,
          { snapshot, data, runEsql, openEsqlTab, setTimeRange },
          registration.signal
        );
      }
    });

    return () => registration.abort();
  }, [webmcp, timefilter, dispatch, getState, runtimeStateManager]);
};
