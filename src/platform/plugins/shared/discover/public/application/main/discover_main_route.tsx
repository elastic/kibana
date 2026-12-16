/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useHistory, useParams } from 'react-router-dom';
import type { IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import React, { useEffect, useState } from 'react';
import useUnmount from 'react-use/lib/useUnmount';
import type { AppMountParameters } from '@kbn/core/public';
import { useExecutionContext } from '@kbn/kibana-react-plugin/public';
import useLatest from 'react-use/lib/useLatest';
import { i18n } from '@kbn/i18n';
import { useDiscoverServices } from '../../hooks/use_discover_services';
import type { CustomizationCallback, DiscoverCustomizationContext } from '../../customizations';
import { DiscoverCustomizationContextProvider } from '../../customizations';
import {
  type DiscoverInternalState,
  internalStateActions,
  InternalStateProvider,
  RuntimeStateManagerProvider,
  selectTab,
  TabInitializationStatus,
  useInternalStateDispatch,
  useInternalStateSelector,
} from './state_management/redux';
import type { RootProfileState } from '../../context_awareness';
import { useDefaultAdHocDataViews, useRootProfile } from '../../context_awareness';
import type { SingleTabViewProps } from './components/single_tab_view';
import {
  BrandedLoadingIndicator,
  InitializationError,
  NoDataPage,
  SingleTabView,
  SingleTabViewWithAppMenu,
} from './components/single_tab_view';
import { useAsyncFunction } from './hooks/use_async_function';
import { TabsView } from './components/tabs_view';
import { ChartPortalsRenderer } from './components/chart';
import { useStateManagers } from './state_management/hooks/use_state_managers';
import { useUrl } from './hooks/use_url';
import { useAlertResultsToast } from './hooks/use_alert_results_toast';
import { setBreadcrumbs } from '../../utils/breadcrumbs';
import { useUnsavedChanges } from './state_management/hooks/use_unsaved_changes';
import { DiscoverTopNavMenuProvider } from './components/top_nav/discover_topnav_menu';
import {
  EntityCentricLabPanel,
  EntityCentricLabProvider,
  useEntityCentricLab,
} from '../../lab/entity_centric';

export interface MainRouteProps {
  customizationContext: DiscoverCustomizationContext;
  customizationCallbacks?: CustomizationCallback[];
  stateStorageContainer?: IKbnUrlStateStorage;
  onAppLeave?: AppMountParameters['onAppLeave'];
}

type LoadedRootProfileState = Extract<RootProfileState, { rootProfileLoading: false }>;

const defaultCustomizationCallbacks: CustomizationCallback[] = [];

export const DiscoverMainRoute = ({
  customizationContext,
  customizationCallbacks = defaultCustomizationCallbacks,
  stateStorageContainer,
  onAppLeave,
}: MainRouteProps) => {
  const services = useDiscoverServices();
  const history = useHistory();
  const [urlStateStorage] = useState(
    () =>
      stateStorageContainer ??
      createKbnUrlStateStorage({
        useHash: services.uiSettings.get('state:storeInSessionStorage'),
        history,
        useHashQuery: customizationContext.displayMode !== 'embedded',
      })
  );
  const { internalState, runtimeStateManager, searchSessionManager } = useStateManagers({
    services,
    urlStateStorage,
    customizationContext,
  });

  useUnsavedChanges({ internalState, runtimeStateManager, onAppLeave });

  return (
    <DiscoverCustomizationContextProvider value={customizationContext}>
      <RuntimeStateManagerProvider value={runtimeStateManager}>
        <InternalStateProvider store={internalState}>
          {/*
           * The lab provider lives here so the entity-centric panel/flyout are
           * available across every Discover render branch (loading, no data,
           * single tab, tabs view) without having to duplicate the provider.
           */}
          <EntityCentricLabProvider>
            <DiscoverMainRouteContent
              customizationContext={customizationContext}
              customizationCallbacks={customizationCallbacks}
              urlStateStorage={urlStateStorage}
              internalState={internalState}
              runtimeStateManager={runtimeStateManager}
              searchSessionManager={searchSessionManager}
            />
          </EntityCentricLabProvider>
        </InternalStateProvider>
      </RuntimeStateManagerProvider>
    </DiscoverCustomizationContextProvider>
  );
};

const DiscoverMainRouteContent = (props: SingleTabViewProps) => {
  const { customizationContext, runtimeStateManager } = props;
  // When the entity-centric lab is on we suppress the global no-data page
  // (`Add integrations`) so the fake logs panel takes over the empty state.
  const { enabled: entityCentricLabEnabled } = useEntityCentricLab();
  const services = useDiscoverServices();
  const { core, chrome, data } = services;
  const history = useHistory();
  const dispatch = useInternalStateDispatch();
  const rootProfileState = useRootProfile();
  const tabsEnabled =
    !services.embeddableEditor.isByValueEditor() &&
    customizationContext.displayMode === 'standalone';

  const { initializeProfileDataViews } = useDefaultAdHocDataViews();
  const [profileInitializationState, initializeProfile] = useAsyncFunction(
    async (loadedRootProfileState: LoadedRootProfileState) => {
      try {
        await initializeProfileDataViews(loadedRootProfileState);
      } catch {
        // The tab can still open without the profile's inline data views.
      }

      const defaultProfileEsqlQuery = loadedRootProfileState.getDefaultEsqlQuery();

      dispatch(internalStateActions.setDefaultProfileEsqlQuery(defaultProfileEsqlQuery));
    }
  );

  const [tabsInitializationState, initializeTabs] = useAsyncFunction(
    async ({
      discoverSessionId,
      shouldClearAllTabs,
    }: {
      discoverSessionId?: string;
      shouldClearAllTabs?: boolean;
    }) => {
      await dispatch(
        internalStateActions.initializeTabs({ discoverSessionId, shouldClearAllTabs })
      ).unwrap();
    }
  );

  const { id: currentDiscoverSessionId } = useParams<{ id?: string }>();
  const persistedDiscoverSession = useInternalStateSelector(
    (state) => state.persistedDiscoverSession
  );
  const currentTabId = useInternalStateSelector((state) => state.tabs.unsafeCurrentId);
  const initializeDiscoverSession = useLatest(
    ({ nextDiscoverSessionId }: { nextDiscoverSessionId: string | undefined }) => {
      const persistedDiscoverSessionId = persistedDiscoverSession?.id;
      const isSwitchingSession = Boolean(
        persistedDiscoverSessionId && persistedDiscoverSessionId !== nextDiscoverSessionId
      );

      if (!persistedDiscoverSessionId || isSwitchingSession) {
        dispatch(internalStateActions.closeSaveSessionModal());
        initializeTabs({
          discoverSessionId: nextDiscoverSessionId,
          shouldClearAllTabs: isSwitchingSession,
        });
      } else {
        dispatch(internalStateActions.pushCurrentTabStateToUrl({ tabId: currentTabId }));
      }
    }
  );

  useEffect(() => {
    // Start the checks and the list early so tabs can reuse the requests when they initialize.
    dispatch(internalStateActions.loadDataAvailabilityOnce());
    dispatch(internalStateActions.loadDataViewListOnce());
  }, [dispatch]);

  useEffect(() => {
    if (!rootProfileState.rootProfileLoading) {
      initializeProfile(rootProfileState);
    }
  }, [initializeProfile, rootProfileState]);

  useEffect(() => {
    initializeDiscoverSession.current({ nextDiscoverSessionId: currentDiscoverSessionId });
  }, [currentDiscoverSessionId, initializeDiscoverSession]);

  useUnmount(() => {
    data.search.session.clear();

    for (const tabId of Object.keys(runtimeStateManager.tabs.byId)) {
      dispatch(internalStateActions.disconnectTab({ tabId }));
    }
  });

  useUrl({
    history,
    savedSearchId: currentDiscoverSessionId,
    onNewUrl: () => {
      initializeTabs({ shouldClearAllTabs: true });
    },
  });

  useAlertResultsToast();

  useExecutionContext(core.executionContext, {
    type: 'application',
    page: 'app',
    id: currentDiscoverSessionId || 'new',
  });

  const isEmbeddedEditor = services.embeddableEditor.isEmbeddedEditor();

  useEffect(() => {
    if (customizationContext.displayMode === 'standalone') {
      const pageTitleSuffix = persistedDiscoverSession?.title
        ? `: ${persistedDiscoverSession.title}`
        : '';
      chrome.docTitle.change(`Discover${pageTitleSuffix}`);
      setBreadcrumbs({
        titleBreadcrumbText: persistedDiscoverSession?.title,
        services,
      });
    }
  }, [
    chrome.docTitle,
    persistedDiscoverSession?.title,
    customizationContext.displayMode,
    services,
    isEmbeddedEditor,
  ]);

  const areTabsInitializing = useInternalStateSelector((state) => state.tabs.areInitializing);
  const initializationState = useInternalStateSelector((state) => state.initializationState);
  const showsWelcomePage = useInternalStateSelector(selectShowsWelcomePage);
  const isLoading =
    rootProfileState.rootProfileLoading ||
    profileInitializationState.loading ||
    tabsInitializationState.loading ||
    areTabsInitializing;

  if (isLoading) {
    return <BrandedLoadingIndicator />;
  }

  const error = profileInitializationState.error || tabsInitializationState.error;

  if (error) {
    return <InitializationError error={error} />;
  }

  if (showsWelcomePage) {
    return (
      <>
        <EntityCentricLabPanel />
        {entityCentricLabEnabled ? null : (
          <NoDataPage
            {...initializationState}
            onDataViewCreated={() => {
              // This is unused if there is no ES data
            }}
          />
        )}
      </>
    );
  }

  return (
    <ChartPortalsRenderer runtimeStateManager={runtimeStateManager}>
      <DiscoverTopNavMenuProvider customizationContext={customizationContext}>
        <>
          <h1 className="euiScreenReaderOnly" data-test-subj="discoverSavedSearchTitle">
            {persistedDiscoverSession?.title
              ? i18n.translate('discover.pageTitleWithSavedSearch', {
                  defaultMessage: 'Discover - {savedSearchTitle}',
                  values: {
                    savedSearchTitle: persistedDiscoverSession.title,
                  },
                })
              : i18n.translate('discover.pageTitleWithoutSavedSearch', {
                  defaultMessage: 'Discover - Session not yet saved',
                })}
          </h1>
          {
            /**
             * We need to account for three different display modes:
             * - If tabs are enabled, show the tabs bar and the app menu.
             * - If tabs are disabled and Discover is embedded, hide both the tabs bar and the app menu.
             * - If tabs are disabled and Discover is standalone, hide the tabs bar but show the app menu.
             */
            tabsEnabled ? (
              <TabsView {...props} />
            ) : customizationContext.displayMode === 'embedded' ? (
              <SingleTabView {...props} />
            ) : (
              <SingleTabViewWithAppMenu {...props} />
            )
          }
        </>
      </DiscoverTopNavMenuProvider>
    </ChartPortalsRenderer>
  );
};

// A tab reports no data only after checking ES data, so `hasESData` is known when this applies.
const selectShowsWelcomePage = (state: DiscoverInternalState) => {
  const currentTab = selectTab(state, state.tabs.unsafeCurrentId);
  const isCurrentTabWithoutData =
    currentTab?.initializationState.initializationStatus === TabInitializationStatus.NoData;
  const { hasESData, hasDataView } = state.initializationState;

  return isCurrentTabWithoutData && !hasESData && !hasDataView;
};
