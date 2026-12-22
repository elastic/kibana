/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Plugin } from '@kbn/core/public';
import type { ManagementAppMountParams } from '@kbn/management-plugin/public';
import { PLUGIN_ID, PLUGIN_NAME } from '../common/constants';
import { getInScopeDeployment } from './deployment';
import type {
  QueryLogsPluginSetup,
  QueryLogsPluginStart,
  QueryLogsSetupDependencies,
  QueryLogsStartDependencies,
} from './types';

export class QueryLogsPlugin implements Plugin<
  QueryLogsPluginSetup,
  QueryLogsPluginStart,
  QueryLogsSetupDependencies,
  QueryLogsStartDependencies
> {
  public setup(
    core: CoreSetup<QueryLogsStartDependencies>,
    plugins: QueryLogsSetupDependencies
  ): QueryLogsPluginSetup {
    const deployment = getInScopeDeployment(plugins.cloud);
    if (!deployment) {
      return {};
    }

    const cloudDeploymentUrl = deployment === 'ech' ? plugins.cloud?.deploymentUrl : undefined;

    plugins.management.sections.section.clusterPerformance.registerApp({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      order: 100,
      async mount(params: ManagementAppMountParams) {
        const { renderApp } = await import('./application/mount_plugin');
        const [coreStart, pluginsStart] = await core.getStartServices();
        return renderApp(coreStart, pluginsStart, params, deployment, cloudDeploymentUrl);
      },
    });

    return {};
  }

  public start(): QueryLogsPluginStart {
    return {};
  }

  public stop(): void {}
}
