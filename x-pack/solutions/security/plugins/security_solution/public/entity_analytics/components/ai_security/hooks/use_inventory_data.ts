/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import {
  getPolicy,
  type AiPolicyId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { filterBySearch } from '../components/agent_filters';
import type { HeaderOption, LinkFilter } from '../components/inventory_header';
import { SOURCE_CONFIG, type SourceKey } from '../components/source_badge_config';
import { buildLeads } from '../inventory/where_to_investigate';
import { buildSessionList } from '../sessions/build_session_list';
import { countPolicyFindings } from '../sessions/policy_finding_counts';
import { getSessionsState } from '../sessions/sessions_state';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import { useAgentGroups } from './use_agent_groups';
import { useApprovedLists, usePolicyFindings } from './use_policies';
import { useSessionsRead } from './use_session_summaries';
import { useSourceData } from './use_source_data';
import { useDetections } from './use_detections';

export const useInventoryData = (activityOpen: boolean) => {
  const approved = useApprovedLists();
  const sessionAlerts = useSessionAlerts();
  const policyFindings = usePolicyFindings();
  const findingsReady =
    !policyFindings.isLoading || (!approved.isLoading && policyFindings.fetchStatus === 'idle');
  const inventory = useAgentGroups({
    alerts: sessionAlerts.data,
    findings: policyFindings.data?.findings,
    alertsUnavailable: sessionAlerts.isError,
  });
  const { rows: allRows, isLoading, isError, storeInstalled } = inventory;
  // Mock rows stay in the list and sort after the real ones. They count in the headline numbers only when asked.
  const [includeMock, setIncludeMock] = useState(false);
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all');
  const [sourceFilter, setSourceFilter] = useState('');
  const [ruleFilter, setRuleFilter] = useState('');
  const mockCount = useMemo(() => allRows.filter(({ mockOnly }) => mockOnly).length, [allRows]);
  const rows = useMemo(
    () => [...allRows].sort((a, b) => Number(!!a.mockOnly) - Number(!!b.mockOnly)),
    [allRows]
  );
  const countedRows = useMemo(
    () => (includeMock ? rows : rows.filter(({ mockOnly }) => !mockOnly)),
    [rows, includeMock]
  );
  const sourceData = useSourceData();
  const sourceSending = useMemo(
    () => new Map([...(sourceData.data ?? [])].map(([source, { events }]) => [source, events > 0])),
    [sourceData.data]
  );
  const sourcesMissingData = [...(sourceData.data?.values() ?? [])].some(
    ({ events }) => events === 0
  );
  const statsState = inventory.sessionsState;
  const groupsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const sessionRecords = useSessionsRead(undefined, activityOpen, 'direct');
  const listState = getSessionsState({
    isLoading: sessionRecords.isLoading,
    isError: sessionRecords.isError,
    missing: sessionRecords.data?.missing,
  });
  const allSessionRows = useMemo(
    () => buildSessionList(sessionRecords.data?.data ?? [], sessionAlerts.data ?? []),
    [sessionRecords.data, sessionAlerts.data]
  );

  const accountRows = useMemo(
    () => countedRows.filter(({ kind }) => kind === 'account'),
    [countedRows]
  );
  const findingMatch = useCallback(
    ({ actionKey }: PolicyFinding) => {
      const match = inventory.findingSessions?.[actionKey];
      return match?.sessionId ? match : undefined;
    },
    [inventory.findingSessions]
  );
  const findingCounts = useMemo(
    () => countPolicyFindings(policyFindings.data?.findings ?? [], findingMatch),
    [policyFindings.data, findingMatch]
  );
  const [search, setSearch] = useState('');
  const detections = useDetections(countedRows, inventory.detectionCounts);

  // The rules and policies a row can be filtered by: the alert rules that fired in its sessions, and the policies
  // with a finding that still matches in them.
  const ruleOptions = useMemo((): HeaderOption[] => {
    const policies = new Set(
      [...findingCounts.byGroup.values()].flatMap(({ policies: ids }) => [...ids])
    );
    return [
      ...detections.strip.map(({ rule }) => ({ value: `alert|${rule}`, label: rule })),
      ...[...policies].map((id) => ({
        value: `policy|${id}`,
        label: getPolicy(id)?.name ?? id,
      })),
    ];
  }, [detections.strip, findingCounts.byGroup]);
  const sourceOptions = useMemo(
    (): HeaderOption[] =>
      [...new Set(rows.flatMap(({ sources }) => sources))].sort().map((source) => ({
        value: source,
        label: SOURCE_CONFIG[source as SourceKey]?.name ?? source,
      })),
    [rows]
  );
  const shownRows = useMemo(() => {
    const linkedRows =
      linkFilter === 'all'
        ? rows
        : rows.filter(
            (row) =>
              row.kind === 'account' && (linkFilter === 'linked' ? !!row.person : !row.person)
          );
    const sourceRows = sourceFilter
      ? linkedRows.filter(({ sources }) => sources.includes(sourceFilter))
      : linkedRows;
    const [ruleKind, ruleKey] = ruleFilter.split('|');
    const ruleRows = !ruleFilter
      ? sourceRows
      : ruleKind === 'alert'
        ? sourceRows.filter(({ key }) =>
            detections.strip.find(({ rule }) => rule === ruleKey)?.rowIds.includes(key)
          )
        : sourceRows.filter(({ key }) =>
            findingCounts.byGroup.get(key)?.policies.has(ruleKey as AiPolicyId)
          );
    return filterBySearch(ruleRows, search);
  }, [rows, linkFilter, sourceFilter, ruleFilter, detections.strip, findingCounts.byGroup, search]);

  const leads = useMemo(
    () =>
      buildLeads({
        findings: policyFindings.data?.findings ?? [],
        alerts: sessionAlerts.data ?? [],
        alertSessions: inventory.alertSessions,
        groupsByKey,
        includeMock,
        sessionForFinding: findingMatch,
      }),
    [
      policyFindings.data,
      sessionAlerts.data,
      inventory.alertSessions,
      groupsByKey,
      includeMock,
      findingMatch,
    ]
  );
  // A lead's session is read when the lead is opened, by its ID, so nothing here waits on it.
  const sessionForFinding = findingMatch;
  // What ranks the leads is the alerts, the findings and the sessions they are joined to. Until all three
  // have arrived the list would be reordered under the reader.
  const leadsLoading = sessionAlerts.isLoading || !findingsReady || isLoading;
  const partial = inventory.partial || (findingsReady && !policyFindings.data);
  return {
    inventory,
    approved,
    rows,
    countedRows,
    mockCount,
    includeMock,
    setIncludeMock,
    linkFilter,
    setLinkFilter,
    sourceFilter,
    setSourceFilter,
    ruleFilter,
    setRuleFilter,
    policyFindings,
    sourceSending,
    sourceData,
    sourcesMissingData,
    statsState,
    groupsByKey,
    sessionRecords,
    sessionAlerts,
    listState,
    allSessionRows,
    accountRows,
    findingCounts,
    search,
    setSearch,
    detections,
    ruleOptions,
    sourceOptions,
    shownRows,
    leads,
    leadsLoading,
    isLoading,
    isError,
    storeInstalled,
    sessionForFinding,
    partial,
  };
};
