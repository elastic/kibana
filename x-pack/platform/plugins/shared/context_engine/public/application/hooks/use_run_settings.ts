/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { RunSettingsResponse } from '../../../common/http_api/run_settings';
import { getRunSettings } from '../api/run_settings';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const RUN_SETTINGS_REFRESH_INTERVAL_MS = 30_000;

interface UseRunSettingsResult {
  runSettings: RunSettingsResponse | undefined;
  isLoading: boolean;
  /** True when the request failed. The settings are then unknown. */
  isError: boolean;
}

/** Fetches the run settings of an AI index: its budget, settings, pause state and automations. */
export const useRunSettings = (
  aiIndexId: string,
  { enabled = true }: { enabled?: boolean } = {}
): UseRunSettingsResult => {
  const {
    services: { http },
  } = useKibana();

  const { data, isInitialLoading, isError } = useQuery({
    queryKey: contextEngineQueryKeys.aiIndex.runSettings(aiIndexId),
    queryFn: ({ signal }) => getRunSettings(http, { aiIndexId, signal }),
    enabled,
    refetchInterval: RUN_SETTINGS_REFRESH_INTERVAL_MS,
  });

  return { runSettings: data, isLoading: isInitialLoading, isError };
};
