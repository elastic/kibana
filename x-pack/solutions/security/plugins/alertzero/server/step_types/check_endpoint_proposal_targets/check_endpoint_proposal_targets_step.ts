/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import {
  checkEndpointProposalTargetsStepCommonDefinition,
  type CheckEndpointProposalTargetsOutput,
} from '../../../common/step_types/check_endpoint_proposal_targets';
import type { ResolveHostEnrollment } from '../../services/fleet/resolve_host_enrollment';
import {
  buildRejectedTargetsNote,
  checkEndpointProposalTargets,
  type EndpointTargetScope,
} from './classify_endpoint_targets';

export interface CheckEndpointProposalTargetsStepDependencies {
  /**
   * Space-scoped per call: hostnames are not unique across spaces. Must throw when Fleet cannot
   * answer, so an outage fails the check rather than reading as "no such host".
   */
  getResolveHostEnrollment: (spaceId: string) => ResolveHostEnrollment;
}

const cleanNames = (hostNames: readonly string[]): string[] =>
  hostNames.map((name) => name.trim()).filter((name) => name !== '');

/**
 * The agent of each host name that resolves to exactly one enrolled agent, looked up once per
 * name however many sources mention it. The resolver reports an unknown host and an ambiguous one
 * as unenrolled, so neither becomes a valid target. A failed lookup throws, which fails the step:
 * the workflow then reports the targets as unverified.
 */
const resolveAgentIdsByHostName = async (
  hostNames: readonly string[],
  resolveHostEnrollment: ResolveHostEnrollment
): Promise<Map<string, string>> => {
  const agentIdsByHostName = new Map<string, string>();
  for (const name of new Set(cleanNames(hostNames))) {
    const enrollment = await resolveHostEnrollment(name);
    if (enrollment.enrolled) {
      agentIdsByHostName.set(name, enrollment.agentId);
    }
  }
  return agentIdsByHostName;
};

/**
 * Workflow adapter for the endpoint target check: resolves the analyzed host and the blast-radius
 * hosts in the workflow's own space, then hands the proposals to `checkEndpointProposalTargets`.
 */
export const getCheckEndpointProposalTargetsStepDefinition = ({
  getResolveHostEnrollment,
}: CheckEndpointProposalTargetsStepDependencies) =>
  createServerStepDefinition({
    ...checkEndpointProposalTargetsStepCommonDefinition,
    handler: async (context) => {
      try {
        const input = checkEndpointProposalTargetsStepCommonDefinition.inputSchema.parse(
          context.input
        );
        const spaceId = context.contextManager.getContext().workflow.spaceId;
        const { proposals, analyzedHostName } = input;
        const resolveHostEnrollment = getResolveHostEnrollment(spaceId);

        const citedAlertHostNames = input.citedAlertHostNames ?? [];
        const affectedHostNames = input.affectedHostNames ?? [];
        const agentIdsByHostName = await resolveAgentIdsByHostName(
          [analyzedHostName, ...citedAlertHostNames, ...affectedHostNames],
          resolveHostEnrollment
        );
        const agentIdsOf = (hostNames: readonly string[]): Set<string> =>
          new Set(
            cleanNames(hostNames).flatMap((name) => {
              const agentId = agentIdsByHostName.get(name);
              return agentId === undefined ? [] : [agentId];
            })
          );

        const analyzedAgentId = agentIdsByHostName.get(analyzedHostName.trim());
        const scope: EndpointTargetScope = {
          analyzedAgentId,
          citedAlertAgentIds: agentIdsOf(citedAlertHostNames),
          affectedAgentIds: agentIdsOf(affectedHostNames),
        };

        const { proposals: checked, rejected } = checkEndpointProposalTargets({
          proposals,
          scope,
          analyzedHostName,
        });
        const output: CheckEndpointProposalTargetsOutput = {
          proposals: checked,
          rejectedCount: rejected.length,
          rejectedNote: buildRejectedTargetsNote({
            rejected,
            analyzedHostName,
            analyzedHostResolved: analyzedAgentId !== undefined,
          }),
        };
        return { output };
      } catch (error) {
        if (error instanceof ExecutionError) {
          throw error;
        }
        throw new ExecutionError({
          type: 'ApiError',
          message: error instanceof Error ? error.message : 'Failed to check proposal targets',
        });
      }
    },
  });
