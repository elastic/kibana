/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppDeepLink, AppMountParameters } from '@kbn/core-application-browser';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core-application-common';
import type { CoreSetup } from '@kbn/core-lifecycle-browser';
import type { AnalyticsServiceSetup, AppUpdater } from '@kbn/core/public';
import type { HostedAppRegistration } from '@kbn/agent-builder-browser';
import { i18n } from '@kbn/i18n';
import type { BehaviorSubject } from 'rxjs';
import { agentBuilderPublicEbtEvents } from '@kbn/agent-builder-common/telemetry';
import {
  AGENT_BUILDER_FULL_TITLE,
  AGENT_BUILDER_SHORT_TITLE,
  AGENTBUILDER_APP_ID,
  AGENTBUILDER_PATH,
} from '../common/features';
import type { AgentBuilderInternalService } from './services';
import type { AgentBuilderStartDependencies } from './types';

type AgentBuilderDeepLinkSource = AppDeepLink & { readonly isExperimental?: boolean };

const AGENT_BUILDER_DEEP_LINK_SOURCES: readonly AgentBuilderDeepLinkSource[] = [
  {
    id: 'agents',
    path: '/agents',
    title: i18n.translate('xpack.agentBuilder.agents.title', { defaultMessage: 'Agents' }),
  },
  {
    id: 'skills',
    path: '/skills',
    title: i18n.translate('xpack.agentBuilder.skills.title', { defaultMessage: 'Skills' }),
  },
  {
    id: 'plugins',
    path: '/plugins',
    title: i18n.translate('xpack.agentBuilder.plugins.title', { defaultMessage: 'Plugins' }),
    isExperimental: true,
  },
  {
    id: 'connectors',
    path: '/connectors',
    title: i18n.translate('xpack.agentBuilder.connectors.title', {
      defaultMessage: 'Connectors',
    }),
  },
  {
    id: 'tools',
    path: '/tools',
    title: i18n.translate('xpack.agentBuilder.tools.title', { defaultMessage: 'Tools' }),
    keywords: ['mcp'],
  },
];

export const buildAgentBuilderDeepLinks = (
  experimentalFeaturesEnabled: boolean,
  hostedApps: readonly HostedAppRegistration[] = []
): AppDeepLink[] => [
  ...AGENT_BUILDER_DEEP_LINK_SOURCES.filter(
    (link) => !link.isExperimental || experimentalFeaturesEnabled
  ).map(({ isExperimental: _isExperimental, ...deepLink }) => deepLink),
  // A hosted app is not a Kibana app, so this is its entry in global search.
  ...hostedApps.map(({ id, title, keywords }) => ({ id, path: `/${id}`, title, keywords })),
];

export const registerApp = ({
  core,
  getServices,
  appUpdater$,
}: {
  core: CoreSetup<AgentBuilderStartDependencies>;
  getServices: () => AgentBuilderInternalService;
  appUpdater$: BehaviorSubject<AppUpdater>;
}) => {
  core.application.register({
    id: AGENTBUILDER_APP_ID,
    appRoute: AGENTBUILDER_PATH,
    category: DEFAULT_APP_CATEGORIES.enterpriseSearch,
    title: AGENT_BUILDER_SHORT_TITLE,
    euiIconType: 'logoElasticsearch',
    order: 2060,
    visibleIn: ['classicSideNav', 'projectSideNav', 'globalSearch'],
    keywords: ['agent builder', 'ai agent', 'chat agent'],
    updater$: appUpdater$,
    deepLinks: buildAgentBuilderDeepLinks(false),
    async mount({ element, history }: AppMountParameters) {
      const { mountApp } = await import('./application');
      const [coreStart, startDependencies] = await core.getStartServices();

      coreStart.chrome.docTitle.change(AGENT_BUILDER_FULL_TITLE);
      const services = getServices();

      return mountApp({
        core: coreStart,
        services,
        element,
        history,
        plugins: startDependencies,
      });
    },
  });
};

export const registerAnalytics = ({ analytics }: { analytics: AnalyticsServiceSetup }) => {
  agentBuilderPublicEbtEvents.forEach((eventConfig) => {
    analytics.registerEventType(eventConfig);
  });
};
