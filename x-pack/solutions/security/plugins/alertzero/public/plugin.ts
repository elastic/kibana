/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AppStatus,
  DEFAULT_APP_CATEGORIES,
  type AppUpdater,
  type CoreSetup,
  type CoreStart,
  type Plugin,
  type PluginInitializerContext,
} from '@kbn/core/public';
import type { Logger } from '@kbn/logging';
import { i18n } from '@kbn/i18n';
import {
  BehaviorSubject,
  ReplaySubject,
  Subject,
  combineLatest,
  distinctUntilChanged,
  filter,
  map,
  startWith,
  take,
  type Subscription,
} from 'rxjs';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import {
  ALERTZERO_FEATURE_ID,
  ALERTZERO_APP_ID,
  ALERTZERO_APP_PATH,
  ALERTZERO_ENABLED_SETTING_ID,
} from '@kbn/alertzero-common';
import React from 'react';
import { getSubscriptionAvailability, type SubscriptionAvailability } from '../common/availability';
import { getAlertZeroDeepLinks } from './deep_links';
import { isSpaceSupported$ } from './is_space_supported';
import { registerAlertZeroAttachmentTypesUI } from './agent_builder/attachment_types';
import { registerAlertZeroPublicStepDefinitions } from './step_types';
import { createTrailFlyoutOpener } from './trail_flyout_opener';
import type {
  AlertZeroClientConfig,
  AlertZeroPublicSetup,
  AlertZeroPublicStart,
  AlertZeroSetupDependencies,
  AlertZeroStartDependencies,
} from './types';

// Kept as a literal rather than `ALERTZERO_PLUGIN_NAME`: the i18n extractor only reads
// string literals, so a constant reference here would silently drop the message.
const APP_TITLE = i18n.translate('xpack.alertzero.appTitle', {
  defaultMessage: 'AlertZero',
});

export class AlertZeroPublicPlugin implements Plugin<
  AlertZeroPublicSetup,
  AlertZeroPublicStart,
  AlertZeroSetupDependencies,
  AlertZeroStartDependencies
