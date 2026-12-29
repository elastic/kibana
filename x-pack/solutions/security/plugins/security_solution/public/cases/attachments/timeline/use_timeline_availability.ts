/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { fetchTimelinesByIds } from './api';

const TIMELINE_AVAILABLE_QUERY_KEY = 'security-solution-case-timeline-available';

interface UseTimelineAvailabilityArgs {
  timelineId: string;
  enabled: boolean;
}

export type TimelineAvailability = 'loading' | 'available' | 'missing' | 'unknown';

/**
 * Looks up whether a timeline still exists. A failed or skipped lookup is `unknown`, not `missing`.
 */
export const useTimelineAvailability = ({
  timelineId,
  enabled,
}: UseTimelineAvailabilityArgs): TimelineAvailability => {
  const { data, isInitialLoading } = useQuery({
    queryKey: [TIMELINE_AVAILABLE_QUERY_KEY, timelineId],
    queryFn: async ({ signal }) => {
      const response = await fetchTimelinesByIds({ ids: [timelineId] }, signal);
      return (response?.timeline ?? []).some(({ savedObjectId }) => savedObjectId === timelineId);
    },
    enabled,
    refetchOnWindowFocus: false,
  });

  if (isInitialLoading) {
    return 'loading';
  }
  if (data === undefined) {
    return 'unknown';
  }
  return data ? 'available' : 'missing';
};
