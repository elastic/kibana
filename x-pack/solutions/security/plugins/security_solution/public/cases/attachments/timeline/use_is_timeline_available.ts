/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { fetchTimelinesByIds } from './api';

const TIMELINE_AVAILABLE_QUERY_KEY = 'security-solution-case-timeline-available';

interface UseIsTimelineAvailableArgs {
  timelineId: string;
  enabled: boolean;
}

interface UseIsTimelineAvailableResult {
  isLoading: boolean;
  isAvailable: boolean;
}

/**
 * A timeline is available only once the lookup finds it; a skipped or failed lookup is not.
 */
export const useIsTimelineAvailable = ({
  timelineId,
  enabled,
}: UseIsTimelineAvailableArgs): UseIsTimelineAvailableResult => {
  const { data, isInitialLoading } = useQuery({
    queryKey: [TIMELINE_AVAILABLE_QUERY_KEY, timelineId],
    queryFn: async ({ signal }) => {
      const response = await fetchTimelinesByIds({ ids: [timelineId] }, signal);
      return (response?.timeline ?? []).some(({ savedObjectId }) => savedObjectId === timelineId);
    },
    enabled,
    refetchOnWindowFocus: false,
  });

  return { isLoading: isInitialLoading, isAvailable: data === true };
};
