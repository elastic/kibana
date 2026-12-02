/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { buildDetectionsQuery, DETECTIONS_WINDOW_DAYS } from '../queries/detection_queries';
import { firstString, toNumber } from '../utils';
import {
  buildDetections,
  type DetectionCount,
  type Detections,
} from '../sessions/build_detections';
import type { AgentInventoryRow } from '../types';
import { optionalRecords } from './use_ai_agents';

const EMPTY: Detections = { strip: [], topByRow: new Map() };

/** Open detections in the last 7 days, per rule and per row. A failed read gives none. */
export const useDetections = (rows: readonly AgentInventoryRow[]) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const counts = useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.detections, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<DetectionCount[]> => {
      const from = new Date(
        Date.now() - DETECTIONS_WINDOW_DAYS * 24 * 60 * 60 * 1000
      ).toISOString();
      const { records } = await optionalRecords(
        data.search,
        buildDetectionsQuery(spaceId ?? 'default', from),
        'detections',
        signal
      );
      return records.flatMap((record): DetectionCount[] => {
        const agentId = firstString(record.agent_id);
        const rule = firstString(record.rule);
        return agentId && rule
          ? [
              {
                agentId,
                rule,
                severity: firstString(record.severity),
                alerts: toNumber(record.alerts) ?? 0,
              },
            ]
          : [];
      });
    },
  });
  return useMemo(
    () => (counts.data ? buildDetections(counts.data, rows) : EMPTY),
    [counts.data, rows]
  );
};
