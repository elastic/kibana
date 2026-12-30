/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApiServicesFixture, ScoutTestConfig } from '@kbn/scout';

/**
 * An APM integration with tail-based sampling on, as Fleet > Elastic APM > Edit integration
 * > Tail-based sampling sets it. The traces the Discover map reads are not touched: the
 * notice follows the configuration, and synthtrace writes straight to Elasticsearch, so
 * nothing is ever sampled here.
 *
 * Fleet policies belong to the whole cluster, not to a Scout space: have one at a time, and
 * remove it in the `afterAll` of the suite that made it.
 */
export const TAIL_SAMPLING_POLICY_NAME = 'scout-discover-latency-map-tail-sampling';

type FleetApi = ApiServicesFixture['fleet'];

/**
 * Whether the stack has an APM integration a test can edit: a local stateful one. Serverless
 * runs it as managed intake and Cloud does not give tests Fleet, and the tags of a test only
 * add to those of its describe, so the test has to skip itself. The same condition decides
 * the cleanup, so a policy is only ever looked for where it can have been made.
 */
export const canManageTailSamplingPolicies = (config: ScoutTestConfig): boolean =>
  !config.serverless && !config.isCloud;

const idsOf = (response: { data: { items?: Array<{ id: string }> } }) =>
  (response.data.items ?? []).map(({ id }) => id);

/** Removes the policies a run left behind, so a crashed one cannot turn the notice on for the next. */
export async function deleteTailSamplingPolicies(fleet: FleetApi): Promise<void> {
  const agentPolicies = await fleet.agent_policies.get({
    kuery: `ingest-agent-policies.name: "${TAIL_SAMPLING_POLICY_NAME}"`,
  });
  const packagePolicies = await fleet.package_policies.get({
    kuery: `ingest-package-policies.name: "${TAIL_SAMPLING_POLICY_NAME}"`,
  });
  for (const id of idsOf(packagePolicies)) {
    await fleet.package_policies.delete(id, { force: true });
  }
  for (const id of idsOf(agentPolicies)) {
    await fleet.agent_policies.delete(id, true);
  }
}

export async function createTailSamplingPolicy(fleet: FleetApi): Promise<void> {
  await deleteTailSamplingPolicies(fleet);
  const {
    data: { item: agentPolicy },
  } = await fleet.agent_policies.create({
    policyName: TAIL_SAMPLING_POLICY_NAME,
    policyNamespace: 'default',
    sysMonitoring: false,
  });
  const {
    data: {
      item: { version },
    },
  } = await fleet.integration.getPackage('apm');
  await fleet.package_policies.create({
    name: TAIL_SAMPLING_POLICY_NAME,
    namespace: 'default',
    policy_ids: [agentPolicy.id],
    package: { name: 'apm', version },
    // The input's key is its policy template and type; the variable is the checkbox.
    inputs: {
      'apmserver-apm': {
        enabled: true,
        vars: { tail_sampling_enabled: true },
      },
    },
  });
}
