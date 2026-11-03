/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useRef } from 'react';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import {
  internalStateActions,
  useAppStateSelector,
  useCurrentTabDataStateContainer,
  useCurrentTabSelector,
  useInternalStateDispatch,
} from '../../state_management/redux';
import type { DiscoverToolSnapshot } from '../../../../webmcp/tool_context';

/**
 * Headless: registers Discover's WebMCP pilot tools for as long as the tab
 * view is mounted, and renders nothing. It lives here, not in `plugin.start`,
 * because the store and the per-tab data container only exist once the app
 * is mounted and are reachable through these hooks.
 *
 * Everything behind the `import()` is stripped from production bundles by
 * the `NODE_ENV` guard (see the webmcp plugin's research/ENGINEERING_PLAN.md);
 * `webmcp` itself is a devOnly plugin and is undefined outside dev mode.
 */
export const useDiscoverWebmcpTools = () => {
  const { webmcp } = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const tabId = useCurrentTabSelector((tab) => tab.id);
  const query = useAppStateSelector((state) => state.query);
  const timeRange = useCurrentTabSelector((tab) => tab.globalState.timeRange);
  const dataStateContainer = useCurrentTabDataStateContainer();

  // Handlers read the latest state at call time, not the state at registration.
  const latest = useRef<Omit<DiscoverToolSnapshot, 'fetchStatus'>>({ tabId, query, timeRange });
  latest.current = { tabId, query, timeRange };
  const container = useRef(dataStateContainer);
  container.current = dataStateContainer;

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !webmcp) {
      return;
    }
    const registration = new AbortController();
    const snapshot = (): DiscoverToolSnapshot => ({
      ...latest.current,
      fetchStatus: container.current.data$.main$.getValue().fetchStatus,
    });

    const data = () => container.current;
    // The same path as the search bar's submit: update the ES|QL query, then fetch.
    const runEsql = (esql: string) => {
      dispatch(
        internalStateActions.updateESQLQuery({ tabId: latest.current.tabId, queryOrUpdater: esql })
      );
      container.current.fetch();
    };

    import('../../../../webmcp/register_discover_tools').then(({ registerDiscoverTools }) => {
      if (!registration.signal.aborted) {
        registerDiscoverTools(webmcp, { snapshot, data, runEsql }, registration.signal);
      }
    });

    return () => registration.abort();
  }, [webmcp, dispatch]);
};
