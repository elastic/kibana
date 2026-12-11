/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQuery } from '@kbn/react-query';
import type {
  HealthCheck,
  HealthStatus,
} from '@kbn/nightshift-investigations-plugin/common/health';
import { getWorstHealthStatus } from '@kbn/nightshift-investigations-plugin/common/health';
import { getHttpErrorStatus } from '../../common/http_error';
import { useKibana } from '../../hooks/use_kibana';
import { NIGHTSHIFT_DETECTION_HEALTH_QUERY_KEY, NIGHTSHIFT_HEALTH_QUERY_KEY } from '../query_keys';

const DETECTION_STATUS: Record<string, HealthStatus> = {
  healthy: 'healthy',
  degraded: 'warning',
  stalled: 'error',
  not_set_up: 'error',
  paused: 'healthy',
};

interface DetectionHealthResponse {
  status: string;
  reasons: string[];
}

export const useHealth = ({ enabled }: { enabled: boolean }) => {
  const { nightshiftInvestigations, http } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;

  const server = useQuery({
    queryKey: NIGHTSHIFT_HEALTH_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (!investigationsClient) {
        throw new Error('Nightshift investigations plugin is unavailable');
      }
      return investigationsClient.fetch('GET /internal/nightshift/health', {
        signal: signal ?? null,
      });
    },
    enabled: enabled && investigationsClient != null,
    refetchOnWindowFocus: false,
  });

  const detection = useQuery({
    queryKey: NIGHTSHIFT_DETECTION_HEALTH_QUERY_KEY,
    queryFn: ({ signal }) =>
      http.get<DetectionHealthResponse>('/internal/nightshift/detection/health', { signal }),
    enabled,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const detectionChecks: HealthCheck[] = detection.data
    ? [
        {
          area: 'detection',
          status: DETECTION_STATUS[detection.data.status] ?? 'unverified',
          item: 'detection',
          reason: detection.data.reasons.join(' '),
          fix: 'none',
        },
      ]
    : detection.isError && getHttpErrorStatus(detection.error) !== 404
      ? [{ area: 'detection', status: 'unverified', item: 'detection', reason: '', fix: 'none' }]
      : [];

  const serverChecks: HealthCheck[] = server.isError
    ? [
        {
          area: 'infrastructure',
          status: 'unverified',
          item: 'infrastructure',
          reason: '',
          fix: 'none',
        },
      ]
    : (server.data?.checks ?? []);
  const checks = [...serverChecks, ...detectionChecks];
  const isComplete = Boolean(server.data) && !detection.isLoading;
  const { refetch: refetchServer } = server;
  const { refetch: refetchDetection } = detection;
  const refetch = useCallback(() => {
    void refetchServer();
    void refetchDetection();
  }, [refetchServer, refetchDetection]);
  return {
    checks,
    status: getWorstHealthStatus(isComplete ? checks : [...checks, { status: 'unverified' }]),
    isComplete,
    summary: server.data?.summary,
    checkedAt: server.dataUpdatedAt,
    refetch,
  };
};
