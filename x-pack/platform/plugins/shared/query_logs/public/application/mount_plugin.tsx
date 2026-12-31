/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import type { CoreStart } from '@kbn/core/public';
import type { ManagementAppMountParams } from '@kbn/management-plugin/public';
import { PLUGIN_NAME } from '../../common/constants';
import type { QueryLogsDeployment } from '../deployment';
import type { QueryLogsStartDependencies } from '../types';
import { getDiscoverLocator } from './discover';
import { QueryLogsApp } from './app';

export const renderApp = (
  coreStart: CoreStart,
  { share }: QueryLogsStartDependencies,
  params: ManagementAppMountParams,
  deployment: QueryLogsDeployment,
  cloudDeploymentUrl?: string
) => {
  params.setBreadcrumbs([{ text: PLUGIN_NAME }]);
  coreStart.chrome.docTitle.change(PLUGIN_NAME);

  const root = createRoot(params.element);
  const configuredTimeZone = coreStart.uiSettings.get<string>('dateFormat:tz');
  const resolvedTimeZone =
    configuredTimeZone && configuredTimeZone !== 'Browser' ? configuredTimeZone : 'local';
  root.render(
    coreStart.rendering.addContext(
      <QueryLogsApp
        http={coreStart.http}
        discoverLocator={getDiscoverLocator(coreStart.application.capabilities, share.url.locators)}
        timeZone={resolvedTimeZone}
        deployment={deployment}
        docLinks={coreStart.docLinks}
        cloudDeploymentUrl={cloudDeploymentUrl}
      />
    )
  );

  return () => {
    root.unmount();
  };
};
