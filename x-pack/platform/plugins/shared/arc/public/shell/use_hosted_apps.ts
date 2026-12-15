/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import type { ArcHostedAppRegistration } from '../types';
import { useArcShellServices } from './shell_services_context';

const NO_HOSTED_APPS: readonly ArcHostedAppRegistration[] = [];

/** Apps registered to render inside Arc, whether or not the user can open them. */
export const useHostedApps = (): readonly ArcHostedAppRegistration[] => {
  const { hostedApps } = useArcShellServices();
  const apps$ = useMemo(() => hostedApps.getApps$(), [hostedApps]);
  return useObservable(apps$, hostedApps.getApps());
};

/** Registered apps the current user can open right now. */
export const useAvailableHostedApps = (): readonly ArcHostedAppRegistration[] => {
  const { hostedApps } = useArcShellServices();
  const apps$ = useMemo(() => hostedApps.getAvailableApps$(), [hostedApps]);
  return useObservable(apps$, NO_HOSTED_APPS);
};

/** Whether the current path belongs to a hosted app. */
export const useIsHostedAppPath = (): boolean => {
  const { pathname } = useLocation();
  return useHostedApps().some(({ id }) => pathname === `/${id}` || pathname.startsWith(`/${id}/`));
};
