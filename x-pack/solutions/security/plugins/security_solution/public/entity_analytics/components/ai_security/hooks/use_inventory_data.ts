/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState } from 'react';
import { useApprovedLists, usePolicyFindings } from '../hooks/use_policies';
import { buildLeads } from '../inventory/where_to_investigate';
import type { HeaderOption, LinkFilter } from '../components/inventory_header';
import type { AiPolicyId } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { useAgentGroups } from '../hooks/use_agent_groups';
import { useStartSessionJob } from '../hooks/use_start_session_job';
import { useSourceData } from '../hooks/use_source_data';
import { useDetections } from '../hooks/use_detections';
import { filterBySearch } from '../components/agent_filters';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getSessionsState } from '../sessions/sessions_state';
import { countPolicyFindings, findSessionOfFinding } from '../sessions/policy_finding_counts';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import { buildSessionList } from '../sessions/build_session_list';
import { useSessionRecords, useSessionsStored } from '../hooks/use_session_summaries';
import { SOURCE_CONFIG, type SourceKey } from '../components/source_badge_config';

export const useInventoryData = () => {
  const inventory = useAgentGroups();
  const approved = useApprovedLists();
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
  const policyFindings = usePolicyFindings();
  const sourceData = useSourceData();
  const sourceSending = useMemo(
    () => new Map([...(sourceData.data ?? [])].map(([source, { events }]) => [source, events > 0])),
    [sourceData.data]
  );
  const sourcesMissingData = [...(sourceData.data?.values() ?? [])].some(
    ({ events }) => events === 0
  );
  const sessionsStored = useSessionsStored();
  const statsState = inventory.sessionsState;
  const groupsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const sessionRecords = useSessionRecords();
  const sessionAlerts = useSessionAlerts();
  const listState = getSessionsState({
    isLoading: sessionRecords.isLoading,
    isError: sessionRecords.isError,
    missing: sessionRecords.data?.missing,
  });
  // The job only exists with the stored mode on. A direct read never waits for it.
  useStartSessionJob({ enabled: sessionsStored, missing: listState === 'missing' });
  const allSessionRows = useMemo(
    () => buildSessionList(sessionRecords.data?.data ?? [], sessionAlerts.data ?? []),
    [sessionRecords.data, sessionAlerts.data]
  );

  const accountRows = useMemo(
    () => countedRows.filter(({ kind }) => kind === 'account'),
    [countedRows]
  );
  const findingCounts = useMemo(
    () => countPolicyFindings(policyFindings.data?.findings ?? [], sessionRecords.data?.data ?? []),
    [policyFindings.data, sessionRecords.data]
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
        sessions: allSessionRows,
        groupsByKey,
        includeMock,
        findingSessions: (finding) => {
          const record = findSessionOfFinding(finding, sessionRecords.data?.data ?? []);
          return record
            ? allSessionRows.find(({ session }) => session.id === record.id)
            : undefined;
        },
      }),
    [policyFindings.data, allSessionRows, groupsByKey, includeMock, sessionRecords.data]
  );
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
    isLoading,
    isError,
    storeInstalled,
  };
};
