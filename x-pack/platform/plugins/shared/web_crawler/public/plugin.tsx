/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppDeepLinkLocations, CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { ManagementApp } from '@kbn/management-plugin/public';
import type { Subscription } from 'rxjs';
import { ReplaySubject, firstValueFrom } from 'rxjs';
import { MANAGEMENT_APP_ID, WEB_CRAWLER_ENABLED_FLAG } from '../common/constants';
import type { WebCrawlerSetupDependencies, WebCrawlerStartDependencies } from './types';

const APP_TITLE = i18n.translate('xpack.webCrawler.appTitle', { defaultMessage: 'Web Crawls' });

export class WebCrawlerPlugin implements Plugin<
  void,
  void,
  WebCrawlerSetupDependencies,
  WebCrawlerStartDependencies
> {
  private app?: ManagementApp;
  private readonly visibleIn$ = new ReplaySubject<AppDeepLinkLocations[]>(1);
  private flagSubscription?: Subscription;

  public setup(
    core: CoreSetup<WebCrawlerStartDependencies>,
    { management, workflowsExtensions }: WebCrawlerSetupDependencies
  ) {
    this.app = management.sections.section.data.registerApp({
      id: MANAGEMENT_APP_ID,
      title: APP_TITLE,
      order: 9,
      keywords: ['web crawler', 'crawl', 'search'],
      visibleIn$: this.visibleIn$,
      mount: async (params) => {
        const [coreStart, startDependencies] = await core.getStartServices();
        coreStart.chrome.docTitle.change(APP_TITLE);
        params.setBreadcrumbs([{ text: APP_TITLE }]);
        const { renderApp } = await import('./application');
        return renderApp({ ...coreStart, ...startDependencies }, params.element);
      },
    });
    this.app.disable();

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

  public start({ application, featureFlags }: CoreStart) {
    const canShow = application.capabilities.management.data?.[MANAGEMENT_APP_ID] === true;
    this.flagSubscription = featureFlags
      .getBooleanValue$(WEB_CRAWLER_ENABLED_FLAG, false)
      .subscribe((isEnabled) => {
        const isVisible = isEnabled && canShow;
        if (isVisible) {
          this.app?.enable();
        } else {
          this.app?.disable();
        }
        // Management rebuilds its deep links on each emission, which updates the nav link
        this.visibleIn$.next(isVisible ? ['globalSearch', 'projectSideNav'] : []);
      });
  }

  public stop() {
    this.flagSubscription?.unsubscribe();
  }
}
