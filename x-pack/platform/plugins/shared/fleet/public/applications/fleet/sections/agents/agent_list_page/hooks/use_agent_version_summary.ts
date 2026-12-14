/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';

import { sendGetAgentsForRq, useGetAgentsAvailableVersionsQuery } from '../../../../hooks';
import { groupAgentVersions } from '../utils/group_agent_versions';

const REFRESH_INTERVAL_MS = 30000;

/**
 * Loads the number of agents per version for the agents matching `kuery`, grouped by minor and
 * patch version. The summary and the latest available version are refreshed every 30 seconds.
 */
export function useAgentVersionSummary({
  kuery,
  showInactive,
  showAgentless,
  enabled = true,
}: {
  kuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  enabled?: boolean;
}) {
  const summaryQuery = useQuery(
    ['agent-version-summary', kuery ?? '', showInactive, showAgentless],
    () =>
      sendGetAgentsForRq({
        perPage: 0,
        kuery: kuery && kuery !== '' ? kuery : undefined,
        showInactive,
        showAgentless,
        getVersionSummary: true,
      }),
    {
      enabled,
      keepPreviousData: true,
      refetchInterval: REFRESH_INTERVAL_MS,
    }
  );

  const { data: availableVersions } = useGetAgentsAvailableVersionsQuery({ enabled });
  const latestVersion = availableVersions?.items?.[0];

  const versionSummary = summaryQuery.data?.versionSummary;
  const groups = useMemo(
    () => groupAgentVersions(versionSummary ?? [], latestVersion),
    [versionSummary, latestVersion]
  );

  return {
    groups,
    latestVersion,
    totalAgents: summaryQuery.data?.total ?? 0,
    /** Agents on versions the summary could not list because it is capped. */
    otherAgents: summaryQuery.data?.versionSummaryOtherAgents ?? 0,
    isLoading: summaryQuery.isLoading,
    isError: summaryQuery.isError,
    refetch: summaryQuery.refetch,
  };
}
