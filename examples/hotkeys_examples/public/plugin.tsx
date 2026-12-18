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
import { GLOBAL_HOTKEY_ID, GLOBAL_HOTKEY_KEYS } from './constants';

interface SetupDeps {
  developerExamples: DeveloperExamplesSetup;
}

export class HotkeysExamplesPlugin implements Plugin<void, void, SetupDeps> {
  public setup(core: CoreSetup, deps: SetupDeps) {
    core.application.register({
      id: 'hotkeysExamples',
      title: 'Hotkeys Examples',
      async mount({ element, history }: AppMountParameters) {
        const [coreStart] = await core.getStartServices();
        const { App } = await import('./app');

        ReactDOM.render(
          coreStart.rendering.addContext(
            <App hotkeys={coreStart.hotkeys} http={coreStart.http} history={history} />
          ),
          element
        );
        return () => ReactDOM.unmountComponentAtNode(element);
      },
    });

    deps.developerExamples.register({
      appId: 'hotkeysExamples',
      title: 'Hotkeys Service Examples',
      description: 'Demonstrates registering, scoping and discovering keyboard shortcuts',
    });
  }

  public start(core: CoreStart) {
    // A `global` hotkey that is registered when the plugin starts lives for the whole session, so
    // it fires in every app, not only in this one. Try it from Discover.
    core.hotkeys.register({
      id: GLOBAL_HOTKEY_ID,
      keys: GLOBAL_HOTKEY_KEYS,
      label: 'Say hello from anywhere',
      description: 'Registered by the hotkeys examples plugin when it starts',
      scope: 'global',
      group: 'Hotkeys examples',
      handler: () => core.notifications.toasts.addInfo('Hello from the hotkeys examples plugin'),
    });

    return {};
  }

  public stop() {}
}
