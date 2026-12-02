/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import {
  AI_SECURITY_SOURCES,
  buildSourceProbeQuery,
  type AiSecuritySource,
} from '../queries/source_queries';
import { toNumber } from '../utils';
import { optionalRecords } from './use_ai_agents';

/**
 * Which of the three integrations sent data for an AI agent to this space in the last 30 days.
 * A read that fails leaves the source out of the map, so the page says nothing about it.
 */
export const useSourceData = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sourceData, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<ReadonlyMap<AiSecuritySource, boolean>> => {
      const probes = await Promise.all(
        AI_SECURITY_SOURCES.map(async (source) => {
          const { records, failed } = await optionalRecords(
            data.search,
            buildSourceProbeQuery(source, spaceId ?? 'default'),
            `source_${source}`,
            signal
          );
          return [source, failed ? undefined : (toNumber(records[0]?.events) ?? 0) > 0] as const;
        })
      );
      return new Map(
        probes.flatMap(([source, sent]) => (sent === undefined ? [] : [[source, sent] as const]))
      );
    },
  });
};
