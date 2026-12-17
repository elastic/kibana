/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMountParameters, CoreSetup, Plugin } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { WORKFLOW_FORM_APP_ROUTE } from '@kbn/workflows/common/forms';
import { parseWorkflowFormLocation } from '../common';

/**
 * Registers the chromeless app behind a workflow form URL and a `waitForInput` form URL. The plugin
 * loads on anonymous pages, so a visitor without a Kibana session gets the form.
 */
export class WorkflowsFormsPlugin implements Plugin {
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

  public start(): void {}

  public stop(): void {}
}
