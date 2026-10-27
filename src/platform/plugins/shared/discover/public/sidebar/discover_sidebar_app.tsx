/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Router } from 'react-router-dom';
import { createMemoryHistory } from 'history';
import { css } from '@emotion/react';
import { EuiButtonEmpty } from '@elastic/eui';
import type { ScopedHistory } from '@kbn/core/public';
import type { SidebarComponentProps } from '@kbn/core-chrome-sidebar';
import { SidebarHeader } from '@kbn/core-chrome-sidebar-components';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { GlobalQueryStateFromUrl } from '@kbn/data-plugin/public';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-plugin/public';
import { GLOBAL_STATE_URL_KEY } from '../../common/constants';
import { createEsqlDataSource } from '../../common/data_sources';
import type { DiscoverServices } from '../build_services';
import type { CustomizationCallback, ExtendedDiscoverStateContainer } from '../customizations';
import { DiscoverContainerInternal } from '../components/discover_container';
import type { DiscoverAppLocator } from '../../common';
import type { DiscoverSidebarActions, DiscoverSidebarState } from './discover_sidebar_store';

export interface DiscoverSidebarAppDeps {
  getDiscoverServices: () => Promise<DiscoverServices>;
  /** Query/time/filter services that are NOT the global ones, so the sidebar never changes the host page */
  isolatedData: DataPublicPluginStart;
  locator?: DiscoverAppLocator;
}

const containerCss = css`
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
`;

/**
 * Pushes the sidebar store into a mounted Discover: ES|QL query (app state + URL) and time range
 * (redux global state + `_g` + the isolated timefilter), then fetches.
 */
const applyStoreToDiscover = async (
  stateContainer: ExtendedDiscoverStateContainer,
  isolatedData: DataPublicPluginStart,
  { esql, timeRange }: Pick<DiscoverSidebarState, 'esql' | 'timeRange'>
) => {
  const { internalState, injectCurrentTab, internalActions, stateStorage } = stateContainer;

  internalState.dispatch(
    injectCurrentTab(internalActions.updateGlobalState)({ globalState: { timeRange } })
  );
  const globalUrlState = stateStorage.get<GlobalQueryStateFromUrl>(GLOBAL_STATE_URL_KEY);
  await stateStorage.set(
    GLOBAL_STATE_URL_KEY,
    { ...globalUrlState, time: timeRange },
    { replace: true }
  );
  isolatedData.query.timefilter.timefilter.setTime(timeRange);

  await internalState.dispatch(
    injectCurrentTab(internalActions.updateAppStateAndReplaceUrl)({
      appState: { query: { esql }, dataSource: createEsqlDataSource() },
    })
  );
  internalState.dispatch(injectCurrentTab(internalActions.fetchData)({}));
};

export const createDiscoverSidebarApp = ({
  getDiscoverServices,
  isolatedData,
  locator,
}: DiscoverSidebarAppDeps) => {
  const DiscoverSidebarApp = ({
    state,
    actions,
    onClose,
  }: SidebarComponentProps<DiscoverSidebarState, DiscoverSidebarActions>) => {
    // Discover keeps its whole URL state (`_a`, `_g`, `_tab`) in this history, never in the host app's URL
    const history = useMemo(() => createMemoryHistory(), []);
    const stateStorage = useMemo(
      () => createKbnUrlStateStorage({ history, useHash: false, useHashQuery: false }),
      [history]
    );

    const stateRef = useRef(state);
    stateRef.current = state;
    const actionsRef = useRef(actions);
    actionsRef.current = actions;

    const stateContainerRef = useRef<ExtendedDiscoverStateContainer>();
    const appliedRevisionRef = useRef<number>();

    const overrideServices = useMemo<Partial<DiscoverServices>>(
      () => ({
        data: isolatedData,
        filterManager: isolatedData.query.filterManager,
        timefilter: isolatedData.query.timefilter.timefilter,
        history: history as unknown as DiscoverServices['history'],
      }),
      [history]
    );

    const customizationCallbacks = useMemo<CustomizationCallback[]>(
      () => [
        async ({ stateContainer }) => {
          stateContainerRef.current = stateContainer;
          appliedRevisionRef.current = stateRef.current.revision;

          if (stateRef.current.esql) {
            await applyStoreToDiscover(stateContainer, isolatedData, stateRef.current);
          }

          // Write user edits made inside Discover back to the store, so they survive close/reload
          const appStateSub = stateContainer.createAppStateObservable().subscribe((appState) => {
            const query = appState.query;
            if (query && 'esql' in query) {
              actionsRef.current.syncFromDiscover({ esql: query.esql });
            }
          });
          const timefilter = isolatedData.query.timefilter.timefilter;
          const timeSub = timefilter.getTimeUpdate$().subscribe(() => {
            const { from, to } = timefilter.getTime();
            actionsRef.current.syncFromDiscover({ timeRange: { from, to } });
          });

          return () => {
            appStateSub.unsubscribe();
            timeSub.unsubscribe();
            stateContainerRef.current = undefined;
          };
        },
      ],
      []
    );

    // Programmatic changes (Investigate / Add to Discover) while the sidebar is mounted
    useEffect(() => {
      const stateContainer = stateContainerRef.current;
      if (!stateContainer || appliedRevisionRef.current === state.revision) return;
      appliedRevisionRef.current = state.revision;
      applyStoreToDiscover(stateContainer, isolatedData, stateRef.current);
    }, [state.revision]);

    const openInDiscover = locator && (
      <EuiButtonEmpty
        size="xs"
        iconType="popout"
        data-test-subj="discoverSidebarOpenInDiscover"
        onClick={() =>
          locator.navigate({
            query: { esql: stateRef.current.esql },
            timeRange: stateRef.current.timeRange,
            tab: { id: 'new', label: 'Investigation' },
          })
        }
      >
        {'Open in Discover'}
      </EuiButtonEmpty>
    );

    return (
      <>
        <SidebarHeader title="Discover" onClose={onClose} actions={openInDiscover} />
        <div css={containerCss} data-test-subj="discoverSidebarContainer">
          <Router history={history}>
            <DiscoverContainerInternal
              getDiscoverServices={getDiscoverServices}
              overrideServices={overrideServices}
              scopedHistory={history as unknown as ScopedHistory}
              customizationCallbacks={customizationCallbacks}
              stateStorageContainer={stateStorage}
            />
          </Router>
        </div>
      </>
    );
  };

  return DiscoverSidebarApp;
};
