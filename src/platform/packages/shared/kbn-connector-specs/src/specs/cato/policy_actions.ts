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
import {
  assertPolicySuccess,
  catoRequest,
  getAccountId,
  getApiUrl,
  serializePerAccount,
} from './client';
import type { PolicyName } from './queries';
import { policyPublishMutation, policyReadQuery, policyUpdateRuleMutation } from './queries';
import type {
  IsolateHostInput,
  ListFirewallRulesInput,
  PublishPolicyInput,
  QuarantineUserInput,
} from './types';
import {
  IsolateHostInputSchema,
  ListFirewallRulesInputSchema,
  PublishPolicyInputSchema,
  QuarantineUserInputSchema,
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

/** Finds a containment rule and refuses it unless it blocks (an ALLOW rule would grant access). */
const findBlockRule = (
  action: string,
  policy: PolicyName,
  read: PolicyRead,
  ruleId: string
): PolicyRule => {
  const rule = findRule(action, policy, read, ruleId);
  if (rule.action !== 'BLOCK') {
    throw new Error(
      `${action}: rule ${ruleId} in ${policy} has action ${
        rule.action ?? 'none'
      }; only a BLOCK rule can be used for containment`
    );
  }
  return rule;
};

const SCALAR_LISTS = new Set(['ip', 'subnet']);

/** Turns a read rule source into the update input: refs become {by: ID, input: id}. */
const toSourceUpdate = (source: RuleSource): Record<string, unknown> => {
  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!Array.isArray(value)) continue;
    if (SCALAR_LISTS.has(key)) {
      update[key] = [...value];
    } else if (key === 'ipRange') {
      update[key] = value.map(({ from, to }: { from: string; to: string }) => ({ from, to }));
    } else {
      update[key] = value.map(({ id }: Ref) => ({ by: 'ID', input: id }));
    }
  }
  return update;
};

/** Writes the whole source of one rule back with updateRule; returns the revision id. */
const writeRuleSource = async (
  ctx: ActionContext,
  action: string,
  policy: PolicyName,
  ruleId: string,
  source: Record<string, unknown>
): Promise<string | null> => {
  const data = await catoRequest<
    Record<
      string,
      Record<string, { updateRule?: PolicyMutationPayload & { revision?: { id?: string } | null } }>
    >
  >(ctx, action, policyUpdateRuleMutation(policy), {
    accountId: getAccountId(ctx),
    input: { id: ruleId, rule: { source } },
  });
  const payload = data.policy?.[policy]?.updateRule;
  assertPolicySuccess(action, payload);
  return payload?.revision?.id ?? null;
};

type Outcome = 'applied' | 'alreadyInState';

/** True when no source list of the rule other than `except` has an entry. */
const otherSourcesEmpty = (source: RuleSource, except: string): boolean =>
  Object.entries(source).every(
    ([key, value]) => key === except || !Array.isArray(value) || value.length === 0
  );

/**
 * Plans the new list for one rule. Returns null when the rule is already in the target state
 * (including removing an entry the rule does not have). Throws, before any write, only when the
 * whole rule source is empty (the rule then matches any source) or would become empty.
 */
const planList = (
  action: string,
  what: { list: string; entry: string; placeholder: string },
  current: string[],
  value: string,
  mode: 'add' | 'remove',
  ruleLabel: string,
  othersEmpty: boolean
): string[] | null => {
  const present = current.includes(value);
  if (mode === 'add') {
    if (present) return null;
    if (current.length === 0 && othersEmpty) {
      throw new Error(
        `${action}: ${ruleLabel} has an empty source, so it already matches every ${what.entry}; add a ${what.placeholder} to the rule first`
      );
    }
    return [...current, value];
  }
  if (!present) return null;
  const remaining = current.filter((item) => item !== value);
  if (remaining.length === 0 && othersEmpty) {
    throw new Error(
      `${action}: ${value} is the last ${what.entry} on ${ruleLabel}; an empty source would block every ${what.entry}. Keep a ${what.placeholder} on the rule`
    );
  }
  return remaining;
};

/**
 * Reads the published (PUBLIC) rule and returns true when it does not have the requested state yet,
 * for example when an earlier call changed only the working copy. A rule missing from the published
 * policy has no source entries. Throws instead when the working-copy source is empty, because
 * publishing that rule would block every source.
 */
