/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppDeepLink } from '@kbn/core-application-browser';
import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { agentBuilderPublicEbtEvents } from '@kbn/agent-builder-common/telemetry';

/** Top-level path segments Agent Builder routes itself inside Arc. */
export const AGENT_BUILDER_PATH_SEGMENTS: readonly string[] = [
  'agents',
  'skills',
  'plugins',
  'connectors',
  'tools',
  'conversations',
  'manage',
];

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

export const buildAgentBuilderDeepLinks = (experimentalFeaturesEnabled: boolean): AppDeepLink[] =>
  AGENT_BUILDER_DEEP_LINK_SOURCES.filter(
    (link) => !link.isExperimental || experimentalFeaturesEnabled
  ).map(({ isExperimental: _isExperimental, ...deepLink }) => deepLink);

export const registerAnalytics = ({ analytics }: { analytics: AnalyticsServiceSetup }) => {
  agentBuilderPublicEbtEvents.forEach((eventConfig) => {
    analytics.registerEventType(eventConfig);
  });
};
