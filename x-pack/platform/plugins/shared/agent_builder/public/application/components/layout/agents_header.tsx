/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { AppHeader, type AppHeaderTab } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';

import { useNavigation } from '../../hooks/use_navigation';
import { useRouteAccessConfig } from '../../hooks/use_route_access_config';
import { getEnabledRoutes, getManageNavItems, getRouteForPathname } from '../../route_config';

const agentsTitle = i18n.translate('xpack.agentBuilder.agentsHeader.title', {
  defaultMessage: 'Agents',
});

/** Header for the pages outside chat: tabs on the lists, back to the list below them. */
export const AgentsHeader: React.FC = () => {
  const { pathname } = useLocation();
  const routeAccessConfig = useRouteAccessConfig();
  const { createAgentBuilderUrl } = useNavigation();

  const route = useMemo(
    () => getRouteForPathname(pathname, getEnabledRoutes(routeAccessConfig)),
    [pathname, routeAccessConfig]
  );

  const tabs = useMemo<AppHeaderTab[]>(
    () =>
      getManageNavItems(routeAccessConfig).map(({ label, path }) => ({
        id: path,
        label,
        href: createAgentBuilderUrl(path),
        isSelected: path === route?.path,
      })),
    [routeAccessConfig, createAgentBuilderUrl, route?.path]
  );

  if (!route || route.sidebarView !== 'manage') {
    return null;
  }

  if (route.back && route.headerTitle) {
    const { path, label } = route.back;
    return (
      <AppHeader
        spacing="compact"
        title={route.headerTitle}
        back={{ href: createAgentBuilderUrl(path), label }}
      />
    );
  }

  // No back arrow: the sidebar beside the page is the way out.
  return <AppHeader title={agentsTitle} tabs={tabs} />;
};
