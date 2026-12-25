/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation } from '@kbn/react-query';
import type { AddObservableRequest, BulkCreateObservablesResponse } from '../../common/types/api';
import { bulkCreateObservables } from './api';
import * as i18n from './translations';
import type { ServerError } from '../types';
import { useCasesToast } from '../common/use_cases_toast';
import { casesMutationsKeys } from './constants';
import { useRefreshCaseViewPage } from '../components/case_view/use_on_refresh_case_view_page';
import { useObservablesLimit } from '../components/observables/observables_limit';

/**
 * Adds one observable through the bulk create route, which reports a repeat or an observable over
 * the case's limit as skipped instead of failing, so the toast can say why it was not added.
 */
export const usePostObservable = (caseId: string) => {
  const { showErrorToast, showSuccessToast, showWarningToast } = useCasesToast();
  const refreshCaseViewPage = useRefreshCaseViewPage();
  const observablesLimit = useObservablesLimit();

  return useMutation(
    ({ observable }: AddObservableRequest) => bulkCreateObservables(caseId, [observable]),
    {
      mutationKey: casesMutationsKeys.postObservable,
      onError: (error: ServerError) => {
        showErrorToast(error, { title: i18n.ERROR_TITLE });
      },
      onSuccess: ({
        added,
        skipped_over_limit: skippedOverLimit,
      }: BulkCreateObservablesResponse) => {
        refreshCaseViewPage();

        if (added.length > 0) {
          showSuccessToast(i18n.OBSERVABLE_CREATED);
          return;
        }

        showWarningToast(
          i18n.OBSERVABLE_NOT_ADDED,
          skippedOverLimit.length > 0
            ? i18n.OBSERVABLE_OVER_LIMIT(observablesLimit)
            : i18n.OBSERVABLE_ALREADY_IN_CASE
        );
      },
    }
  );
};

export type UsePostObservables = ReturnType<typeof usePostObservable>;
