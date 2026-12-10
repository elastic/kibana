/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@kbn/react-query';
import {
  AI_AGENT_SESSIONS_INVENTORY_URL,
  type InventoryReadResponse,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useKibana } from '../../../../common/lib/kibana';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import {
  buildInventoryRows,
  getInventoryAlertStats,
  placeEvidence,
} from '../inventory/inventory_rows';
import type { ReviewAlert } from '../sessions/build_session_list';
import { getSessionsState } from '../sessions/sessions_state';
import type { AgentGroupRow } from '../types';
import { getRequesterKey, useRequesterPeople } from './use_requester_people';

const NO_ALERTS: ReviewAlert[] = [];
const NO_FINDINGS: PolicyFinding[] = [];

/**
 * The inventory's rows, with the person and their risk added where Entity Store is available. The rows come from one
 * read that waits for nothing. The alerts and findings arrive on their own and are joined to its sessions here.
 */
export const useAgentGroups = ({
  alerts = NO_ALERTS,
  findings = NO_FINDINGS,
  alertsUnavailable,
}: {
  alerts?: readonly ReviewAlert[];
  findings?: readonly PolicyFinding[];
  alertsUnavailable: boolean;
}) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const inventory = useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.inventory, spaceId],
    enabled: !!spaceId,
    queryFn: ({ signal }) =>
      http.post<InventoryReadResponse>(AI_AGENT_SESSIONS_INVENTORY_URL, {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify({}),
        signal,
      }),
  });
  const previous = useRef<{ spaceId: typeof spaceId; data: InventoryReadResponse }>();
  useEffect(() => {
    if (inventory.data) previous.current = { spaceId, data: inventory.data };
  }, [inventory.data, spaceId]);
  const data =
    inventory.data ?? (previous.current?.spaceId === spaceId ? previous.current?.data : undefined);
  const isLoading = !data && inventory.isLoading;
  const isError = inventory.isError && !data;
  const placed = useMemo(() => placeEvidence(data, alerts, findings), [data, alerts, findings]);
  const alertStats = useMemo(
    () => getInventoryAlertStats(alerts, placed.alerts, Date.now()),
    [alerts, placed.alerts]
  );
  const base = useMemo(
    () => buildInventoryRows(data?.groups, alertStats.counts),
    [data?.groups, alertStats.counts]
  );
  const people = useRequesterPeople(base);
  const rows = useMemo((): readonly AgentGroupRow[] => {
    const byAccount = people.data?.byAccount;
    if (!byAccount?.size) return base;
    return base.map((row) => {
      const found =
        row.accountEmail && byAccount.get(getRequesterKey(row.toolName, row.accountEmail));
      return found
        ? {
            ...row,
            person: found.person,
            personRisk: found.personRisk,
            accountEntityId: found.accountEntityId,
          }
        : row;
    });
  }, [base, people.data]);
  return {
    rows,
    detectionCounts: alertStats.detections,
    /** The open alert of each row a cell names, by row key. */
    topAlerts: alertStats.topAlerts,
    /** The space has an Entity Store index. */
    storeInstalled: people.data?.installed ?? false,
    sessionsState: getSessionsState({ isLoading, isError }),
    isLoading,
    isError,
    alertsUnavailable,
    alertSessions: placed.alerts,
    findingSessions: placed.findings,
    partial: data?.partial === true || (inventory.isError && !!data),
  };
};
