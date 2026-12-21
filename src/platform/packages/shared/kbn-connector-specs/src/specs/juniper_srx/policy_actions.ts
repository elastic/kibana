/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { loadConfigurationBody, requireLoadSuccess, requireSetting, rpcRequest } from './client';
import { RPC } from './constants';
import {
  findPolicy,
  getConfigurationBody,
  readApplicationNames,
  readPolicies,
  subtreePath,
  type PolicyView,
} from './junos_config';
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

const POLICIES_SUBTREE = subtreePath(['security', RPC.policiesSubtree]);
const APPLICATIONS_SUBTREE = subtreePath(['applications']);

/** The catch-all application match. A policy that matches it is never edited by this connector. */
const ANY_APPLICATION = 'any';

interface PolicyTarget {
  policyName: string;
  fromZone: string;
  toZone: string;
}

/**
 * Reads the policy the action is about to change. User decision D2 asks for a clear failure when
 * the policy is missing, and the current match is what decides whether the edit is allowed at all
 * and whether it has already been made.
 */
const readPolicy = async (
  ctx: ActionContext,
  action: string,
  target: PolicyTarget
): Promise<PolicyView> => {
  const answer = await rpcRequest(ctx, {
    action,
    json: true,
    body: getConfigurationBody({
      database: 'candidate',
      format: 'json',
      subtree: POLICIES_SUBTREE,
    }),
  });
  const policy = findPolicy(readPolicies(answer), target);
  if (policy === undefined) {
    throw new Error(
      `Juniper SRX ${action}: security policy "${target.policyName}" does not exist from zone "${target.fromZone}" to zone "${target.toZone}" on the device. The connector never creates it.`
    );
  }
  return policy;
};

/**
 * Refuses a policy that does not deny. An application match is added to or removed from the policy
 * as it stands, so naming a permit policy would ADD the application to what the policy permits and
 * the commit would widen access, the opposite of a block. A policy whose action could not be read
 * is refused too.
 */
const requireDenyPolicy = (action: string, target: PolicyTarget, policy: PolicyView): void => {
  if (policy.action === 'deny' || policy.action === 'reject') return;
  throw new Error(
    `Juniper SRX ${action}: security policy "${target.policyName}" from zone "${target.fromZone}" to zone "${target.toZone}" ${
      policy.action === undefined
        ? 'has no action the connector can read'
        : `has the action ${policy.action}`
    }, not deny or reject, so changing its application match would not block traffic${
      policy.action === 'permit' ? ' and would widen what it permits' : ''
    }. Name a deny policy, in the call or in the connector settings (denyPolicyName).`
  );
};

/**
 * Refuses an application the device does not know. A name the device has never heard of loads into
 * the candidate without complaint and only fails at the commit, and that commit publishes the whole
 * shared candidate, so one mistyped name would block every edit staged on the device, including
 * another operator's. The read asks for the inherited defaults as well, because the applications
 * Junos OS ships live in a hidden group.
 */
const requireApplication = async (
  ctx: ActionContext,
  action: string,
  applicationName: string
): Promise<void> => {
  const answer = await rpcRequest(ctx, {
    action,
    json: true,
    body: getConfigurationBody({
      database: 'candidate',
      format: 'json',
      inheritDefaults: true,
      subtree: APPLICATIONS_SUBTREE,
    }),
  });
  if (readApplicationNames(answer).has(applicationName)) return;
  throw new Error(
    `Juniper SRX ${action}: application "${applicationName}" does not exist on the device, as an application or as an application set. Staging it would leave a reference the device cannot resolve and fail the commit of everything staged on the device. Use listApplications to find the name, or create the application on the device first.`
  );
};

/** The deny policy an application action edits: from the call, or from the connector settings. */
const applicationTarget = (
  ctx: ActionContext,
  action: string,
  input: { policyName?: string; fromZone?: string; toZone?: string }
): PolicyTarget => ({
  policyName:
    input.policyName ?? requireSetting(ctx, action, 'denyPolicyName', 'deny security policy'),
  fromZone:
    input.fromZone ?? requireSetting(ctx, action, 'fromZone', 'source zone of the deny policy'),
  toZone:
    input.toZone ?? requireSetting(ctx, action, 'toZone', 'destination zone of the deny policy'),
});

const policyPath = (target: PolicyTarget): string =>
  `security policies from-zone ${target.fromZone} to-zone ${target.toZone} policy ${target.policyName}`;

const policyOutput = (target: PolicyTarget) => ({
  name: target.policyName,
  fromZone: target.fromZone,
  toZone: target.toZone,
});