> {
  private readonly config: AlertZeroClientConfig;
  private readonly isServerless: boolean;
  private readonly serverlessTierAvailable$ = new BehaviorSubject(false);
  private readonly availability$ = new BehaviorSubject<SubscriptionAvailability>('loading');
  private readonly spaceSupported$ = new ReplaySubject<boolean>(1);
  /** False until `start()` has resolved every availability input, and for good while the plugin is disabled. */
  private readonly trailAvailable$ = new BehaviorSubject(false);
  private availabilitySubscription?: Subscription;
  private spaceSupportedSubscription?: Subscription;
  private attachmentRegistration?: Subscription;
  private startServices?: { core: CoreStart; startDeps: AlertZeroStartDependencies };
  private readonly startContract: AlertZeroPublicStart;
  private statusSubscription?: Subscription;
  private trailAvailableSubscription?: Subscription;
  private readonly logger: Logger;
  /**
   * Allows `start()` to push updated deep links (with capability-resolved visibility)
   * after capabilities become available, without re-registering the application.
   */
  private readonly appUpdater$ = new Subject<AppUpdater>();
  private uiEventsRegistered = false;

  constructor(context: PluginInitializerContext<AlertZeroClientConfig>) {
    this.config = context.config.get();
    this.isServerless = context.env.packageInfo.buildFlavor === 'serverless';
    this.logger = context.logger.get();
    this.startContract = {
      trailAvailable$: this.trailAvailable$.asObservable(),
      setServerlessTierAvailable: (available) => this.serverlessTierAvailable$.next(available),
      openTrailFlyout: createTrailFlyoutOpener({
        getServices: () => this.startServices,
        // Dynamic, like the application mount: the flyout UI stays out of the page-load bundle.
        loadHost: () => import('./pages/trails/open_trail_flyout'),
        logger: this.logger,
      }),
    };
  }

  public setup(
    coreSetup: CoreSetup<AlertZeroStartDependencies, AlertZeroPublicStart>,
    { workflowsExtensions }: AlertZeroSetupDependencies
  ): AlertZeroPublicSetup {
    if (!this.config.enabled) {
      return { enabled: false };
    }

    registerAlertZeroPublicStepDefinitions(workflowsExtensions);

    coreSetup.application.register({
      id: ALERTZERO_APP_ID,
      title: APP_TITLE,
      appRoute: ALERTZERO_APP_PATH,
      category: DEFAULT_APP_CATEGORIES.security,
      euiIconType: 'productAlertZero',
      // Inaccessible until the per-space setting is on. Core then empties `visibleIn` and
      // `deepLinks` for us, which is what removes the AlertZero nodes from the Security
      // navigation tree — those trees hold no check of their own.
      status: AppStatus.inaccessible,
      // Not `classicSideNav`: the Classic nav lists AlertZero's pages as deep links (see `getAlertZeroDeepLinks`).
      visibleIn: ['projectSideNav', 'globalSearch'],
      // Initial deep links without capability filtering — capabilities are not available at
      // setup. `start()` emits an update via appUpdater$ once capabilities are known.
      deepLinks: getAlertZeroDeepLinks(),
      updater$: this.appUpdater$,
      mount: async (params) => {
        const [coreStart, startDeps] = await coreSetup.getStartServices();
        const [{ renderApp }, { registerAlertZeroUiEvents }] = await Promise.all([
          import('./application'),
          import('./telemetry/register_ui_events'),
        ]);
        // Every AlertZero UI event is reported from inside the app, so registering on its first
        // mount keeps the event schemas out of the page-load bundle. Registering twice throws.
        if (!this.uiEventsRegistered) {
          registerAlertZeroUiEvents(coreSetup.analytics);
          this.uiEventsRegistered = true;
        }
        return renderApp({
          coreStart,
          startDeps,
          params,
          availability$: this.availability$,
          spaceSupported$: this.spaceSupported$,
          isServerless: this.isServerless,
        });
      },
    });

    return { enabled: true };
  }

  public start(core: CoreStart, startDeps: AlertZeroStartDependencies): AlertZeroPublicStart {
    if (!this.config.enabled) {
      return this.startContract;
    }

    this.startServices = { core, startDeps };
    this.availabilitySubscription = combineLatest([
      startDeps.licensing.license$.pipe(startWith(undefined)),
      this.serverlessTierAvailable$,
    ])
      .pipe(
        map(([license, serverlessTierAvailable]) =>
          getSubscriptionAvailability({
            isServerless: this.isServerless,
            serverlessTierAvailable,
            license,
          })
        )
      )
      .subscribe(this.availability$);

    const canRead = core.application.capabilities[ALERTZERO_FEATURE_ID]?.show === true;
    const settingEnabled$ = core.uiSettings.get$<boolean>(ALERTZERO_ENABLED_SETTING_ID, false);
    this.spaceSupportedSubscription = isSpaceSupported$({
      isServerless: this.isServerless,
      spaces: startDeps.spaces,
    }).subscribe(this.spaceSupported$);
    // An unsupported space keeps the app accessible, whatever the setting is, so a direct URL
    // shows an explanation instead of core's generic "Application unavailable" page. Navigation
    // and deep links stay hidden.
    this.statusSubscription = combineLatest([
      settingEnabled$,
      this.availability$,
      this.spaceSupported$,
    ]).subscribe(([settingEnabled, availability, spaceSupported]) => {
      const showNavigation =
        settingEnabled && spaceSupported && canRead && availability === 'available';
      this.appUpdater$.next(() => ({
        status: settingEnabled || !spaceSupported ? AppStatus.accessible : AppStatus.inaccessible,
        visibleIn: showNavigation ? ['projectSideNav', 'globalSearch'] : [],
        deepLinks: showNavigation ? getAlertZeroDeepLinks(core.application.capabilities) : [],
      }));
    });

    // The trail is reachable by the same conditions as the navigation entries (the kill switch is
    // already known to be on here): the per-space setting, a supported space, the subscription and the
    // capability to read. The trail routes answer 404 or 403 otherwise.
    this.trailAvailableSubscription?.unsubscribe();
    this.trailAvailableSubscription = combineLatest([
      settingEnabled$,
      this.availability$,
      this.spaceSupported$,
    ])
      .pipe(
        map(
          ([settingEnabled, availability, spaceSupported]) =>
            settingEnabled && spaceSupported && canRead && availability === 'available'
        ),
        distinctUntilChanged()
      )
      .subscribe((isAvailable) => this.trailAvailable$.next(isAvailable));

    const { agentBuilder } = startDeps;
    if (!agentBuilder || !startDeps.agenticInvestigations || !startDeps.proposals) {
      return this.startContract;
    }
    const canAccess$ = combineLatest([
      settingEnabled$,
      this.availability$,
      this.spaceSupported$,
    ]).pipe(
      map(
        ([enabled, availability, spaceSupported]) =>
          enabled && spaceSupported && canRead && availability === 'available'
      )
    );

    // Space id comes from the base path so registration starts synchronously.
    const { spaceId } = getSpaceIdFromPath(
      core.http.basePath.get(),
      core.http.basePath.serverBasePath
    );

    const AttachmentAccessBoundary = React.lazy(async () => {
      const [{ KibanaContextProvider }, { AccessBoundary }] = await Promise.all([
        import('@kbn/kibana-react-plugin/public'),
        import('./components/access_boundary'),
      ]);
      const services = { ...core, ...startDeps };
      const Boundary: React.FC<React.PropsWithChildren> = ({ children }) =>
        React.createElement(
          KibanaContextProvider,
          { services },
          React.createElement(
            AccessBoundary,
            {
              availability$: this.availability$,
              spaceSupported$: this.spaceSupported$,
              serviceAccountsEnabled: core.security.serviceAccounts.isEnabled(),
            },
            children
          )
        );
      return { default: Boundary };
    });

    this.attachmentRegistration = canAccess$.pipe(filter(Boolean), take(1)).subscribe(() => {
      registerAlertZeroAttachmentTypesUI(agentBuilder.attachments, {
        AccessBoundary: AttachmentAccessBoundary,
        http: core.http,
        navigation: {
          share: startDeps.share,
          spaceId,
          prependPath: (path) => core.http.basePath.prepend(path),
          getUrlForApp: core.application.getUrlForApp,
        },
      }).catch((error) => {
        this.logger.error('Failed to register AlertZero attachment UI definitions', error);
      });
    });

    return this.startContract;
  }

  public stop() {
    this.availabilitySubscription?.unsubscribe();
    this.spaceSupportedSubscription?.unsubscribe();
    this.attachmentRegistration?.unsubscribe();
    this.statusSubscription?.unsubscribe();
    this.trailAvailableSubscription?.unsubscribe();
  }
}
