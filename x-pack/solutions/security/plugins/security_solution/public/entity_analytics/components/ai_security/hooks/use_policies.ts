/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import {
  AI_POLICIES,
  getPolicy,
  type AiPolicyId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  PolicyFinding,
  SourceRecordRef,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { ApprovedLists } from '../../../../../common/entity_analytics/ai_security/approved/approval';
import {
  previewPolicyChange,
  publishPolicy,
  readPolicies,
  readPolicyFindingsApi,
  readPolicyRevisionSnapshot,
  readPolicyRevisions,
  readSourceRecordApi,
  setPolicyEnabled,
  setUpPolicies,
  type PolicyState,
} from '../policies/policies_api';
import { AI_AGENTS_QUERY_KEYS } from '../constants';

/** The three policies of the space, each with its rule, approved values and last run. */
export const usePolicies = () => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => [AI_AGENTS_QUERY_KEYS.policies, spaceId], [spaceId]);
  const policies = useQuery({
    queryKey,
    enabled: !!spaceId,
    queryFn: () => readPolicies(http, spaceId ?? 'default'),
  });
  const refresh = useCallback(() => {
    queryClient.invalidateQueries([AI_AGENTS_QUERY_KEYS.policies]);
    queryClient.invalidateQueries([AI_AGENTS_QUERY_KEYS.policyFindings]);
    queryClient.invalidateQueries([AI_AGENTS_QUERY_KEYS.policyCoverage]);
  }, [queryClient]);
  const setUp = useMutation(() => setUpPolicies(http, spaceId ?? 'default', policies.data ?? []), {
    onSuccess: refresh,
  });
  const publish = useMutation(
    ({ policyId, approved }: { policyId: AiPolicyId; approved: readonly string[] }) =>
      publishPolicy(http, spaceId ?? 'default', policyId, approved),
    { onSuccess: refresh }
  );
  const toggle = useMutation(
    ({ policyId, enabled }: { policyId: AiPolicyId; enabled: boolean }) =>
      setPolicyEnabled(http, spaceId ?? 'default', policyId, enabled),
    { onSuccess: refresh }
  );
  return {
    policies: policies.data as PolicyState[] | undefined,
    isLoading: policies.isLoading,
    isError: policies.isError,
    setUp,
    publish,
    toggle,
  };
};

/**
 * The distinct actions the policies matched, from the engine's rule events. Each rule's findings
 * start when the rule was created.
 */
export const usePolicyFindings = () => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const { policies } = usePolicies();
  const since = useMemo(
    () =>
      Object.fromEntries(
        (policies ?? []).flatMap(({ rule }) =>
          rule?.created_at ? [[rule.id, rule.created_at]] : []
        )
      ),
    [policies]
  );
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyFindings, spaceId, since],
    enabled: !!spaceId && !!policies,
    queryFn: ({ signal }) => readPolicyFindingsApi(http, since, signal),
  });
};

/** What each policy cannot evaluate at its published values, which only the page can count. */
export const usePolicyCoverage = (policies: readonly PolicyState[] | undefined) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const key = policies?.map(({ policyId, rule }) => `${policyId}:${rule?.version}`).join(',');
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyCoverage, spaceId, key],
    enabled: !!spaceId && !!policies && policies.every(({ rule }) => !!rule),
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          (policies ?? []).map(
            async ({ policyId, approved }) =>
              [policyId, await previewPolicyChange(http, policyId, approved)] as const
          )
        )
      ),
  });
};

export const usePolicyPreview = () => {
  const { http } = useKibana().services;
  return useMutation(
    ({ policyId, approved }: { policyId: AiPolicyId; approved: readonly string[] }) =>
      previewPolicyChange(http, policyId, approved)
  );
};

/** The record a finding names, and the policy at the revision that raised it. */
export const useFindingEvidence = (finding: PolicyFinding | undefined) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const record = useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyRecord, spaceId, finding?.sourceRef],
    enabled: !!spaceId && !!finding?.sourceRef,
    queryFn: ({ signal }) =>
      readSourceRecordApi(http, finding?.sourceRef as SourceRecordRef, signal),
  });
  const revision = useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyRevision, spaceId, finding?.policyId, finding?.revision],
    enabled: !!spaceId && !!finding,
    queryFn: async () => ({
      snapshot: await readPolicyRevisionSnapshot(
        http,
        spaceId ?? 'default',
        finding?.policyId as AiPolicyId,
        finding?.revision as number
      ),
      changes: await readPolicyRevisions(
        http,
        spaceId ?? 'default',
        finding?.policyId as AiPolicyId
      ),
    }),
  });
  return { record, revision };
};

/** The policy as it was at one revision, read from the engine's change history. */
export const usePolicyRevision = (policyId: AiPolicyId, revision: number | undefined) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyRevision, spaceId, policyId, revision, 'snapshot'],
    enabled: !!spaceId && revision !== undefined,
    queryFn: () =>
      readPolicyRevisionSnapshot(http, spaceId ?? 'default', policyId, revision as number),
  });
};

/**
 * The approved tools and account domains the published policies hold, in the shape the rows use to
 * say a tool or an account is not approved. A domain is approved if either domain policy approves it.
 */
export const useApprovedLists = (): { lists: ApprovedLists | undefined; isLoading: boolean } => {
  const { policies, isLoading } = usePolicies();
  const lists = useMemo((): ApprovedLists | undefined => {
    if (!policies || policies.some(({ rule }) => !rule)) return undefined;
    const valuesOf = (kind: 'tool' | 'domain') =>
      new Set(
        policies.flatMap(({ policyId, approved }) =>
          getPolicy(policyId)?.valueKind === kind ? approved : []
        )
      );
    return {
      tools: valuesOf('tool'),
      domains: valuesOf('domain'),
      alertsOn: policies.every(({ rule }) => rule?.enabled),
    };
  }, [policies]);
  return { lists, isLoading };
};

export { AI_POLICIES };