export const policyActions: ConnectorSpec['actions'] = {
  blockApplication: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage a block for an application by adding it to the match of an existing deny security policy. Nothing is enforced until the candidate configuration is committed, which this connector does not offer to agents, and that commit publishes the whole candidate configuration of the device. The connector never creates the policy. The request is refused when the policy is not a deny or reject policy, because adding the application to a permit policy would widen what it permits, when the policy already matches every application, because adding a named application there would change what the policy matches, and when the device does not know the application, because a reference it cannot resolve fails the commit of everything staged on the device. Sends one configuration request, preceded by one lookup that reads the policy and, when the application is not matched yet, one that reads the applications. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the policy, the applications it matches afterwards, the statements staged and an outcome of staged or alreadyPresent.',
    input: BlockApplicationInputSchema,
    handler: async (ctx, input: BlockApplicationInput) => {
      const action = 'blockApplication';
      const target = applicationTarget(ctx, action, input);
      const policy = await readPolicy(ctx, action, target);
      requireDenyPolicy(action, target, policy);

      if (policy.applications.includes(ANY_APPLICATION)) {
        throw new Error(
          `Juniper SRX ${action}: security policy "${target.policyName}" matches every application, so adding "${input.applicationName}" would change what it matches. Edit the policy on the device, or name a policy that matches named applications.`
        );
      }
      if (policy.applications.includes(input.applicationName)) {
        return {
          staged: false,
          outcome: 'alreadyPresent',
          policy: policyOutput(target),
          applications: policy.applications,
          statements: [],
          committed: false,
        };
      }
      await requireApplication(ctx, action, input.applicationName);

      const statements = [`set ${policyPath(target)} match application ${input.applicationName}`];
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        policy: policyOutput(target),
        applications: [...policy.applications, input.applicationName],
        statements,
        committed: false,
      };
    },
  },

  unblockApplication: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage the removal of an application from the match of a deny security policy. The request is refused when the policy is not a deny or reject policy, and when the application is the only one the policy matches, because the device would then hold a policy with no application match and the commit would fail for every edit staged on the device. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. Sends one configuration request, preceded by one lookup that reads the policy. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the policy, the applications it matches afterwards, the statements staged and an outcome of staged or alreadyAbsent.',
    input: UnblockApplicationInputSchema,
    handler: async (ctx, input: UnblockApplicationInput) => {
      const action = 'unblockApplication';
      const target = applicationTarget(ctx, action, input);
      const policy = await readPolicy(ctx, action, target);
      requireDenyPolicy(action, target, policy);

      if (!policy.applications.includes(input.applicationName)) {
        return {
          staged: false,
          outcome: 'alreadyAbsent',
          policy: policyOutput(target),
          applications: policy.applications,
          statements: [],
          committed: false,
        };
      }
      if (policy.applications.length === 1) {
        throw new Error(
          `Juniper SRX ${action}: "${input.applicationName}" is the only application security policy "${target.policyName}" matches, and a policy with no application match fails the commit of everything staged on the device. Add another application first, or disable the policy instead.`
        );
      }

      const statements = [
        `delete ${policyPath(target)} match application ${input.applicationName}`,
      ];
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        policy: policyOutput(target),
        applications: policy.applications.filter((name) => name !== input.applicationName),
        statements,
        committed: false,
      };
    },
  },

  disableSecurityPolicy: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage a security policy as inactive. Suspending a deny policy can EXPOSE traffic that a lower permit policy then allows, and suspending a permit policy can cut traffic the same way, so name the policy deliberately and tell the user what it protects before you call this. The change is only staged: it alters nothing the device enforces until the candidate configuration is committed, which this connector does not offer to agents, so this action on its own cannot change enforcement. It is reversible with enableSecurityPolicy, which restores the policy unchanged, because the device keeps a suspended policy and only marks it inactive. Policy name and both zones are required and this action never falls back to the connector settings, so a policy is never suspended by accident. Sends one configuration request, preceded by one lookup that reads the policy. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the policy, the statement staged and an outcome of staged or alreadyInactive.',
    input: DisableSecurityPolicyInputSchema,
    handler: async (ctx, input: DisableSecurityPolicyInput) => {
      const action = 'disableSecurityPolicy';
      const policy = await readPolicy(ctx, action, input);
      if (policy.inactive) {
        return {
          staged: false,
          outcome: 'alreadyInactive',
          policy: policyOutput(input),
          statements: [],
          committed: false,
        };
      }
      const statements = [`deactivate ${policyPath(input)}`];
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        policy: policyOutput(input),
        statements,
        committed: false,
      };
    },
  },

  enableSecurityPolicy: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage a suspended security policy as active again. The policy returns exactly as it was, because suspending it only marked it inactive, and traffic matches it again once the configuration is committed. Policy name and both zones are required. Sends one configuration request, preceded by one lookup that reads the policy. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the policy, the statement staged and an outcome of staged or alreadyActive.',
    input: EnableSecurityPolicyInputSchema,
    handler: async (ctx, input: EnableSecurityPolicyInput) => {
      const action = 'enableSecurityPolicy';
      const policy = await readPolicy(ctx, action, input);
      if (!policy.inactive) {
        return {
          staged: false,
          outcome: 'alreadyActive',
          policy: policyOutput(input),
          statements: [],
          committed: false,
        };
      }
      const statements = [`activate ${policyPath(input)}`];
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        policy: policyOutput(input),
        statements,
        committed: false,
      };
    },
  },
};
