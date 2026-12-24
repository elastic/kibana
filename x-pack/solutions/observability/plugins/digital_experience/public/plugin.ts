/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Suspense, createElement, lazy } from 'react';
import { BehaviorSubject, ReplaySubject, map, take } from 'rxjs';
import type { EpisodeDetailsExtensionProps } from '@kbn/alerting-v2-episodes-ui/episode_details_extensions';
import type {
  AppMountParameters,
  AppUpdater,
  CoreSetup,
  CoreStart,
  Plugin,
} from '@kbn/core/public';
import { AppStatus, DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
import { ProjectRoutingAccess } from '@kbn/cps-utils';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../common/feature';
import { DIGITAL_EXPERIENCE_ENABLED_FLAG } from '../common/feature_flags';
import { DigitalExperienceLocatorDefinition } from '../common/locator';
import { DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE } from '../common/types/alerts';
import { hasDigitalExperienceAccess } from './capabilities';
import { APPLICATIONS_LABEL, DIGITAL_EXPERIENCE_LABEL } from './labels';
import type { DigitalExperienceSetupDeps, DigitalExperienceStartDeps } from './types';

const LazyDigitalExperienceEpisodeExtension = lazy(() =>
  import('./pages/alerts/digital_experience_episode_extension').then(
    ({ DigitalExperienceEpisodeExtension }) => ({
      default: DigitalExperienceEpisodeExtension,
    })
  )
);

const DigitalExperienceEpisodeExtensionEntry = (props: EpisodeDetailsExtensionProps) =>
  createElement(
    Suspense,
    { fallback: null },
    createElement(LazyDigitalExperienceEpisodeExtension, props)
  );

export class DigitalExperiencePlugin implements Plugin<
  void,
  void,
  DigitalExperienceSetupDeps,
  DigitalExperienceStartDeps
> {
  private readonly appUpdater$ = new BehaviorSubject<AppUpdater>(() => ({}));
  /** Whether this user sees Digital Experience, decided once per page load in `start`. */
  private readonly isVisible$ = new ReplaySubject<boolean>(1);

  public setup(core: CoreSetup<DigitalExperienceStartDeps>, plugins: DigitalExperienceSetupDeps) {
    // Also registered on the server, which creates the short URLs that name it.
    plugins.share.url.locators.create(new DigitalExperienceLocatorDefinition());

    plugins.alertingVTwo?.registerEpisodeDetailsExtension({
      id: 'digital-experience-view',
      artifactType: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
      render: DigitalExperienceEpisodeExtensionEntry,
    });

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

  public start(core: CoreStart, { ux, cps }: DigitalExperienceStartDeps) {
    // Cross-project search routes the views by the space, so the picker only shows it: a choice
    // made there would reach the browser's searches and not the routes'.
    cps?.cpsManager?.registerAppAccess(
      DIGITAL_EXPERIENCE_FEATURE_ID,
      () => ProjectRoutingAccess.READONLY
    );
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
        // Only users who can use Digital Experience lose the legacy User Experience entry.
        ux?.hideLegacyNavigation();
      });
  }

  public stop() {}
}
