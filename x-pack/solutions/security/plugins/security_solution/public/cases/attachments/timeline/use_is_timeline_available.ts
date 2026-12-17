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

/**
 * Returns false only once the timeline is confirmed missing, so a failed lookup keeps the link.
 */
export const useIsTimelineAvailable = ({
  timelineId,
  enabled,
}: UseIsTimelineAvailableArgs): boolean => {
  const { data } = useQuery({
    queryKey: [TIMELINE_AVAILABLE_QUERY_KEY, timelineId],
    queryFn: async ({ signal }) => {
      const response = await fetchTimelinesByIds({ ids: [timelineId] }, signal);
      return (response?.timeline ?? []).some(({ savedObjectId }) => savedObjectId === timelineId);
    },
    enabled,
    refetchOnWindowFocus: false,
  });

  return data ?? true;
};
