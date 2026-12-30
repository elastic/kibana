/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import Boom from '@hapi/boom';
import { v4 as uuidv4 } from 'uuid';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  ElasticsearchClient,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { escapeKuery } from '@kbn/es-query';
import type { FleetStartContract } from '@kbn/fleet-plugin/server';
import type { FleetActionRequest } from '@kbn/fleet-plugin/server/services/actions';
import type { Agent, NewPackagePolicy, PackagePolicy } from '@kbn/fleet-plugin/common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  AgentConnectorRequest,
  AgentConnectorResponse,
  AgentConnectorRunner,
  AgentConnectorSyncParams,
} from '@kbn/actions-plugin/server';

export const CONNECTOR_RUNNER_PACKAGE = 'connector_runner';
const CONNECTOR_RUNNER_POLICY_TEMPLATE = 'runner';
const INPUT_TYPE = 'http_action';
const REQUEST_ACTION = 'request';

const ACTION_TIMEOUT_SECONDS = 60;
const MAX_AGENTS_PER_POLICY = 100;
// How long Fleet Server keeps offering the action to the agent before it expires undelivered.
const DELIVERY_TIMEOUT_MS = 60_000;
const RESULT_GRACE_MS = 30_000;
const INITIAL_POLL_INTERVAL_MS = 250;
const MAX_POLL_INTERVAL_MS = 2_000;

export interface AgentConnectorRunnerStartServices {
  fleet: FleetStartContract;
  spaces?: SpacesPluginStart;
  esClient: ElasticsearchClient;
  getSoClient: (spaceId: string) => SavedObjectsClientContract;
}

interface ActionResult {
  result?: {
    status_code?: number;
    headers?: Array<{ name: string; value: string }>;
    truncated?: boolean;
    body?: string;
  };
  error?: string;
}

export const getPackagePolicyId = (connectorId: string) => `connector-${connectorId}`;

const getPackagePolicyName = (connectorTypeId: string, connectorId: string) =>
  `${connectorTypeId.replace(/^\./, '')}-connector-${connectorId}`;

