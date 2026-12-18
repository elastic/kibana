/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import ReactDOM from 'react-dom';
import type { AppMountParameters, CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { DeveloperExamplesSetup } from '@kbn/developer-examples-plugin/public';

interface SetupDeps {
  developerExamples: DeveloperExamplesSetup;
}

export class ResponsiveExamplesPlugin implements Plugin<void, void, SetupDeps> {
  public setup(core: CoreSetup, deps: SetupDeps): void {
    core.application.register({
      id: 'responsiveExamples',
      title: 'Responsive Examples',
      async mount({ element }: AppMountParameters) {
        const [{ App }, [coreStart]] = await Promise.all([
          import('./components/app'),
          core.getStartServices(),
        ]);

        ReactDOM.render(coreStart.rendering.addContext(<App core={coreStart} />), element);
        return () => ReactDOM.unmountComponentAtNode(element);
      },
    });

    deps.developerExamples.register({
      appId: 'responsiveExamples',
      title: 'Responsive Container Queries Examples',
      description:
        'Exercises EuiBreakpointContainer edge cases: push/overlay/nested flyouts, portals, DatePicker, nested containers, cross-root scopes, and sticky/fixed elements.',
    });
  }

  public start(_core: CoreStart) {}

  public stop() {}
}
