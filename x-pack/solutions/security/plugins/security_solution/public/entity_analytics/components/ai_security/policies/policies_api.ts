/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import {
  AI_POLICIES,
  buildPolicyRuleBody,
  getApprovedFromTags,
  getPolicyRuleId,
  type AiPolicyId,
  type PolicyRuleBody,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { POLICY_WATCHLIST_NAME } from '../../../../../common/entity_analytics/ai_security/policies/policy_watchlist';
import {
  AI_POLICIES_FINDINGS_URL,
  AI_POLICIES_PREVIEW_URL,
  AI_POLICIES_RECORD_URL,
  type PolicyFindingsResponse,
  type PolicyPreviewResponse,
  type SourceRecordRef,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';

const WATCHLISTS = '/api/entity_analytics/watchlists';
const RULES = '/api/alerting/v2/rules';
const HISTORY = '/api/alerting/v2/execution_history/rules';
const CHANGES = '/internal/alerting/v2/change_history/rules';
const PUBLIC = '2023-10-31';
const INTERNAL = '1';

/** A rule as alerting v2 returns it. `version` is the policy's revision. */
export interface PolicyRule {
  readonly id: string;
  readonly version: number;
  readonly enabled: boolean;
  readonly metadata: { readonly name: string; readonly tags?: readonly string[] };
  readonly query: { readonly base: string; readonly breach: { readonly segment: string } };
  readonly schedule: { readonly every: string; readonly lookback: string };
  readonly created_at?: string;
  readonly updated_at?: string;
}

export interface PolicyState {
  readonly policyId: AiPolicyId;
  /** Undefined until the policy has been set up in this space. */
  readonly rule?: PolicyRule;
  readonly approved: readonly string[];
  /** When the rule last ran, from the engine's execution history. */
  readonly lastRun?: { readonly at: string; readonly outcome: string };
}

const readLastRun = async (http: HttpSetup, ruleId: string): Promise<PolicyState['lastRun']> => {
  try {
    const { items } = await http.get<{
      items: Array<{ started_at: string; outcome: string }>;
    }>(HISTORY, { version: PUBLIC, query: { rule_ids: ruleId, per_page: 1 } });
    return items[0] ? { at: items[0].started_at, outcome: items[0].outcome } : undefined;
  } catch (error) {
    return undefined;
  }
};

/** The three policies in this space: each rule where it exists, its approved values and its last run. */
export const readPolicies = async (http: HttpSetup, spaceId: string): Promise<PolicyState[]> => {
  const { items } = await http.get<{ items: PolicyRule[] }>(RULES, {
    version: PUBLIC,
    query: { per_page: 100 },
  });
  return Promise.all(
    AI_POLICIES.map(async ({ id }) => {
      const rule = items.find((item) => item.id === getPolicyRuleId(id, spaceId));
      return {
        policyId: id,
        rule,
        approved: getApprovedFromTags(rule?.metadata.tags),
        lastRun: rule ? await readLastRun(http, rule.id) : undefined,
      };
    })
  );
};

/** Creates the policies that don't exist, with the values a new policy starts with. */
export const setUpPolicies = async (http: HttpSetup, spaceId: string, existing: PolicyState[]) => {
  await Promise.all(
    AI_POLICIES.filter(({ id }) => !existing.find((state) => state.policyId === id)?.rule).map(
      (policy) =>
        http.post(RULES, {
          version: PUBLIC,
          body: JSON.stringify({
            id: getPolicyRuleId(policy.id, spaceId),
            ...buildPolicyRuleBody({
              id: policy.id,
              space: spaceId,
              approved: policy.defaultApproved,
            }),
          }),
        })
    )
  );
};

/** Publishes approved values: a rule update, so the rule's version, the policy's revision, goes up. */
export const publishPolicy = async (
  http: HttpSetup,
  spaceId: string,
  policyId: AiPolicyId,
  approved: readonly string[]
): Promise<PolicyRule> => {
  const { metadata, schedule, query, grouping }: PolicyRuleBody = buildPolicyRuleBody({
    id: policyId,
    space: spaceId,
    approved,
  });
  return http.patch<PolicyRule>(
    `${RULES}/${encodeURIComponent(getPolicyRuleId(policyId, spaceId))}`,
    {
      version: PUBLIC,
      body: JSON.stringify({ metadata, schedule, query, grouping }),
    }
  );
};

/** Turns the rule on or off. The engine also raises the rule's version for this, so the revision rises too. */
export const setPolicyEnabled = async (
  http: HttpSetup,
  spaceId: string,
  policyId: AiPolicyId,
  enabled: boolean
) =>
  http.post(
    `${RULES}/${encodeURIComponent(getPolicyRuleId(policyId, spaceId))}/${
      enabled ? '_enable' : '_disable'
    }`,
    {
      version: PUBLIC,
    }
  );

export const previewPolicyChange = (
  http: HttpSetup,
  policyId: AiPolicyId,
  approved: readonly string[]
): Promise<PolicyPreviewResponse> =>
  http.post(AI_POLICIES_PREVIEW_URL, {
    version: API_VERSIONS.internal.v1,
    body: JSON.stringify({ policyId, approved }),
  });

export const readPolicyFindingsApi = (
  http: HttpSetup,
  since: Readonly<Record<string, string>>,
  signal?: AbortSignal
): Promise<PolicyFindingsResponse> =>
  http.post(AI_POLICIES_FINDINGS_URL, {
    version: API_VERSIONS.internal.v1,
    body: JSON.stringify({ since }),
    signal,
  });

export interface SourceRecordResult {
  readonly found: boolean;
  readonly index: string;
  readonly id: string;
  readonly source?: Record<string, unknown>;
}

/** The exact record a finding's rule event names. */
export const readSourceRecordApi = (
  http: HttpSetup,
  ref: SourceRecordRef,
  signal?: AbortSignal
): Promise<SourceRecordResult> =>
  http.post(AI_POLICIES_RECORD_URL, {
    version: API_VERSIONS.internal.v1,
    body: JSON.stringify(ref),
    signal,
  });

export interface PolicyRevision {
  readonly version: number;
  readonly changedAt: string;
  readonly actor?: string;
  readonly action: string;
  /** The rule as it was at this revision, from the engine's change history. Absent until opened. */
  readonly snapshot?: PolicyRule;
}

/** The engine's change history of a policy's rule, newest first, each entry the revision it made. */
export const readPolicyRevisions = async (
  http: HttpSetup,
  spaceId: string,
  policyId: AiPolicyId
): Promise<PolicyRevision[]> => {
  const { items } = await http.get<{
    items: Array<{
      id: string;
      version: number;
      created_at: string;
      action: string;
      actor?: { name?: string };
    }>;
  }>(CHANGES, { version: INTERNAL, query: { rule_id: getPolicyRuleId(policyId, spaceId) } });
  return items.map((item) => ({
    version: item.version,
    changedAt: item.created_at,
    actor: item.actor?.name,
    action: item.action,
  }));
};

/** The rule as it was at one revision. */
export const readPolicyRevisionSnapshot = async (
  http: HttpSetup,
  spaceId: string,
  policyId: AiPolicyId,
  version: number
): Promise<PolicyRule | undefined> => {
  const { items } = await http.get<{ items: Array<{ id: string; version: number }> }>(CHANGES, {
    version: INTERNAL,
    query: { rule_id: getPolicyRuleId(policyId, spaceId) },
  });
  const change = items.find((item) => item.version === version);
  if (!change) return undefined;
  const { snapshot } = await http.get<{ snapshot?: PolicyRule }>(
    `${CHANGES}/${encodeURIComponent(change.id)}`,
    {
      version: INTERNAL,
    }
  );
  return snapshot;
};

/** The space's built-in watchlist of users with a finding, found by its name, or undefined while there is none. */
export const readPolicyWatchlist = async (http: HttpSetup): Promise<{ id: string } | undefined> => {
  const watchlists = await http.get<Array<{ id?: string; name: string }>>(`${WATCHLISTS}/list`, {
    version: PUBLIC,
  });
  const found = watchlists.find(({ name }) => name === POLICY_WATCHLIST_NAME);
  return found?.id ? { id: found.id } : undefined;
};
