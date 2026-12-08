/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  KibanaRequest,
  CoreSetup,
  CoreStart,
  Plugin,
  PluginInitializerContext,
  Logger,
} from '@kbn/core/server';
import type { DashboardPluginStart } from '@kbn/dashboard-plugin/server';
import type {
  AgentBuilderDashboardsSetupDependencies,
  AgentBuilderDashboardsStartDependencies,
  AgentBuilderDashboardsPluginSetup,
  AgentBuilderDashboardsPluginStart,
} from './types';
import { registerSkills } from './skills';
import {
  createDashboardAttachmentType,
  createDashboardPanelAttachmentType,
} from './attachment_types';
import { createDashboardSmlType } from './sml_types';
import { createDashboardAppStateValidator } from './tools/generate/validate_dashboard_app_state';

export class AgentBuilderDashboardsPlugin implements Plugin<
  AgentBuilderDashboardsPluginSetup,
  AgentBuilderDashboardsPluginStart,
  AgentBuilderDashboardsSetupDependencies,
  AgentBuilderDashboardsStartDependencies
> {
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  setup(
    coreSetup: CoreSetup<
      AgentBuilderDashboardsStartDependencies,
      AgentBuilderDashboardsPluginStart
    >,
    setupDeps: AgentBuilderDashboardsSetupDependencies
  ): AgentBuilderDashboardsPluginSetup {
    // Read dashboards the way the Dashboard app loads them, so unconvertible panels are kept.
    const getDashboardClient = async (): Promise<DashboardPluginStart['client']> => {
      const [, { dashboard }] = await coreSetup.getStartServices();
      return {
        ...dashboard.client,
        read: (savedObjectsClient, id) =>
          dashboard.client.read(savedObjectsClient, id, { isDashboardAppRequest: true }),
      };
    };
    // UI capabilities are all false on the fake request of an agent run on Task Manager.
    const canWriteDashboards = async (request: KibanaRequest): Promise<boolean> => {
      const [, { security }] = await coreSetup.getStartServices();
      if (!security) {
        return true;
      }
      const { hasAllRequested } = await security.authz.checkPrivilegesDynamicallyWithRequest(
        request
      )({ kibana: [security.authz.actions.ui.get('dashboard_v2', 'showWriteControls')] });
      return hasAllRequested;
    };
    const getDashboardValidator = async () => {
      const [, startDeps] = await coreSetup.getStartServices();
      return createDashboardAppStateValidator(startDeps.embeddable);
    };

    setupDeps.agentBuilder.attachments.registerType(
      createDashboardAttachmentType({
        logger: this.logger,
        getDashboardClient,
      }) as Parameters<typeof setupDeps.agentBuilder.attachments.registerType>[0]
    );
    setupDeps.agentBuilder.attachments.registerType(
      createDashboardPanelAttachmentType({ canWriteDashboards }) as Parameters<
        typeof setupDeps.agentBuilder.attachments.registerType
      >[0]
    );
    setupDeps.agentBuilderSml.registerType(createDashboardSmlType({ getDashboardClient }));

    registerSkills(setupDeps.agentBuilder, { getDashboardValidator });

    return {};
  }

  start(
    _coreStart: CoreStart,
    _startDeps: AgentBuilderDashboardsStartDependencies
  ): AgentBuilderDashboardsPluginStart {
    return {};
  }

  stop() {}
}
