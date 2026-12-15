/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMountParameters } from '@kbn/core-application-browser';
import type { CoreSetup } from '@kbn/core-lifecycle-browser';
import type { AppUpdater } from '@kbn/core/public';
import type { Observable } from 'rxjs';
import {
  AGENT_BUILDER_FULL_TITLE,
  AGENTBUILDER_APP_ID,
  ARC_ROOT_PATH,
  ARC_ROOT_REDIRECT_APP_ID,
} from '../../common/features';
import type { AgentBuilderStartDependencies } from '../types';

/** Registers a hidden app at `/app/arc` itself that only redirects into the Arc app. */
export const registerArcRootRedirectApp = ({
  core,
  updater$,
}: {
  core: CoreSetup<AgentBuilderStartDependencies>;
  updater$: Observable<AppUpdater>;
}): void => {
  core.application.register({
    id: ARC_ROOT_REDIRECT_APP_ID,
    appRoute: ARC_ROOT_PATH,
    exactRoute: true,
    title: AGENT_BUILDER_FULL_TITLE,
    visibleIn: [],
    updater$,
    async mount({ history }: AppMountParameters) {
      const [coreStart] = await core.getStartServices();
      const { search, hash, state } = history.location;

      await coreStart.application.navigateToApp(AGENTBUILDER_APP_ID, {
        path: `${search}${hash}`,
        state,
        replace: true,
      });

      return () => {};
    },
  });
};
