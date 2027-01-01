/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { distinctUntilChanged, map } from 'rxjs';
import { AppStatus } from '@kbn/core-application-browser';
import { CoreStart, useService } from '@kbn/core-di-browser';
import useObservable from 'react-use/lib/useObservable';

/** Id of the classic rules app registered by `triggers_actions_ui`, not the Alerting v2 rules pages. */
const CLASSIC_RULES_APP_ID = 'rules';

/**
 * Whether the classic `rules` app (`/app/rules`, registered by `triggers_actions_ui`) is accessible
 * to the user. It is the destination for creating classic (v1) rules, and is not the Alerting v2
 * rules app. It is not accessible when the Rules management capability is missing, or when the app
 * is not registered (`xpack.triggersActionsUi.rules.enabled: false`).
 */
export const useIsClassicRulesAppAccessible = (): boolean => {
  const { applications$ } = useService(CoreStart('application'));
  const isAccessible$ = useMemo(
    () =>
      applications$.pipe(
        map(
          (applications) => applications.get(CLASSIC_RULES_APP_ID)?.status === AppStatus.accessible
        ),
        distinctUntilChanged()
      ),
    [applications$]
  );

  return useObservable(isAccessible$, false);
};
