/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Plugin } from '@kbn/core/public';
import { firstValueFrom } from 'rxjs';
import { WEB_CRAWLER_ENABLED_FLAG } from '../common/constants';
import type { WebCrawlerSetupDependencies } from './types';

export class WebCrawlerPlugin implements Plugin<void, void, WebCrawlerSetupDependencies> {
  public setup(core: CoreSetup, { workflowsExtensions }: WebCrawlerSetupDependencies) {
    workflowsExtensions?.registerStepDefinition(async () => {
      const [{ featureFlags }] = await core.getStartServices();
      // oxlint-disable-next-line @kbn/eslint/no_feature_flag_snapshot -- steps are registered once, at startup
      const isEnabled = await firstValueFrom(
        featureFlags.getBooleanValue$(WEB_CRAWLER_ENABLED_FLAG, false)
      );
      if (!isEnabled) {
        return undefined;
      }
      const { webCrawlStepDefinition } = await import('./web_crawl_step');
      return webCrawlStepDefinition;
    });
  }

  public start() {}

  public stop() {}
}
