/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import type { CoreStart } from '@kbn/core/public';
import type { AppSecondaryMountParameters } from '@kbn/core-application-browser';
import type { AgentBuilderInternalService } from '../services';
import type { AgentBuilderStartDependencies } from '../types';
import type { SecondaryChat } from './secondary_chat';
import { createNavigationTool } from './navigation_tool';
import { AGENTBUILDER_APP_ID } from '../../common/features';

/** Mounts the full Agent Builder app in the secondary slot. */
export const mountSecondary = async ({
  coreStart,
  plugins,
  services,
  params,
  chat,
}: {
  coreStart: CoreStart;
  plugins: AgentBuilderStartDependencies;
  services: AgentBuilderInternalService;
  params: AppSecondaryMountParameters;
  chat: SecondaryChat;
}) => {
  const { mountApp } = await import('../application');

  const applications = await firstValueFrom(coreStart.application.applications$);
  const apps = [...applications.values()]
    .filter(({ id, visibleIn }) => id !== AGENTBUILDER_APP_ID && visibleIn.includes('globalSearch'))
    .map(({ id, title }) => ({ id, title }));

  chat.setSecondaryTools([
    createNavigationTool({
      apps,
      navigate: ({ appId, path }) => coreStart.application.navigateToApp(appId, { path }),
    }),
  ]);

  const unmount = await mountApp({
    core: coreStart,
    plugins,
    services,
    element: params.element,
    history: params.history,
    secondary: { chat, params },
  });

  return () => {
    chat.setSecondaryTools([]);
    unmount();
  };
};
