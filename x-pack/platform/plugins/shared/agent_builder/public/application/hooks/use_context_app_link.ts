/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { map } from 'rxjs';
import { AppStatus } from '@kbn/core/public';
import { CONTEXT_ENGINE_APP_ID } from '@kbn/deeplinks-context-engine';
import { useKibana } from './use_kibana';

export interface ContextAppLink {
  href: string;
  title: string;
}

/** Returns a link to the Context app, or undefined when the app is not open to the current user. */
export const useContextAppLink = (): ContextAppLink | undefined => {
  const {
    services: { application },
  } = useKibana();

  const contextAppLink$ = useMemo(
    () =>
      application.applications$.pipe(
        map((applications): ContextAppLink | undefined => {
          const contextApp = applications.get(CONTEXT_ENGINE_APP_ID);
          if (!contextApp || contextApp.status !== AppStatus.accessible) {
            return undefined;
          }
          return {
            href: application.getUrlForApp(CONTEXT_ENGINE_APP_ID),
            title: contextApp.title,
          };
        })
      ),
    [application]
  );

  return useObservable(contextAppLink$, undefined);
};
