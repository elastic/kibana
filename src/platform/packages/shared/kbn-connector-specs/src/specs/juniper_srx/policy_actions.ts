/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { loadConfigurationBody, requireSetting, rpcRequest } from './client';
import {
  BlockApplicationInputSchema,
  DisableSecurityPolicyInputSchema,
  EnableSecurityPolicyInputSchema,
  UnblockApplicationInputSchema,
  type BlockApplicationInput,
  type DisableSecurityPolicyInput,
  type EnableSecurityPolicyInput,
  type UnblockApplicationInput,
} from './types';

interface PolicyTarget {
  policyName: string;
  fromZone: string;
  toZone: string;
}

/** The deny policy an application action edits: from the call, or from the connector settings. */
const applicationTarget = (
  ctx: ActionContext,
  action: string,
  input: { policyName?: string; fromZone?: string; toZone?: string }
): PolicyTarget => ({
  policyName:
    input.policyName ??
    requireSetting(ctx, action, 'denyPolicyName', 'deny security policy', {
      callOverride: true,
    }),
  fromZone:
    input.fromZone ??
    requireSetting(ctx, action, 'fromZone', 'source zone of the deny policy', {
      callOverride: true,
    }),
  toZone:
    input.toZone ??
    requireSetting(ctx, action, 'toZone', 'destination zone of the deny policy', {
      callOverride: true,
    }),
});

const policyPath = (target: PolicyTarget): string =>
  `security policies from-zone ${target.fromZone} to-zone ${target.toZone} policy ${target.policyName}`;

/** Loads one statement about a policy and reports it. */
const stagePolicyStatement = async (
  ctx: ActionContext,
  action: string,
  target: PolicyTarget,
  statement: string
) => {
  const reply = await rpcRequest(ctx, action, loadConfigurationBody([statement]));
  return {
    policy: { name: target.policyName, fromZone: target.fromZone, toZone: target.toZone },
    statements: [statement],
    warnings: reply.warnings,
  };
};

export const policyActions: ConnectorSpec['actions'] = {
  blockApplication: {
    // Not an agent tool: the candidate is shared, so a staged policy change is published by the next
    // commit of anyone, and a wrong application fails that commit for everyone.
    isTool: false,
    scope: 'destroy',
    description:
      'Stage a block for an application by adding it to the match of an existing deny security policy. Name a deny policy: adding an application to a permit policy widens what it permits. The application must exist on the device (use listApplications), or the next commit fails. The action does not check that the policy exists: a wrong policy name or zone pair stages a new policy with only an application match, the device accepts it without a warning, and that partial policy fails the next commit. Check the name and zones with listSecurityPolicies first. Nothing is enforced until the candidate configuration is committed, which this connector does not offer to agents. Sends one request. Returns the policy, the statement staged and any warnings from the device.',
    input: BlockApplicationInputSchema,
    handler: async (ctx, input: BlockApplicationInput) => {
      const target = applicationTarget(ctx, 'blockApplication', input);
      return stagePolicyStatement(
        ctx,
        'blockApplication',
        target,
        `set ${policyPath(target)} match application ${input.applicationName}`
      );
    },
  },

  unblockApplication: {
    // Not an agent tool: the candidate is shared, so a staged policy change is published by the next
    // commit of anyone, and a wrong application fails that commit for everyone.
    isTool: false,
    scope: 'destroy',
    description:
      'Stage the removal of an application from the match of a deny security policy. A policy left with no application fails the next commit, so do not remove its only application. When the application is not in the match, the device answers with a statement not found warning. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. Sends one request. Returns the policy, the statement staged and any warnings from the device.',
    input: UnblockApplicationInputSchema,
    handler: async (ctx, input: UnblockApplicationInput) => {
      const target = applicationTarget(ctx, 'unblockApplication', input);
      return stagePolicyStatement(
        ctx,
        'unblockApplication',
        target,
        `delete ${policyPath(target)} match application ${input.applicationName}`
      );
    },
  },

  disableSecurityPolicy: {
    // Not an agent tool: the candidate is shared, so a staged policy change is published by the next
    // commit of anyone, and suspending a deny policy can expose traffic that a lower permit policy
    // then allows, while suspending a permit policy can cut traffic.
    isTool: false,
    scope: 'destroy',
    description:
      'Stage a security policy as inactive. Suspending a deny policy can EXPOSE traffic that a lower permit policy then allows, and suspending a permit policy can cut traffic, so name the policy deliberately. The device keeps the policy and only marks it inactive, so enableSecurityPolicy restores it unchanged. Policy name and both zones are required. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. Sends one request. Returns the policy, the statement staged and any warnings from the device.',
    input: DisableSecurityPolicyInputSchema,
    handler: async (ctx, input: DisableSecurityPolicyInput) =>
      stagePolicyStatement(ctx, 'disableSecurityPolicy', input, `deactivate ${policyPath(input)}`),
  },

  enableSecurityPolicy: {
    // Not an agent tool: the candidate is shared, so a staged policy change is published by the next
    // commit of anyone, and reactivating a suspended policy brings back whatever it permits or denies.
    isTool: false,
    scope: 'destroy',
    description:
      'Stage a suspended security policy as active again; it returns exactly as it was. Policy name and both zones are required. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. Sends one request. Returns the policy, the statement staged and any warnings from the device.',
    input: EnableSecurityPolicyInputSchema,
    handler: async (ctx, input: EnableSecurityPolicyInput) =>
      stagePolicyStatement(ctx, 'enableSecurityPolicy', input, `activate ${policyPath(input)}`),
  },
};