const publishPending = async (
  ctx: ActionContext,
  action: string,
  policy: PolicyName,
  ruleId: string,
  workingSource: RuleSource,
  entry: string,
  entries: (source: RuleSource) => string[],
  value: string,
  mode: 'add' | 'remove'
): Promise<boolean> => {
  const read = await readPolicy(ctx, action, policy, 'PUBLIC');
  const rule = read.rules.find(({ rule: item }) => item?.id === ruleId)?.rule;
  const present = rule ? entries(rule.source).includes(value) : false;
  const pending = present !== (mode === 'add');
  if (pending && otherSourcesEmpty(workingSource, '')) {
    throw new Error(
      `${action}: rule ${ruleId} in ${policy} has an empty source in the unpublished working copy; publishing it would block every ${entry}. Restore a source entry before publishing.`
    );
  }
  return pending;
};

const userIds = (source: RuleSource) => (source.user ?? []).map(({ id }) => id);
const sourceIps = (source: RuleSource) => source.ip ?? [];

const lockKey = (ctx: ActionContext) => `${getApiUrl(ctx)}|${getAccountId(ctx)}`;

const USER_LIST = { list: 'source user', entry: 'user', placeholder: 'placeholder user' };
const IP_LIST = { list: 'source IP', entry: 'source', placeholder: 'placeholder IP' };

const editQuarantine = (
  ctx: ActionContext,
  action: 'quarantineUser' | 'unquarantineUser',
  { userId, ruleId }: QuarantineUserInput
) =>
  serializePerAccount(lockKey(ctx), async () => {
    const policy = 'clientConnectivity';
    const rule = findBlockRule(action, policy, await readPolicy(ctx, action, policy), ruleId);
    const { source } = rule;
    const current = userIds(source);
    const mode = action === 'quarantineUser' ? 'add' : 'remove';
    const next = planList(
      action,
      USER_LIST,
      current,
      userId,
      mode,
      `rule ${ruleId}`,
      otherSourcesEmpty(source, 'user')
    );
    if (!next) {
      const outcome: Outcome = 'alreadyInState';
      const publishRequired = await publishPending(
        ctx,
        action,
        policy,
        ruleId,
        source,
        USER_LIST.entry,
        userIds,
        userId,
        mode
      );
      return {
        outcome,
        userId,
        ruleId,
        userCount: current.length,
        revisionId: null,
        publishRequired,
        policiesToPublish: publishRequired ? [policy] : [],
      };
    }
    const update = {
      ...toSourceUpdate(source),
      user: next.map((id) => ({ by: 'ID', input: id })),
    };
    const revisionId = await writeRuleSource(ctx, action, policy, ruleId, update);
    const outcome: Outcome = 'applied';
    return {
      outcome,
      userId,
      ruleId,
      userCount: next.length,
      revisionId,
      publishRequired: true,
      policiesToPublish: [policy],
    };
  });

const editIsolation = (
  ctx: ActionContext,
  action: 'isolateHost' | 'releaseHost',
  { ip, internetRuleId, wanRuleId }: IsolateHostInput
) =>
  serializePerAccount(lockKey(ctx), async () => {
    const mode = action === 'isolateHost' ? 'add' : 'remove';
    const targets = [
      { policy: 'internetFirewall' as const, ruleId: internetRuleId },
      { policy: 'wanFirewall' as const, ruleId: wanRuleId },
    ];
    // Read and check both rules before the first write.
    const plans = [];
    for (const target of targets) {
      const rule = findBlockRule(
        action,
        target.policy,
        await readPolicy(ctx, action, target.policy),
        target.ruleId
      );
      const { source } = rule;
      const label = `${target.policy} rule ${target.ruleId}`;
      const next = planList(
        action,
        IP_LIST,
        source.ip ?? [],
        ip,
        mode,
        label,
        otherSourcesEmpty(source, 'ip')
      );
      plans.push({ ...target, source, next, unpublished: false });
    }
    // A rule already in the target state may still have that state only in the working copy.
    for (const plan of plans) {
      if (plan.next) continue;
      plan.unpublished = await publishPending(
        ctx,
        action,
        plan.policy,
        plan.ruleId,
        plan.source,
        IP_LIST.entry,
        sourceIps,
        ip,
        mode
      );
    }
    const results: Record<string, { ruleId: string; outcome: Outcome | 'failed' }> = {};
    for (const plan of plans) {
      if (!plan.next) {
        results[plan.policy] = { ruleId: plan.ruleId, outcome: 'alreadyInState' };
        continue;
      }
      try {
        await writeRuleSource(ctx, action, plan.policy, plan.ruleId, {
          ...toSourceUpdate(plan.source),
          ip: plan.next,
        });
      } catch (error) {
        const changed = Object.entries(results)
          .filter(([, { outcome }]) => outcome === 'applied')
          .map(([policy]) => policy);
        if (changed.length === 0) throw error;
        const done = Object.entries(results)
          .map(([policy, result]) => `${policy} rule ${result.ruleId} ${result.outcome}`)
          .join(', ');
        const opposite = action === 'isolateHost' ? 'releaseHost' : 'isolateHost';
        throw new Error(
          `${action}: partial result: ${done}; ${plan.policy} rule ${plan.ruleId} failed: ${
            (error as Error).message
          }. Run ${action} again to finish or ${opposite} to reverse, then publish ${changed.join(
            ' and '
          )} with publishPolicy.`
        );
      }
      results[plan.policy] = { ruleId: plan.ruleId, outcome: 'applied' };
    }
    const applied = plans.some(({ policy }) => results[policy].outcome === 'applied');
    const policiesToPublish = plans
      .filter(({ policy, unpublished }) => unpublished || results[policy].outcome === 'applied')
      .map(({ policy }) => policy);
    return {
      outcome: applied ? 'applied' : 'alreadyInState',
      ip,
      internetFirewall: results.internetFirewall,
      wanFirewall: results.wanFirewall,
      publishRequired: policiesToPublish.length > 0,
      policiesToPublish,
    };
  });

