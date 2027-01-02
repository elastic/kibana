/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { useQuery } from '@kbn/react-query';
import {
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
} from '@kbn/alertzero-common';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { CoreStart } from '@kbn/core/public';
import { buildPath } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { queryKeys } from '../../query_keys';

export const ATTACK_DISCOVERY_WORKFLOWS_SETTING = 'securitySolution:enableAttackDiscoveryWorkflows';
const DEFAULT_SPACE_WORKFLOWS_MGET_PATH = '{serverBasePath*}/api/workflows/mget';

export const THREAT_REPORT_WORKFLOWS = [
  { id: 'system-security-threat-intel-ingest-feeds', name: 'ingest' },
  { id: 'system-security-threat-intel-enrich-report', name: 'enrich' },
] as const;

export type DependencyStatus = 'satisfied' | 'missing' | 'unknown' | 'loading';

interface WorkflowState {
  id: string;
  enabled?: boolean;
}

/**
 * Client-side checks for the hints the server does not own: Context Engine for Continuous Threat
 * Hunt and Attack Discovery, Attack Discovery workflows and the threat report workflows. The
 * dependencies that block a Worker (Context Engine for Rule Coverage and Endpoint Analysis,
 * Elastic Defend) come from the server's `blockingReasons` instead.
 */
export const useWorkerDependencyChecks = (workerId: string) => {
  const {
    services: { http, uiSettings, featureFlags },
  } = useKibana<CoreStart>();
  const spaceBasePath = http.basePath.get();
  const contextEngineEnabled$ = useMemo(
    () => uiSettings.get$<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID, false),
    [uiSettings]
  );
  const attackDiscoveryWorkflowsEnabled$ = useMemo(
    () => uiSettings.get$<boolean>(ATTACK_DISCOVERY_WORKFLOWS_SETTING, false),
    [uiSettings]
  );
  const contextEngineEnabled = useObservable(contextEngineEnabled$, false);
  const attackDiscoveryWorkflowsEnabled = useObservable(attackDiscoveryWorkflowsEnabled$, false);
  const attackDiscoveryFeatureAvailable = featureFlags.useBooleanValue(
    'securitySolution.attackDiscoveryWorkflowsEnabled',
    true
  );

  const needsContextEngine =
    workerId === SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID ||
    workerId === SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID;
  const needsThreatReports = workerId === SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID;

  const threatReportWorkflows = useQuery({
    queryKey: queryKeys.workerDependencies.threatReportWorkflows(spaceBasePath),
    enabled: needsThreatReports,
    // Ingest and enrich are installed once in the default space, so they are addressed there
    // from every space: the server base path has no `/s/{id}` prefix.
    queryFn: () =>
      http.post<WorkflowState[]>(
        buildPath(DEFAULT_SPACE_WORKFLOWS_MGET_PATH, {
          serverBasePath: http.basePath.serverBasePath,
        }),
        {
          prependBasePath: false,
          version: '2023-10-31',
          body: JSON.stringify({
            ids: THREAT_REPORT_WORKFLOWS.map(({ id }) => id),
            source: ['enabled'],
          }),
        }
      ),
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });

  const workflowStatus = (id: string): DependencyStatus => {
    if (!needsThreatReports) return 'satisfied';
    if (threatReportWorkflows.isLoading) return 'loading';
    if (threatReportWorkflows.error || !threatReportWorkflows.data) return 'unknown';
    // The Workflows API filters unreadable workflows from a successful bulk read. An omitted
    // workflow cannot safely be called absent, so give the user a verification message.
    const workflow = threatReportWorkflows.data.find((entry) => entry.id === id);
    if (!workflow) return 'unknown';
    return workflow.enabled === true ? 'satisfied' : 'missing';
  };

  return {
    contextEngine: needsContextEngine && !contextEngineEnabled ? 'missing' : 'satisfied',
    attackDiscoveryWorkflows:
      workerId === SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID &&
      !attackDiscoveryWorkflowsEnabled
        ? 'missing'
        : 'satisfied',
    attackDiscoveryFeatureAvailable,
    threatIngest: workflowStatus(THREAT_REPORT_WORKFLOWS[0].id),
    threatEnrich: workflowStatus(THREAT_REPORT_WORKFLOWS[1].id),
    retry: () => {
      if (needsThreatReports) void threatReportWorkflows.refetch();
    },
  } as const;
};
