/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { KibanaServices } from '../../../common/lib/kibana';
import type { GetTimelinesResponse } from '../../../../common/api/timeline';
import { INTERNAL_TIMELINES_BY_IDS_URL } from '../../../../common/constants';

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
      const response = await KibanaServices.get().http.post<GetTimelinesResponse>(
        INTERNAL_TIMELINES_BY_IDS_URL,
        {
          body: JSON.stringify({ ids: [timelineId] }),
          version: '1',
          signal,
        }
      );
      return (response?.timeline ?? []).some(({ savedObjectId }) => savedObjectId === timelineId);
    },
    enabled: enabled && timelineId.length > 0,
    refetchOnWindowFocus: false,
  });

  return data ?? true;
};
