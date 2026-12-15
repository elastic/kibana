/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, ScopedHistory } from '@kbn/core/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import React, { useEffect, useState } from 'react';
import { EuiEmptyPrompt, EuiLoadingSpinner, EuiTitle } from '@elastic/eui';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { I18nProvider } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type {
  ArcResidentAppComponents,
  ArcResidentNavItem,
  ArcResidentSidebarSectionProps,
} from '@kbn/arc-plugin/public';
import { AgentBuilderRoutes } from './routes';
import type { AgentBuilderInternalService } from '../services';
import type { AgentBuilderStartDependencies } from '../types';
import { AgentBuilderServicesContext } from './context/agent_builder_services_context';
import { ActiveSpaceProvider } from './context/active_space_context';
import { AccessBoundary } from './components/access/access_boundary';
import {
  SidebarAgentPicker,
  UnifiedSidebar,
} from './components/layout/unified_sidebar/unified_sidebar';
import { getSidebarViewForRoute } from './route_config';
import { appPaths } from './utils/app_paths';
import { AGENT_BUILDER_FULL_TITLE } from '../../common/features';
import { StreamingProvider } from './context/streaming/streaming_context';
import { ConversationStreamService } from '../services/events';
import { refreshListsOnAgentChanges } from './utils/refresh_lists_on_agent_changes';
import { useAgentBuilderServices } from './hooks/use_agent_builder_service';
import { useUiPrivileges } from './hooks/use_ui_privileges';

type AccessStatus = 'loading' | 'ready' | 'failed';

/** Follows the access lookup that Agent Builder used to wait for before its first render. */
const useAccessStatus = (accessReady: Promise<void>): AccessStatus => {
  const [status, setStatus] = useState<AccessStatus>('loading');

  useEffect(() => {
    let isActive = true;
    accessReady.then(
      () => isActive && setStatus('ready'),
      () => isActive && setStatus('failed')
    );
    return () => {
      isActive = false;
    };
  }, [accessReady]);

  return status;
};

/** Shows the sidebar only to a user who can use Agent Builder. The prompts show in the page area. */
const SidebarAccess: React.FC<{ children: React.ReactNode; fallback?: React.ReactNode }> = ({
  children,
  fallback = null,
}) => {
  const { accessChecker } = useAgentBuilderServices();
  const { hasRequiredLicense, hasLlmConnector } = accessChecker.getAccess();
  const { show: hasShowPrivilege } = useUiPrivileges();

  return <>{hasRequiredLicense && hasLlmConnector && hasShowPrivilege ? children : fallback}</>;
};

// Chat paths also start with /agents, so the Agents item goes by the kind of route.
const agentsNavItem: ArcResidentNavItem = {
  id: 'agents',
  label: i18n.translate('xpack.agentBuilder.sidebar.conversation.agents', {
    defaultMessage: 'Agents',
  }),
  path: appPaths.manage.agents,
  icon: 'productAgent',
  isActive: (pathname) => getSidebarViewForRoute(pathname) === 'manage',
};

const accessFailedTitle = i18n.translate('xpack.agentBuilder.arcApp.accessFailedTitle', {
  defaultMessage: 'Unable to load Agent Builder',
});

/** Builds what Agent Builder renders inside Arc: its provider, its sidebar and its pages. */
export const loadAgentBuilderArcApp = async ({
  core,
  plugins,
  services,
  history,
}: {
  core: CoreStart;
  plugins: AgentBuilderStartDependencies;
  services: AgentBuilderInternalService;
  history: ScopedHistory;
}): Promise<ArcResidentAppComponents> => {
  const ApplicationUsageTrackingProvider =
    services.usageCollection?.components.ApplicationUsageTrackingProvider ?? React.Fragment;
  const kibanaServices = { ...core, plugins, appParams: { history } };
  const queryClient = new QueryClient();
  // Arc does not wait for this. The sidebar and the pages each follow it.
  const accessReady = services.accessChecker.initAccess();
  // Handled here so a failed lookup is not reported as unhandled before a component follows it.
  accessReady.catch(() => {});
  const activeSpaceId = (await plugins.spaces?.getActiveSpace())?.id ?? DEFAULT_SPACE_ID;
  const conversationStreamService = new ConversationStreamService();
  const listRefresh = refreshListsOnAgentChanges({
    eventsService: services.eventsService,
    queryClient,
  });

  const Provider: ArcResidentAppComponents['Provider'] = ({ children }) => (
    <KibanaContextProvider services={kibanaServices}>
      <ApplicationUsageTrackingProvider>
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <AgentBuilderServicesContext.Provider value={services}>
              <ActiveSpaceProvider spaceId={activeSpaceId}>
                <StreamingProvider conversationStreamService={conversationStreamService}>
                  {children}
                </StreamingProvider>
              </ActiveSpaceProvider>
            </AgentBuilderServicesContext.Provider>
          </QueryClientProvider>
        </I18nProvider>
      </ApplicationUsageTrackingProvider>
    </KibanaContextProvider>
  );

  const SidebarHeader: React.FC = () => {
    const accessStatus = useAccessStatus(accessReady);
    const title = (
      <EuiTitle size="xxs">
        <span>{AGENT_BUILDER_FULL_TITLE}</span>
      </EuiTitle>
    );

    if (accessStatus !== 'ready') {
      return title;
    }

    return (
      <SidebarAccess fallback={title}>
        <SidebarAgentPicker />
      </SidebarAccess>
    );
  };

  const SidebarSection: React.FC<ArcResidentSidebarSectionProps> = ({ isCollapsed }) => {
    const accessStatus = useAccessStatus(accessReady);

    if (accessStatus !== 'ready') {
      return null;
    }

    return (
      <SidebarAccess>
        <UnifiedSidebar isCondensed={isCollapsed} />
      </SidebarAccess>
    );
  };

  const Routes: React.FC = () => {
    const accessStatus = useAccessStatus(accessReady);

    if (accessStatus === 'loading') {
      return <EuiLoadingSpinner size="l" data-test-subj="agentBuilderAccessLoading" />;
    }

    if (accessStatus === 'failed') {
      return (
        <EuiEmptyPrompt color="danger" iconType="error" title={<h2>{accessFailedTitle}</h2>} />
      );
    }

    return (
      <AccessBoundary>
        <AgentBuilderRoutes />
      </AccessBoundary>
    );
  };

  return {
    Provider,
    SidebarHeader,
    SidebarSection,
    navItems: [agentsNavItem],
    Routes,
    dispose: () => {
      listRefresh.unsubscribe();
      conversationStreamService.dispose();
    },
  };
};
