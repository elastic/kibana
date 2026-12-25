/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, Subscription } from 'rxjs';
import type { AppMountParameters, CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { WORKFLOW_FORM_APP_ROUTE } from '@kbn/workflows/common/forms';
import { parseWorkflowFormLocation, getStableWorkflowFormPath } from '../common';

/**
 * Registers the chromeless app behind a workflow form URL and a `waitForInput` form URL. The plugin
 * loads on anonymous pages, so a visitor without a Kibana session gets the form.
 */
export class WorkflowsFormsPlugin implements Plugin {
  private readonly pageUrl$ = new BehaviorSubject<{ page_url?: string }>({});
  private readonly subscriptions = new Subscription();

  public setup(core: CoreSetup): void {
    // Anonymous paths match exactly, and every form URL is unique. Register the current one, so
    // core loads default capabilities and the security plugin does not send the visitor to log in.
    const currentPath = core.http.basePath.remove(window.location.pathname);
    if (parseWorkflowFormLocation(currentPath, window.location.search)) {
      core.http.anonymousPaths.register(currentPath);
      // The URL holds the form secret or the resume token. Core sets the `Referrer-Policy` header for every route, so
      // the form sets its own policy, and later requests and links send no `Referer`.
      const referrerPolicy = document.createElement('meta');
      referrerPolicy.name = 'referrer';
      referrerPolicy.content = 'no-referrer';
      document.head.prepend(referrerPolicy);
    }

    // Every form has its own path, and core adds the path to every telemetry event as `page_url`.
    // This provider reports one stable path per page type, so events group by page and link IDs
    // are not stored. Providers merge in registration order and core registers first, so this
    // value wins on a form. An `undefined` value keeps the core value on every other page.
    this.pageUrl$.next({ page_url: getStableWorkflowFormPath(currentPath) });
    core.analytics.registerContextProvider({
      name: 'workflowsFormsPageUrl',
      context$: this.pageUrl$,
      schema: {
        page_url: {
          type: 'text',
          _meta: {
            description: 'The page url of a workflow form, one stable path per page type',
            optional: true,
          },
        },
      },
    });

    // Core sends the execution context `url`, by default the real path, in the `x-kbn-context`
    // header of every request, and resets it when the current app changes. Set the stable path
    // again after each reset.
    this.subscriptions.add(
      core.executionContext.context$.subscribe(({ url }) => {
        const stablePath = getStableWorkflowFormPath(
          core.http.basePath.remove(window.location.pathname)
        );
        const stableUrl = stablePath && core.http.basePath.prepend(stablePath);
        if (stableUrl && url !== stableUrl) {
          core.executionContext.set({ url: stableUrl });
        }
      })
    );

    core.application.register({
      id: 'workflowsForms',
      title: i18n.translate('workflowsForms.appTitle', { defaultMessage: 'Workflow form' }),
      appRoute: WORKFLOW_FORM_APP_ROUTE,
      chromeless: true,
      visibleIn: [],
      mount: async ({ element }: AppMountParameters) => {
        const [[coreStart], { renderFormApp }] = await Promise.all([
          core.getStartServices(),
          import('./form_app/form_app'),
        ]);
        return renderFormApp(coreStart, element);
      },
    });
  }

  public start(core: CoreStart): void {
    this.subscriptions.add(
      core.application.currentLocation$.subscribe((location) =>
        this.pageUrl$.next({ page_url: getStableWorkflowFormPath(location) })
      )
    );
  }

  public stop(): void {
    this.subscriptions.unsubscribe();
  }
}
