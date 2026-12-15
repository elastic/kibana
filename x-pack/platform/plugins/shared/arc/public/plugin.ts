/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, combineLatest, type Subscription } from 'rxjs';
import {
  AppStatus,
  type AppMountParameters,
  type AppUpdater,
  type CoreSetup,
  type Plugin,
} from '@kbn/core/public';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core-application-common';
import { ARC_APP_ID, ARC_APP_PATH, ARC_APP_TITLE } from './constants';
import { ArcAppsRegistry } from './services/arc_apps_registry';
import type { ArcPluginSetup, ArcPluginStart } from './types';

export class ArcPlugin implements Plugin<ArcPluginSetup, ArcPluginStart> {
  private readonly registry = new ArcAppsRegistry();
  private readonly appUpdater$ = new BehaviorSubject<AppUpdater>(() => ({}));
  private appUpdaterSubscription?: Subscription;

  setup(core: CoreSetup): ArcPluginSetup {
    const { registry } = this;

    core.application.register({
      id: ARC_APP_ID,
      appRoute: ARC_APP_PATH,
      category: DEFAULT_APP_CATEGORIES.enterpriseSearch,
      title: ARC_APP_TITLE,
      euiIconType: 'logoElasticsearch',
      order: 2060,
      visibleIn: ['classicSideNav', 'projectSideNav', 'globalSearch'],
      keywords: ['agent builder', 'ai agent', 'chat agent'],
      updater$: this.appUpdater$,
      deepLinks: [],
      async mount({ element, history }: AppMountParameters) {
        const [{ mountArcShell }, [coreStart]] = await Promise.all([
          import('./shell'),
          core.getStartServices(),
        ]);

        coreStart.chrome.docTitle.change(ARC_APP_TITLE);

        return mountArcShell({
          core: coreStart,
          element,
          history,
          appId: ARC_APP_ID,
          appTitle: ARC_APP_TITLE,
          hostedApps: registry,
          residentApp: registry.getResidentApp(),
        });
      },
    });

    return {};
  }

  start(): ArcPluginStart {
    this.appUpdaterSubscription = combineLatest([
      this.registry.getDeepLinks$(),
      this.registry.getIsAnyAppAvailable$(),
    ]).subscribe(([deepLinks, isAnyAppAvailable]) => {
      this.appUpdater$.next(() => ({
        deepLinks,
        status: isAnyAppAvailable ? AppStatus.accessible : AppStatus.inaccessible,
      }));
    });

    return {
      registerResidentApp: (registration) => this.registry.registerResidentApp(registration),
      registerHostedApp: (registration) => this.registry.registerHostedApp(registration),
    };
  }

  stop(): void {
    this.appUpdaterSubscription?.unsubscribe();
  }
}
