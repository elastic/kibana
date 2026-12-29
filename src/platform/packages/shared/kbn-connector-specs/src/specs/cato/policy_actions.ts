/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { PolicyMutationPayload } from './client';
import { assertPolicySuccess, catoRequest, getAccountId } from './client';
import type { PolicyName } from './queries';
import { policyPublishMutation, policyReadQuery, policyUpdateRuleMutation } from './queries';
import type { ListFirewallRulesInput, PublishPolicyInput, UpdateRuleSourceInput } from './types';
import {
  ListFirewallRulesInputSchema,
  PublishPolicyInputSchema,
  UpdateRuleSourceInputSchema,
} from './types';

interface Ref {
  id: string;
  name?: string;
}

interface RuleSource {
  ip?: string[];
  ipRange?: Array<{ from: string; to: string }>;
  subnet?: string[];
  user?: Ref[];
  [refList: string]: unknown;
}

interface PolicyRule {
  id: string;
  name?: string;
  index?: number;
  enabled?: boolean;
  action?: string;
  source: RuleSource;
}

interface PolicyRead {
  enabled?: boolean;
  rules: Array<{ rule: PolicyRule }>;
  unpublishedRevisions: Array<Record<string, unknown>>;
}

type PolicyData = Record<
  string,
  Record<
    string,
    {
      policy?: { enabled?: boolean; rules: Array<{ rule: PolicyRule }> };
      revisions?: { revision?: Array<Record<string, unknown>> } | null;
    }
  >
>;

const readPolicy = async (
  ctx: ActionContext,
  action: string,
  policy: PolicyName,
  revisionType: 'PRIVATE' | 'PUBLIC' = 'PRIVATE'
): Promise<PolicyRead> => {
  const data = await catoRequest<PolicyData>(ctx, action, policyReadQuery(policy), {
    accountId: getAccountId(ctx),
    revisionType,
  });
  const queries = data.policy?.[policy];
  if (!queries?.policy) {
    throw new Error(`${action}: the Cato API returned no ${policy} policy`);
  }
  return {
    enabled: queries.policy.enabled,
    rules: queries.policy.rules,
    unpublishedRevisions: queries.revisions?.revision ?? [],
  };
};

const findRule = (
  action: string,
  policy: PolicyName,
  read: PolicyRead,
  ruleId: string
): PolicyRule => {
  const found = read.rules.find(({ rule }) => rule?.id === ruleId);
  if (!found) {
    throw new Error(`${action}: rule ${ruleId} not found in ${policy}`);
  }
  return found.rule;
};

const FIREWALL_SOURCE_LISTS = [
  'ip',
  'ipRange',
  'subnet',
  'host',
  'site',
  'globalIpRange',
  'networkInterface',
  'siteNetworkSubnet',
  'floatingSubnet',
  'user',
  'usersGroup',
  'group',
  'systemGroup',
];

/** The source lists of a rule in each policy (the lists of the vendor's SourceUpdateInput types). */
const SOURCE_LISTS: Record<PolicyName, string[]> = {
  internetFirewall: FIREWALL_SOURCE_LISTS,
  wanFirewall: FIREWALL_SOURCE_LISTS,
  clientConnectivity: ['user', 'usersGroup'],
};

const VALUE_LISTS = new Set(['ip', 'ipRange', 'subnet']);

/**
 * Turns a source in the listFirewallRules shape into the updateRule input: entity refs become
 * { by: ID, input: id }, and every list of the policy that the caller left out is sent empty, so
 * the given source replaces the whole source of the rule.
 */
const toSourceUpdate = (
  policy: PolicyName,
  source: UpdateRuleSourceInput['source']
): Record<string, unknown> => {
  const update: Record<string, unknown> = Object.fromEntries(
    SOURCE_LISTS[policy].map((list) => [list, []])
  );
  for (const [list, items] of Object.entries(source)) {
    if (!items) continue;
    update[list] = VALUE_LISTS.has(list)
      ? items
      : (items as Ref[]).map(({ id }) => ({ by: 'ID', input: id }));
  }
  return update;
};

