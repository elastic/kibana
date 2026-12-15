/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { isAgentNotFoundError, isAgentUnavailableError } from '@kbn/agent-builder-common';
import type { AgentRegistry } from '@kbn/agent-builder-server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { RelayClientContract } from '@kbn/actions-plugin/server';
import type { ElasticAppsProvider, ElasticAppsServer } from '../types';
import { AppUnavailableError, toErrorMessage } from './errors';

/**
 * Selects the server-owned Relay platform assumer. The id (`relay-service`) is
 * resolved inside the security plugin; this call cannot name another principal.
 */
const RELAY_PLATFORM_ASSUMERS = ['relay'] as const;

export interface MintedRelayCredential {
  installAuth: { kibana_api_key: string } | { uiam_service_account_id: string };
  stored:
    | { apiKeyId: string; serviceAccountId: null }
    | { apiKeyId: null; serviceAccountId: string };
  resolveAgentId(): Promise<string | undefined>;
  revoke(context: string): Promise<void>;
}

/** The credential Relay presents for this deployment, minted from the provider's settings. */
export class RelayCredentials {
  constructor(
    private readonly server: ElasticAppsServer,
    private readonly logger: Logger
  ) {}

  /** Best-effort key invalidation: never blocks the caller, only logs on failure. */
  async invalidateApiKey(apiKeyId: string, context: string): Promise<void> {
    await this.server.security.authc.apiKeys
      .invalidateAsInternalUser({ ids: [apiKeyId] })
      .catch((error) => {
        this.logger.warn(`Failed to invalidate API key ${apiKeyId} ${context}: ${error.message}`);
      });
  }

  async revokeServiceAccount(
    request: KibanaRequest,
    serviceAccountId: string,
    context: string
  ): Promise<void> {
    await this.server.core.security.serviceAccounts
      .delete(request, serviceAccountId, {
        force: true,
      })
      .catch((error) => {
        this.logger.warn(
          `Failed to revoke service account ${serviceAccountId} ${context}: ${error.message}`
        );
      });
  }

  private async mintApiKeyCredential(
    request: KibanaRequest,
    provider: ElasticAppsProvider
  ): Promise<MintedRelayCredential> {
    // A managed key minted on behalf of the connecting user. It survives their deletion (ES keys
    // outlive their owner), but the grant intersects with the owner's privileges, so the connecting
    // user must hold everything the provider's descriptor asks for or the key is silently
    // under-privileged.
    const apiKeyResult = await this.server.security.authc.apiKeys.grantAsInternalUser(
      request,
      provider.apiKey
    );

    if (!apiKeyResult) {
      throw new Error('Unable to create an API key (API keys are disabled)');
    }

    const encodedApiKey = Buffer.from(`${apiKeyResult.id}:${apiKeyResult.api_key}`).toString(
      'base64'
    );

    return {
      installAuth: { kibana_api_key: encodedApiKey },
      stored: { apiKeyId: apiKeyResult.id, serviceAccountId: null },
      resolveAgentId: () => this.resolveAgentId(encodedApiKey, provider),
      revoke: (context) => this.invalidateApiKey(apiKeyResult.id, context),
    };
  }

  private async relayRoleExists(request: KibanaRequest, name: string): Promise<boolean> {
    const { roles } = await this.server.core.elasticsearch.client
      .asScoped(request)
      .asCurrentUser.security.queryRole({ query: { term: { name } }, size: 1 });
    return roles.length > 0;
  }

  private async mintServiceAccountCredential(
    request: KibanaRequest,
    provider: ElasticAppsProvider
  ): Promise<MintedRelayCredential> {
    if (!this.server.isServerless) {
      throw new AppUnavailableError(
        'Relay UIAM install is not supported on this distribution. `xpack.actions.relay.uiam.enabled` is Serverless-only.'
      );
    }

    const serviceAccounts = this.server.core.security.serviceAccounts;

    if (!serviceAccounts.isEnabled()) {
      throw new AppUnavailableError(
        'Relay UIAM install requires UIAM service accounts. Enable `xpack.security.serviceAccounts` and configure `xpack.security.uiam`.'
      );
    }

    const { namePrefix, roles } = provider.serviceAccount;
    for (const role of roles) {
      if (!(await this.relayRoleExists(request, role))) {
        throw new AppUnavailableError(
          `The role [${role}] required by the Elastic Slack app does not exist on this deployment.`
        );
      }
    }

    const { id: serviceAccountId } = await serviceAccounts.create(request, {
      fullName: `${namePrefix}-${randomUUID()}`, // Add an uuid as name could collide even after a deletion
      roles,
      platformAssumers: RELAY_PLATFORM_ASSUMERS,
    });

    return {
      installAuth: { uiam_service_account_id: serviceAccountId },
      stored: { apiKeyId: null, serviceAccountId },
      // TODO: use resolveAgentId once Relay is space aware
      resolveAgentId: async () =>
        this.server.agentBuilder ? provider.getAgentIds()[0] : undefined,
      revoke: (context) => this.revokeServiceAccount(request, serviceAccountId, context),
    };
  }

  mint(
    request: KibanaRequest,
    { relayClient, provider }: { relayClient: RelayClientContract; provider: ElasticAppsProvider }
  ): Promise<MintedRelayCredential> {
    return relayClient.uiamEnabled
      ? this.mintServiceAccountCredential(request, provider)
      : this.mintApiKeyCredential(request, provider);
  }

  /**
   * Relay posts every turn to `kibana_url`, which has no space prefix, so turns run in the default
   * space whatever space Connect was clicked from. Agent Builder accepts an unknown agent id and
   * only fails the run, so the first of the provider's agents that exists and is available is
   * declared, checked with the minted key because that is the credential Relay presents.
   */
  private async resolveAgentId(
    encodedApiKey: string,
    provider: ElasticAppsProvider
  ): Promise<string | undefined> {
    const { agentBuilder } = this.server;
    if (!agentBuilder) {
      return undefined;
    }
    const request = kibanaRequestFactory({
      headers: { authorization: `ApiKey ${encodedApiKey}` },
      path: '/',
      spaceId: DEFAULT_SPACE_ID,
    });
    try {
      const registry = await agentBuilder.agents.getRegistry({ request });
      for (const agentId of provider.getAgentIds()) {
        if (await this.isAgentAvailable(registry, agentId)) {
          return agentId;
        }
      }
      this.logger.debug('No Slack agent is available, Slack turns will use the default agent');
    } catch (error) {
      this.logger.warn(
        `Failed to look up the Slack agents, Slack turns will use the default agent: ${toErrorMessage(
          error
        )}`
      );
    }
    return undefined;
  }

  private async isAgentAvailable(registry: AgentRegistry, agentId: string): Promise<boolean> {
    try {
      // `get` rather than `has`: only `get` runs the agent's availability gate, which rejects runs
      // the same way Relay's turns would be rejected.
      await registry.get(agentId);
      return true;
    } catch (error) {
      if (isAgentNotFoundError(error) || isAgentUnavailableError(error)) {
        this.logger.debug(`${agentId} is not available in the default space for Slack turns`);
        return false;
      }
      throw error;
    }
  }
}