/** Fleet throws or returns null for a missing object, depending on the service. */
const nullIfNotFound = async <T>(promise: Promise<T | null>): Promise<T | null> => {
  try {
    return await promise;
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
};

const isIntegrationConflict = (error: Error): boolean =>
  SavedObjectsErrorHelpers.isConflictError(error) || error.name === 'PackagePolicyNameExistsError';

// Fleet names a package policy input `<type>-<policy template>-<package policy id>`.
const getInputId = (connectorId: string) =>
  `${INPUT_TYPE}-${CONNECTOR_RUNNER_POLICY_TEMPLATE}-${getPackagePolicyId(connectorId)}`;

/** Maps a connector's auth to the vars of the connector_runner integration. */
const toIntegrationAuthVars = (secrets: Record<string, unknown>): Record<string, string> => {
  const authType = typeof secrets.authType === 'string' ? secrets.authType : 'none';
  switch (authType) {
    case 'none':
      return {};
    case 'bearer':
      return { token: String(secrets.token ?? '') };
    case 'bearer_with_tls':
      if (secrets.caCert || (secrets.verificationMode && secrets.verificationMode !== 'full')) {
        throw new Error(
          'A custom CA certificate or TLS verification mode cannot run on Elastic Agent yet'
        );
      }
      return { token: String(secrets.token ?? '') };
    case 'basic':
      return {
        username: String(secrets.username ?? ''),
        password: String(secrets.password ?? ''),
      };
    default:
      throw new Error(`Auth type "${authType}" can't run on Elastic Agent yet`);
  }
};

const hasHealthyInput = ({ components }: Agent, inputId: string): boolean =>
  (components ?? []).some(({ units }) =>
    (units ?? []).some(({ id, status }) => id.endsWith(inputId) && status === 'HEALTHY')
  );

/**
 * Runs agent-based connectors through a `connector_runner` package policy per
 * connector. The package policy holds the connector's base URL and credentials
 * (as Fleet secrets); Kibana sends each request without credentials in a Fleet
 * `INPUT_ACTION`, signed so that the agent only accepts requests from Kibana, and
 * the integration's `http_action` input adds the credentials.
 */
export class FleetAgentConnectorRunner implements AgentConnectorRunner {
  private readonly logger: Logger;
  private readonly getStartServices: () => Promise<AgentConnectorRunnerStartServices>;

  constructor({
    logger,
    getStartServices,
  }: {
    logger: Logger;
    getStartServices: () => Promise<AgentConnectorRunnerStartServices>;
  }) {
    this.logger = logger;
    this.getStartServices = getStartServices;
  }

  public async ensureAuthorized({ request }: { request: KibanaRequest }): Promise<void> {
    const { fleet } = await this.getStartServices();
    const { integrations } = await fleet.authz.fromRequest(request);
    // The privileges Fleet requires to add, edit or delete an integration.
    if (!integrations.writeIntegrationPolicies) {
      throw Boom.forbidden(
        'Saving or deleting a connector that runs on Elastic Agent requires the "All" privilege for both Agent policies and Integrations'
      );
    }
  }

  public async syncConnector({
    connectorId,
    connectorTypeId,
    agentPolicyId,
    baseUrl,
    secrets,
    request,
    isUpdate,
  }: AgentConnectorSyncParams): Promise<void> {
    const services = await this.getStartServices();
    const { fleet, esClient } = services;
    const soClient = services.getSoClient(this.getSpaceId(services, request));
    const id = getPackagePolicyId(connectorId);

    // Fleet doesn't check this for internal callers. The client only sees the connector's space.
    const agentPolicy = await nullIfNotFound(
      fleet.agentPolicyService.get(soClient, agentPolicyId, false)
    );
    if (!agentPolicy) {
      throw Boom.badRequest(`agent policy "${agentPolicyId}" doesn't exist in this space`);
    }

    const existing = await nullIfNotFound(fleet.packagePolicyService.get(soClient, id));
    if (existing && !isUpdate) {
      throw Boom.conflict(`an integration for connector ID "${connectorId}" already exists`);
    }

    const newPolicy = await this.buildPackagePolicy(services, soClient, {
      connectorId,
      connectorTypeId,
      agentPolicyId,
      vars: { url: baseUrl, ...toIntegrationAuthVars(secrets) },
    });

    if (existing) {
      await fleet.packagePolicyService.update(
        soClient,
        esClient,
        id,
        { ...newPolicy, version: existing.version },
        { force: true }
      );
      this.logger.debug(`Connector "${connectorId}": updated package policy "${id}"`);
    } else {
      try {
        await fleet.packagePolicyService.create(soClient, esClient, newPolicy, { id });
      } catch (error) {
        // Fleet can fail after it saved the integration. On a conflict, it is someone else's.
        if (!isIntegrationConflict(error)) {
          await this.deleteConnector({ connectorId, request }).catch((deleteError) =>
            this.logger.error(
              `Connector "${connectorId}": package policy "${id}" may be left behind: ${deleteError.message}`
            )
          );
        }
        throw error;
      }
      this.logger.debug(`Connector "${connectorId}": created package policy "${id}"`);
    }
  }

  public async deleteConnector({
    connectorId,
    request,
  }: {
    connectorId: string;
    request?: KibanaRequest;
  }): Promise<void> {
    const services = await this.getStartServices();
    const soClient = services.getSoClient(this.getSpaceId(services, request));
    const id = getPackagePolicyId(connectorId);
    const [result] = await services.fleet.packagePolicyService.delete(
      soClient,
      services.esClient,
      [id],
      { force: true }
    );
    if (result && !result.success && result.statusCode !== 404) {
      throw new Error(`failed to delete package policy "${id}": ${result.body?.message}`);
    }
  }

  public async execute({
    connectorId,
    connectorTypeId,
    agentPolicyId,
    request,
    kibanaRequest,
    signal,
  }: {
    connectorId: string;
    connectorTypeId: string;
    agentPolicyId: string;
    request: AgentConnectorRequest;
    kibanaRequest?: KibanaRequest;
    signal?: AbortSignal;
  }): Promise<AgentConnectorResponse> {
    const services = await this.getStartServices();
    const { fleet } = services;
    const spaceId = this.getSpaceId(services, kibanaRequest);
    const inputId = getInputId(connectorId);
    await this.ensureLinked(services, { connectorId, connectorTypeId, agentPolicyId, spaceId });
    const agentId = await this.selectAgent({ fleet, spaceId, agentPolicyId, inputId });

    const actionId = uuidv4();
    const createdAt = Date.now();
    const actionsClient = fleet.createFleetActionsClient(INPUT_TYPE);
    const action: FleetActionRequest = {
      action_id: actionId,
      '@timestamp': new Date(createdAt).toISOString(),
      expiration: new Date(createdAt + DELIVERY_TIMEOUT_MS).toISOString(),
      type: 'INPUT_ACTION',
      input_type: INPUT_TYPE,
      agents: [agentId],
      timeout: ACTION_TIMEOUT_SECONDS,
      user_id: undefined,
      data: {
        space_id: spaceId,
        input_id: inputId,
        action: REQUEST_ACTION,
        params: {
          method: request.method,
          url: request.url,
          headers: request.headers,
          ...(request.body !== undefined ? { body: request.body } : {}),
        },
      },
    };
    const { data, signature } = await fleet.messageSigningService.sign(action);
    await actionsClient.create({
      ...action,
      signed: { data: data.toString('base64'), signature },
    });
    this.logger.debug(
      `Connector "${connectorId}": sent ${request.method} as action "${actionId}" to agent "${agentId}"`
    );

    const deadline =
      createdAt + DELIVERY_TIMEOUT_MS + ACTION_TIMEOUT_SECONDS * 1000 + RESULT_GRACE_MS;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const {
        items: [ack],
      } = await actionsClient.getResultsByIds([actionId]);
      if (ack) {
        const response = ack.action_response?.[INPUT_TYPE] as ActionResult | undefined;
        const error = response?.error ?? ack.error;
        if (error) {
          throw new Error(`agent "${ack.agent_id}" failed the request: ${error}`);
        }
        const result = response?.result;
        if (result?.status_code === undefined) {
          throw new Error(`agent "${ack.agent_id}" returned no response`);
        }
        return {
          status: result.status_code,
          headers: Object.fromEntries(
            (result.headers ?? []).map(({ name, value }) => [name, value])
          ),
          body: result.body ?? '',
          truncated: result.truncated ?? false,
        };
      }
      if (Date.now() >= deadline) {
        throw new Error(`timed out waiting for agent "${agentId}" to run action "${actionId}"`);
      }
      await sleep(
        Math.min(INITIAL_POLL_INTERVAL_MS * 2 ** attempt, MAX_POLL_INTERVAL_MS),
        undefined,
        { signal }
      );
    }
  }

  /**
   * The integration is found by the connector's ID, but an import can replace a connector under
   * the same ID without going through the save hooks and their authorization. So its type and
   * agent policy must still be the ones the integration was created for.
   */
  private async ensureLinked(
    { fleet, getSoClient }: AgentConnectorRunnerStartServices,
    {
      connectorId,
      connectorTypeId,
      agentPolicyId,
      spaceId,
    }: { connectorId: string; connectorTypeId: string; agentPolicyId: string; spaceId: string }
  ): Promise<void> {
    const policy: PackagePolicy | null = await nullIfNotFound(
      fleet.packagePolicyService.get(getSoClient(spaceId), getPackagePolicyId(connectorId))
    );
    const isLinked =
      policy?.package?.name === CONNECTOR_RUNNER_PACKAGE &&
      policy.name === getPackagePolicyName(connectorTypeId, connectorId) &&
      policy.policy_ids.includes(agentPolicyId);
    if (!isLinked) {
      throw new Error(
        `connector "${connectorId}" is not linked to an integration in agent policy "${agentPolicyId}". Save the connector again to link it`
      );
    }
  }

  private getSpaceId(
    { spaces }: AgentConnectorRunnerStartServices,
    request?: KibanaRequest
  ): string {
    return request && spaces ? spaces.spacesService.getSpaceId(request) : DEFAULT_SPACE_ID;
  }

  private async buildPackagePolicy(
    { fleet }: AgentConnectorRunnerStartServices,
    soClient: SavedObjectsClientContract,
    {
      connectorId,
      connectorTypeId,
      agentPolicyId,
      vars,
    }: {
      connectorId: string;
      connectorTypeId: string;
      agentPolicyId: string;
      vars: Record<string, string>;
    }
  ): Promise<NewPackagePolicy> {
    const base = await fleet.packagePolicyService.buildPackagePolicyFromPackage(
      soClient,
      CONNECTOR_RUNNER_PACKAGE,
      { logger: this.logger }
    );
    if (!base) {
      throw new Error(`the ${CONNECTOR_RUNNER_PACKAGE} integration is not installed`);
    }

    let found = false;
    const inputs = base.inputs.map((input) => {
      if (
        input.type !== INPUT_TYPE ||
        input.policy_template !== CONNECTOR_RUNNER_POLICY_TEMPLATE
      ) {
        return { ...input, enabled: false };
      }
      found = true;
      return {
        ...input,
        enabled: true,
        streams: input.streams.map((stream) => ({
          ...stream,
          enabled: true,
          vars: Object.fromEntries(
            Object.entries(stream.vars ?? {}).map(([name, v]) => [
              name,
              name in vars ? { ...v, value: vars[name] } : v,
            ])
          ),
        })),
      };
    });
    if (!found) {
      throw new Error(`the ${CONNECTOR_RUNNER_PACKAGE} integration has no ${INPUT_TYPE} input`);
    }

    return {
      ...base,
      name: getPackagePolicyName(connectorTypeId, connectorId),
      description: `Runs requests of connector ${connectorId}. Managed by Kibana connectors.`,
      namespace: 'default',
      policy_ids: [agentPolicyId],
      enabled: true,
      // Edited only through the connector: Fleet rejects changes without force.
      is_managed: true,
      inputs,
    };
  }

  private async selectAgent({
    fleet,
    spaceId,
    agentPolicyId,
    inputId,
  }: {
    fleet: FleetStartContract;
    spaceId: string;
    agentPolicyId: string;
    inputId: string;
  }): Promise<string> {
    const { agents } = await fleet.agentService.asInternalScopedUser(spaceId).listAgents({
      kuery: `policy_id:${escapeKuery(agentPolicyId)} and status:online`,
      showInactive: false,
      perPage: MAX_AGENTS_PER_POLICY,
    });
    const candidates = agents.filter((agent) => hasHealthyInput(agent, inputId));
    if (candidates.length === 0) {
      throw new Error(
        `no online agent in agent policy "${agentPolicyId}" is running this connector yet`
      );
    }
    return candidates[Math.floor(Math.random() * candidates.length)].id;
  }
}