export const policyActions: ConnectorSpec['actions'] = {
  publishPolicy: {
    isTool: false,
    scope: 'destroy',
    description:
      'Publish the pending revision of one Cato policy (internetFirewall, wanFirewall or clientConnectivity). This puts every pending change of that policy live, including changes other admins made. Rule changes by updateRuleSource take effect only after this publish. Returns the publish status (Cato returns no revision details after a publish).',
    input: PublishPolicyInputSchema,
    handler: async (ctx, input: PublishPolicyInput) => {
      const action = 'publishPolicy';
      const { policy, name, description } = input;
      const data = await catoRequest<
        Record<
          string,
          Record<
            string,
            {
              publishPolicyRevision?: PolicyMutationPayload & {
                policy?: { revision?: { id: string; name: string } | null } | null;
              };
            }
          >
        >
      >(ctx, action, policyPublishMutation(policy), {
        accountId: getAccountId(ctx),
        input: { name, description },
      });
      const payload = data.policy?.[policy]?.publishPolicyRevision;
      assertPolicySuccess(action, payload);
      return { status: payload?.status, policy, revision: payload?.policy?.revision ?? null };
    },
  },

  listFirewallRules: {
    isTool: true,
    scope: 'read',
    description:
      'Read the rules of one Cato policy (internetFirewall, wanFirewall or clientConnectivity): rules[].rule with id, name, index, enabled, action and source (ip, user, usersGroup and other sources), plus unpublishedRevisions[] (pending changes). Returns every rule of the policy in one response (about 350 bytes per rule plus its source entries); give ruleId to read one rule. revisionType PRIVATE (default, the working copy) or PUBLIC (published).',
    input: ListFirewallRulesInputSchema,
    handler: async (ctx, input: ListFirewallRulesInput) => {
      const action = 'listFirewallRules';
      const { policy, ruleId, revisionType } = input;
      const read = await readPolicy(ctx, action, policy, revisionType);
      const rules = ruleId ? [{ rule: findRule(action, policy, read, ruleId) }] : read.rules;
      return {
        policy,
        revisionType,
        enabled: read.enabled ?? null,
        rules,
        count: rules.length,
        unpublishedRevisions: read.unpublishedRevisions,
      };
    },
  },

  updateRuleSource: {
    isTool: false,
    scope: 'destroy',
    description:
      'Replace the whole source of one rule of a Cato policy (internetFirewall, wanFirewall or clientConnectivity) with one updateRule request, for example to quarantine a user or isolate a host IP address. Read the rule first with listFirewallRules, add or remove the entry in its source, then pass the whole source back in the same shape: a source list you leave out is cleared. Use an enabled BLOCK rule. A source with no entry at all is refused, because a block rule with an empty source matches every user and address. clientConnectivity rules take only user and usersGroup. The change stays pending until publishPolicy runs for that policy. Returns policy, ruleId, status, errors and revision.',
    input: UpdateRuleSourceInputSchema,
    handler: async (ctx, input: UpdateRuleSourceInput) => {
      const action = 'updateRuleSource';
      const { policy, ruleId, source } = input;
      const data = await catoRequest<
        Record<
          string,
          Record<
            string,
            {
              updateRule?: PolicyMutationPayload & {
                revision?: { id?: string } | null;
                rule?: { rule?: { id?: string } | null } | null;
              };
            }
          >
        >
      >(ctx, action, policyUpdateRuleMutation(policy), {
        accountId: getAccountId(ctx),
        input: { id: ruleId, rule: { source: toSourceUpdate(policy, source) } },
      });
      const payload = data.policy?.[policy]?.updateRule;
      assertPolicySuccess(action, payload);
      return {
        policy,
        ruleId: payload?.rule?.rule?.id ?? null,
        status: payload?.status,
        errors: payload?.errors ?? [],
        revision: payload?.revision ?? null,
      };
    },
  },
};
