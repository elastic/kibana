/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { TERMINAL_CI_RUN_STATES, type CiRunSummary } from '../../common/ci_runs/ci_runs';

const getFinishedTitle = (buildNumber: number, state: string) =>
  i18n.translate('xpack.evals.onDemandRuns.runFinishedToast', {
    defaultMessage: 'On-demand build #{buildNumber} finished: {state}',
    values: { buildNumber, state },
  });

/** Shows a toast when a run that was in progress while this page was open finishes. */
export const useRunFinishedToasts = (
  runs: ReadonlyArray<Pick<CiRunSummary, 'number' | 'state'>>
) => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const previousStates = useRef(new Map<number, string>());

  useEffect(() => {
    for (const { number, state } of runs) {
      const previous = previousStates.current.get(number);
      const finishedNow =
        previous !== undefined &&
        !TERMINAL_CI_RUN_STATES.has(previous) &&
        TERMINAL_CI_RUN_STATES.has(state);
      if (finishedNow) {
        const title = getFinishedTitle(number, state);
        if (state === 'passed') {
          toasts?.addSuccess(title);
        } else {
          toasts?.addWarning(title);
        }
      }
      previousStates.current.set(number, state);
    }
  }, [runs, toasts]);
};
