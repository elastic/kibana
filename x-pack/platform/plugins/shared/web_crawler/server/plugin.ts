/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import { firstValueFrom } from 'rxjs';
import { MANAGEMENT_APP_ID, WEB_CRAWLER_ENABLED_FLAG } from '../common/constants';
import { registerWebCrawlRoutes } from './routes/web_crawl';
import type { WebCrawlerServerSetupDependencies, WebCrawlerServerStartDependencies } from './types';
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
    { features, taskManager, workflowsExtensions }: WebCrawlerServerSetupDependencies
  ) {
    // Only grants access to the page. Index privileges decide what a user can crawl.
    features.registerElasticsearchFeature({
      id: MANAGEMENT_APP_ID,
      management: { data: [MANAGEMENT_APP_ID] },
      privileges: [{ requiredClusterPrivileges: ['monitor'], ui: [] }],
    });

    registerWebCrawlTask({ core, taskManager, logger: this.logger });
    registerWebCrawlRoutes(core.http.createRouter(), this.logger, core.getStartServices);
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

  public start() {}

  public stop() {}
}
