/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCancellableSearch as useMlCancellableSearch } from '@kbn/ml-cancellable-search';
import type { RequestCancellationManager, UseCancellableSearch } from '@kbn/ml-cancellable-search';
import { useAiopsAppContext } from './use_aiops_app_context';

export function useCancellableSearch(
  requestCancellationManager?: RequestCancellationManager
): UseCancellableSearch {
  const { data } = useAiopsAppContext();
  return useMlCancellableSearch(data, requestCancellationManager);
}
