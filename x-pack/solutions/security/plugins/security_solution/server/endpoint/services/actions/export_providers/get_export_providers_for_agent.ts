/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeQuotes } from '@kbn/es-query';
import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common';
import { getExportProviders } from '../../../../../common/endpoint/models/export_providers';
import { RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES } from '../../../../../common/endpoint/service/response_actions/constants';
import type { ExportProvider, PolicyData } from '../../../../../common/endpoint/types';
import { EndpointHttpError, NotFoundError } from '../../../errors';
import { EndpointHostNotFoundError } from '../../metadata';
import { catchAndWrapError } from '../../../utils/wrap_errors';
import type { EndpointAppContextService } from '../../../endpoint_app_context_services';
import { EndpointIntegrationFleetError } from '../../../../fleet_integration/handlers/errors';
import { rejectResponseActionsInOverrides } from '../../../../fleet_integration/handlers/export_provider_credentials';

interface GetExportProvidersForAgentOptions {
  endpointService: EndpointAppContextService;
  spaceId: string;
  /** Fleet agent id of the host */
  agentId: string;
}

/** Message for export providers in an agent's Elastic Defend policy that can't be used as stored. */
export const getInvalidExportProvidersMessage = (agentId: string, reason: string): string =>
  `Export providers in the Elastic Defend policy of agent [${agentId}] aren't valid (${reason}). Save them again on the Storage providers tab of the Elastic Defend policy`;

/** The Endpoint input config of an Elastic Defend package policy, refused unless the host receives it as stored. */
export const getExportInputConfig = (
  packagePolicy: PolicyData
): PolicyData['inputs'][0]['config'] => {
  // Fleet skips disabled inputs, merges `config` over a stored `compiled_input` and applies
  // `overrides` last. Elastic Defend only writes one enabled input without either, so any other
  // shape (written through the API or the saved objects API) is refused rather than guessed at.
  const { inputs } = packagePolicy;
  const inputCount = inputs?.length ?? 0;

  if (inputCount !== 1) {
    throw new EndpointIntegrationFleetError(
      `the policy must have exactly one input, it has ${inputCount}`
    );
  }

  const [input] = inputs;

  if (input.type !== 'endpoint') {
    throw new EndpointIntegrationFleetError('the policy input must be of type endpoint');
  }

  if (!input.enabled) {
    throw new EndpointIntegrationFleetError('the policy input is disabled');
  }

  // `PolicyData` types the input without Fleet's `compiled_input`
  if ('compiled_input' in input && input.compiled_input != null) {
    throw new EndpointIntegrationFleetError('the policy input has a compiled_input');
  }

  rejectResponseActionsInOverrides(packagePolicy);

  if (!input.config?.policy?.value) {
    throw new EndpointIntegrationFleetError('the policy configuration is missing');
  }

  return input.config;
};

/** The export providers in the agent's Elastic Defend policy, found through the agent's Fleet assignment as action dispatch does. */
export const getExportProvidersForAgent = async ({
  endpointService,
  spaceId,
  agentId,
}: GetExportProvidersForAgentOptions): Promise<ExportProvider[]> => {
  const [host] = await endpointService
    .getEndpointMetadataService(spaceId)
    .getMetadataForEndpoints([agentId]);

  if (!host) {
    throw new EndpointHostNotFoundError(`Endpoint with id ${agentId} not found`);
  }

  const fleetAgentId = host.elastic.agent.id;
  const fleetServices = endpointService.getInternalFleetServices(spaceId);
  const soClient = fleetServices.savedObjects.createInternalScopedSoClient({ spaceId });

  const [agent] = await fleetServices.fetchAgentsById([fleetAgentId]).catch(catchAndWrapError);

  if (!agent || !agent.policy_id) {
    throw new NotFoundError(`Agent [${fleetAgentId}] is not assigned to an agent policy`);
  }

  const agentPolicyId = agent.policy_id;
  const integrations = RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES.endpoint;
  const kuery = `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name: (${integrations.join(
    ' OR '
  )}) AND ${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.policy_ids: ("${escapeQuotes(agentPolicyId)}")`;

  const { items: integrationPolicies } = await fleetServices.packagePolicy
    .list(soClient, { perPage: 10_000, kuery })
    .catch(catchAndWrapError);

  const packagePolicy = integrationPolicies.find(
    (policy) =>
      policy.policy_ids.includes(agentPolicyId) && integrations.includes(policy.package?.name ?? '')
  );

  if (!packagePolicy) {
    throw new NotFoundError(
      `No Elastic Defend integration policy found for agent policy [${agentPolicyId}]`
    );
  }

  let inputConfig: PolicyData['inputs'][0]['config'];

  try {
    inputConfig = getExportInputConfig(packagePolicy as PolicyData);
  } catch (error) {
    if (!(error instanceof EndpointIntegrationFleetError)) {
      throw error;
    }

    throw new EndpointHttpError(getInvalidExportProvidersMessage(agentId, error.message), 400);
  }

  return getExportProviders(inputConfig.policy.value);
};