export const policyActions: ConnectorSpec['actions'] = {
  quarantineUser: {
    isTool: false,
    scope: 'destroy',
    description:
      'Quarantine a Cato user: add the numeric user id to the source users of the given Client Connectivity block rule (the admin creates that rule once, with a placeholder user). A user already on the rule returns outcome alreadyInState without a change. Refuses without a change when the rule has no source entry at all (it then matches every user) or the rule action is not BLOCK. The rule change stays pending until the policy is published: after a change, or while the published rule does not have the user yet, it returns publishRequired true and policiesToPublish [clientConnectivity], so run publishPolicy next. Returns outcome, ruleId, userCount, publishRequired and policiesToPublish. Reverse with unquarantineUser.',
    input: QuarantineUserInputSchema,
    handler: async (ctx, input: QuarantineUserInput) =>
      editQuarantine(ctx, 'quarantineUser', input),
  },

  unquarantineUser: {
    isTool: false,
    scope: 'destroy',
    description:
      'Release a Cato user from quarantine: remove the user id from the source users of the given Client Connectivity block rule. Refuses without a change when the user is the last source entry of the rule (users, user groups and every other source; an empty source blocks every user), when the working copy of the rule has an empty source while the published rule still has the user, or when the rule action is not BLOCK. A user not on the rule returns outcome alreadyInState. After a change, or while the published rule still has the user, it returns publishRequired true and policiesToPublish [clientConnectivity]: the change stays pending until publishPolicy runs for that policy.',
    input: QuarantineUserInputSchema,
    handler: async (ctx, input: QuarantineUserInput) =>
      editQuarantine(ctx, 'unquarantineUser', input),
  },

  isolateHost: {
    isTool: false,
    scope: 'destroy',
    description:
      'Isolate a host: add its IPv4 address to the source IPs of the given Internet Firewall rule and WAN Firewall rule (Internet first, then WAN). A rule that already has the address is left unchanged (alreadyInState). Refuses before any change when a rule has no source entry at all or its action is not BLOCK. If the WAN change fails after the Internet change, the error names both rules; run the action again to finish. Rule changes stay pending until the policy is published: the result lists in policiesToPublish (publishRequired true) every policy whose published rule does not have the address yet, so run publishPolicy for each next. Reverse with releaseHost.',
    input: IsolateHostInputSchema,
    handler: async (ctx, input: IsolateHostInput) => editIsolation(ctx, 'isolateHost', input),
  },

  releaseHost: {
    isTool: false,
    scope: 'destroy',
    description:
      'Release an isolated host: remove its IPv4 address from the source IPs of the given Internet Firewall and WAN Firewall rules. Refuses before any change when the address is the last source entry (IPs, ranges, subnets and every other source) on either rule, when a rule has an empty source in the working copy while its published rule still has the address, or when the action of either rule is not BLOCK. A rule without the address returns alreadyInState. Rule changes stay pending until the policy is published: policiesToPublish (publishRequired true) lists every policy whose published rule still has the address; run publishPolicy for each.',
    input: IsolateHostInputSchema,
    handler: async (ctx, input: IsolateHostInput) => editIsolation(ctx, 'releaseHost', input),
  },

  publishPolicy: {
    isTool: false,
    scope: 'destroy',
    description:
      'Publish the pending revision of one Cato policy (internetFirewall, wanFirewall or clientConnectivity). This puts every pending change of that policy live, including changes other admins made. Rule changes by quarantineUser, unquarantineUser, isolateHost and releaseHost take effect only after this publish. Returns the publish status (Cato returns no revision details after a publish).',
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
};
