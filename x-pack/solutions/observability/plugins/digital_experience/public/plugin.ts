/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, ReplaySubject, map, take } from 'rxjs';
import type {
  AppMountParameters,
  AppUpdater,
  CoreSetup,
  CoreStart,
  Plugin,
} from '@kbn/core/public';
import { AppStatus, DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../common/feature';
import { DIGITAL_EXPERIENCE_ENABLED_FLAG } from '../common/feature_flags';
import { DigitalExperienceLocatorDefinition } from '../common/locator';
import { hasDigitalExperienceAccess } from './capabilities';
import { APPLICATIONS_LABEL, DIGITAL_EXPERIENCE_LABEL } from './labels';
import type { DigitalExperienceSetupDeps, DigitalExperienceStartDeps } from './types';

export class DigitalExperiencePlugin implements Plugin<
  void,
  void,
  DigitalExperienceSetupDeps,
  DigitalExperienceStartDeps
> {
  private readonly appUpdater$ = new BehaviorSubject<AppUpdater>(() => ({}));
  /** Whether this user sees Digital Experience, decided once per page load in `start`. */
  private readonly isVisible$ = new ReplaySubject<boolean>(1);
  private registerAlertRuleBuilder?: () => Promise<void>;

  public setup(core: CoreSetup<DigitalExperienceStartDeps>, plugins: DigitalExperienceSetupDeps) {
    const { alertingVTwo } = plugins;
    if (alertingVTwo) {
      this.registerAlertRuleBuilder = async () => {
        const { createAlertRuleBuilder } =
          await import('./pages/alerts/rule_builder/alert_rule_builder');
        alertingVTwo.registerRuleBuilder(
          createAlertRuleBuilder(async () => {
            const [coreStart, pluginsStart] = await core.getStartServices();
            return {
              ...coreStart,
              ...pluginsStart,
              validateEmailAddresses: plugins.actions?.validateEmailAddresses,
            };
          })
        );
      };
    }

    // Also registered on the server, which creates the short URLs that name it.
    plugins.share.url.locators.create(new DigitalExperienceLocatorDefinition());

    // The loader keeps the step, and zod with it, out of the plugin's main bundle.
    plugins.workflowsExtensions?.registerStepDefinition(() =>
      import('./step_types/get_scorecard_report_step').then(
        ({ getScorecardReportStepDefinition }) => getScorecardReportStepDefinition
      )
    );
    plugins.workflowsExtensions?.registerStepDefinition(() =>
      import('./step_types/render_scorecard_pdf_step').then(
        ({ renderScorecardPdfStepDefinition }) => renderScorecardPdfStepDefinition
      )
    );

    plugins.observabilityShared.navigation.registerSections(
      this.isVisible$.pipe(
        map((isVisible) =>
          isVisible
            ? [
                {
                  label: DIGITAL_EXPERIENCE_LABEL,
                  sortKey: 600,
                  entries: [
                    {
                      label: APPLICATIONS_LABEL,
                      app: DIGITAL_EXPERIENCE_FEATURE_ID,
                      path: '/',
                      // Every page belongs to Applications; `path: '/'` alone misses the app root,
                      // whose router path is '' when the URL has no trailing slash.
                      matchPath: () => true,
                    },
                  ],
                },
              ]
            : []
        )
      )
    );

    core.application.register({
      id: DIGITAL_EXPERIENCE_FEATURE_ID,
      title: DIGITAL_EXPERIENCE_LABEL,
      order: 8500,
      euiIconType: 'logoObservability',
      category: DEFAULT_APP_CATEGORIES.observability,
      updater$: this.appUpdater$,
      keywords: ['RUM', 'Real User Monitoring', 'digital experience', 'web performance'],
      async mount(appMountParameters: AppMountParameters) {
        const [{ renderApp }, [coreStart, pluginsStart]] = await Promise.all([
          import('./application/render_app'),
          core.getStartServices(),
        ]);

        return renderApp({
          core: coreStart,
          pluginsStart,
          appMountParameters,
          validateEmailAddresses: plugins.actions?.validateEmailAddresses,
        });
      },
    });
  }

  public start(core: CoreStart, { ux }: DigitalExperienceStartDeps) {
    core.featureFlags
      .getBooleanValue$(DIGITAL_EXPERIENCE_ENABLED_FLAG, false)
      .pipe(take(1))
      .subscribe((isEnabled) => {
        const isVisible = isEnabled && hasDigitalExperienceAccess(core.application.capabilities);
        this.isVisible$.next(isVisible);
        if (!isVisible) {
          this.appUpdater$.next(() => ({ status: AppStatus.inaccessible }));
          return;
        }

        this.appUpdater$.next(() => ({ status: AppStatus.accessible }));
        this.registerAlertRuleBuilder?.();
        // Only users who can use Digital Experience lose the legacy User Experience entry.
        ux?.hideLegacyNavigation();
      });
  }

  public stop() {}
}
