/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import ReactDOM from 'react-dom';
import type { Subscription } from 'rxjs';
import type { CoreStart } from '@kbn/core/public';
import { PluginStart } from '@kbn/core-di';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { AlertEpisodeDetailsFlyout } from '@kbn/alerting-v2-episodes-ui/components/details/details_flyout';
import type { AlertEpisodeDetailsServices } from '@kbn/alerting-v2-episodes-ui/components/details/types';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { UnifiedDocViewerStart } from '@kbn/unified-doc-viewer-plugin/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/public';

export interface EpisodeDetailsFlyoutLinks {
  getEpisodeDetailsHref: (episodeId: string) => string;
  getRuleDetailsHref: (ruleId: string) => string;
}

let container: HTMLElement | undefined;
let navigationSubscription: Subscription | undefined;

const close = (): void => {
  navigationSubscription?.unsubscribe();
  navigationSubscription = undefined;
  if (container) {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    container = undefined;
  }
};

/** The plugin start contracts the flyout reads, from the alerting v2 DI container. */
const getPluginServices = (coreStart: CoreStart) => {
  const diContainer = coreStart.injection.getContainer();
  const agentBuilderToken = PluginStart('agentBuilder');
  const agentBuilder = diContainer.isBound(agentBuilderToken)
    ? (diContainer.get(agentBuilderToken) as AgentBuilderPluginStart)
    : undefined;
  return {
    charts: diContainer.get(PluginStart('charts')) as ChartsPluginStart,
    data: diContainer.get(PluginStart('data')) as DataPublicPluginStart,
    dataViews: diContainer.get(PluginStart('dataViews')) as DataViewsPublicPluginStart,
    expressions: diContainer.get(PluginStart('expressions')) as ExpressionsStart,
    spaces: diContainer.get(PluginStart('spaces')) as SpacesPluginStart,
    unifiedDocViewer: diContainer.get(PluginStart('unifiedDocViewer')) as UnifiedDocViewerStart,
    agentBuilder,
  };
};

/**
 * Opens the shared alert episode details flyout outside any app, as the annotation popover does.
 * Opening another one replaces it.
 */
export const openEpisodeDetailsFlyout = (
  coreStart: CoreStart,
  episodeId: string,
  { getEpisodeDetailsHref, getRuleDetailsHref }: EpisodeDetailsFlyoutLinks
): void => {
  close();
  const plugins = getPluginServices(coreStart);
  const services: AlertEpisodeDetailsServices = {
    agentBuilder: plugins.agentBuilder,
    application: coreStart.application,
    data: plugins.data,
    dataViews: plugins.dataViews,
    expressions: plugins.expressions,
    http: coreStart.http,
    spaces: plugins.spaces,
    uiSettings: coreStart.uiSettings,
    unifiedDocViewer: plugins.unifiedDocViewer,
    userProfile: coreStart.userProfile,
  };
  // The flyout's charts and related lists read core and plugin services from the Kibana context.
  const contextServices = { ...coreStart, ...plugins };
  // One query cache per flyout: it lives and dies with it.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });

  container = document.createElement('div');
  document.body.appendChild(container);
  // The flyout lives outside any app, so leaving the page does not unmount it: it closes when a
  // link in it navigates this tab (its "View details" opens a new tab instead, keeping it up).
  const openedAt = window.location.href;
  navigationSubscription = coreStart.application.currentLocation$.subscribe(() => {
    if (window.location.href !== openedAt) {
      close();
    }
  });
  ReactDOM.render(
    coreStart.rendering.addContext(
      <KibanaContextProvider services={contextServices}>
        <QueryClientProvider client={queryClient}>
          <AlertEpisodeDetailsFlyout
            episodeId={episodeId}
            groupHash={undefined}
            onClose={close}
            services={services}
            getEpisodeDetailsHref={getEpisodeDetailsHref}
            getRuleDetailsHref={getRuleDetailsHref}
            // The chart stays as it is: the episode page opens next to it
            openDetailsInNewTab
            showStartInvestigation
          />
        </QueryClientProvider>
      </KibanaContextProvider>
    ),
    container
  );
};
