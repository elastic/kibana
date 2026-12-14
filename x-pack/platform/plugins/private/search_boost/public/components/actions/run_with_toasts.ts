/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryClient } from '@kbn/react-query';
import type { BoostLists } from '../../api';
import { BOOST_QUERY_KEYS } from '../../api';
import type { SearchBoostServices } from '../../types';
import type { ErrorToastInput } from '../error_details/show_error_toast';
import { showErrorToast } from '../error_details/show_error_toast';

export interface ActionContext {
  services: SearchBoostServices;
  queryClient: QueryClient;
  /** Runs once the action succeeds and its success toast shows. */
  onDone?: () => void;
}

interface RunWithToastsOptions {
  run: () => Promise<void>;
  /** Shows the change in the lists right away, without waiting for them to load again. */
  updateLists?: (lists: BoostLists) => BoostLists;
  successToast: string;
  getErrorToast: (error: Error) => Omit<ErrorToastInput, 'onRetry'> & {
    /** Leaves out "Try again", for an error that trying again can't fix. */
    canRetry?: boolean;
  };
}

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

// The change affects what the remaining rules apply to, and a failure may still have changed some.
// The lists reload in the background, so the modal closes without waiting for them.
const refreshLists = ({ queryClient }: ActionContext) => {
  queryClient.invalidateQueries({ queryKey: BOOST_QUERY_KEYS.lists });
  queryClient.invalidateQueries({ queryKey: BOOST_QUERY_KEYS.simulations });
};

/** Runs an action, reporting the result in a toast whose details can try again. */
export const runWithToasts = async (
  context: ActionContext,
  options: RunWithToastsOptions
): Promise<void> => {
  const { services, queryClient, onDone } = context;
  const { run, updateLists, successToast, getErrorToast } = options;
  try {
    await run();
  } catch (error) {
    const { canRetry = true, ...errorToast } = getErrorToast(toError(error));
    showErrorToast(services, {
      ...errorToast,
      onRetry: canRetry ? () => runWithToasts(context, options) : undefined,
    });
    refreshLists(context);
    return;
  }
  if (updateLists) {
    queryClient.setQueryData<BoostLists>(
      BOOST_QUERY_KEYS.lists,
      (lists) => lists && updateLists(lists)
    );
  }
  services.notifications.toasts.addSuccess(successToast);
  refreshLists(context);
  // Outside the `try`: the action succeeded, so an error here isn't a failed action.
  onDone?.();
};
