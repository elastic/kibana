/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { firstValueFrom } from 'rxjs';
import { MANAGEMENT_APP_ID, WEB_CRAWLER_ENABLED_FLAG } from '../common/constants';
import { registerWebCrawlRoutes } from './routes/web_crawl';
import { registerWebCrawlScheduleRoutes } from './routes/web_crawl_schedules';
import type { WebCrawlerServerSetupDependencies, WebCrawlerServerStartDependencies } from './types';
import { MANAGED_WORKFLOW_OWNER } from './web_crawl/schedule_service';
import { registerWebCrawlTask } from './web_crawl/task';
import { getWebCrawlStepDefinition } from './web_crawl/workflow_step';

export class WebCrawlerPlugin implements Plugin<
  void,
  void,
  WebCrawlerServerSetupDependencies,
  WebCrawlerServerStartDependencies
> {
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(
    core: CoreSetup<WebCrawlerServerStartDependencies>,
    {
      features,
      taskManager,
      workflowsExtensions,
      workflowsManagement,
    }: WebCrawlerServerSetupDependencies
  ) {
    // Only grants access to the page. Index privileges decide what a user can crawl.
    features.registerElasticsearchFeature({
      id: MANAGEMENT_APP_ID,
      management: { data: [MANAGEMENT_APP_ID] },
      privileges: [{ requiredClusterPrivileges: ['monitor'], ui: [] }],
    });

    registerWebCrawlTask({ core, taskManager, logger: this.logger });
    const router = core.http.createRouter();
    registerWebCrawlRoutes(router, this.logger, core.getStartServices);
    registerWebCrawlScheduleRoutes(
      router,
      this.logger,
      core.getStartServices,
      workflowsManagement?.management
    );

    workflowsExtensions?.registerManagedWorkflowOwner(MANAGED_WORKFLOW_OWNER);
    workflowsExtensions?.registerStepDefinition(async () => {
      const [{ featureFlags }] = await core.getStartServices();
      // oxlint-disable-next-line @kbn/eslint/no_feature_flag_snapshot -- steps are registered once, at startup
      const isEnabled = await firstValueFrom(
        featureFlags.getBooleanValue$(WEB_CRAWLER_ENABLED_FLAG, false)
      );
      return isEnabled
        ? getWebCrawlStepDefinition({
            getStartServices: core.getStartServices,
            logger: this.logger,
          })
        : undefined;
    });
  }

  public start(_core: CoreStart, plugins: WebCrawlerServerStartDependencies) {
    if (plugins.workflowsExtensions) {
      // Signals startup completion so Workflows runs auto-upgrades for dynamic crawl schedules.
      void plugins.workflowsExtensions
        .initManagedWorkflowsClient(MANAGED_WORKFLOW_OWNER)
        .then((client) => client.ready())
        .catch((error) => {
          this.logger.warn(
            `Could not initialize Web Crawler managed workflows: ${error instanceof Error ? error.message : String(error)}`
          );
        });
    }
  }

  public stop() {}
}
