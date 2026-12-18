/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseQueryResult } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import type { FindObservablesRequest, FindObservablesResponse } from '../../common/types/api';
import { useCasesToast } from '../common/use_cases_toast';
import type { ServerError } from '../types';
import { findObservables } from './api';
import { casesQueriesKeys } from './constants';
import * as i18n from './translations';

/**
 * A page of a case's observables from both stores. The key sits under the case, so refreshing the
 * case view, which every observable change does, refetches it.
 */
export const useFindCaseObservables = ({
  caseId,
  params,
  enabled,
}: {
  caseId: string;
  params: FindObservablesRequest;
  enabled: boolean;
}): UseQueryResult<FindObservablesResponse> => {
  const { showErrorToast } = useCasesToast();

  return useQuery(
    casesQueriesKeys.caseObservables(caseId, params),
    ({ signal }) => findObservables(caseId, params, signal),
    {
      enabled,
      keepPreviousData: true,
      onError: (error: ServerError) => {
        showErrorToast(error, { title: i18n.ERROR_TITLE });
      },
    }
  );
};
