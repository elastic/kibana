/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import type { HostedAppRegistration } from '@kbn/agent-builder-browser';
import { useAgentBuilderServices } from './use_agent_builder_service';

const NO_HOSTED_APPS: readonly HostedAppRegistration[] = [];

/** Apps registered to render inside Arc, whether or not the user can open them. */
export const useHostedApps = (): readonly HostedAppRegistration[] => {
  const { hostedAppsService } = useAgentBuilderServices();
  const apps$ = useMemo(() => hostedAppsService.getApps$(), [hostedAppsService]);
  return useObservable(apps$, hostedAppsService.getApps());
};

/** Registered apps the current user can open right now. */
export const useAvailableHostedApps = (): readonly HostedAppRegistration[] => {
  const { hostedAppsService } = useAgentBuilderServices();
  const apps$ = useMemo(() => hostedAppsService.getAvailableApps$(), [hostedAppsService]);
  return useObservable(apps$, NO_HOSTED_APPS);
};

/** Whether the current path belongs to a hosted app. */
export const useIsHostedAppPath = (): boolean => {
  const { pathname } = useLocation();
  return useHostedApps().some(({ id }) => pathname === `/${id}` || pathname.startsWith(`/${id}/`));
};
