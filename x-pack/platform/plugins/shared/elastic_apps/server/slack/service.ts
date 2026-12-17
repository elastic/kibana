/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  KibanaRequest,
  Logger,
  SavedObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  RelayRequestError,
  type InMemoryConnector,
  type RelayClientContract,
} from '@kbn/actions-plugin/server';
import { RELAY_AUTH_ID } from '@kbn/connector-specs';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import {
  ELASTIC_APPS_SLACK_CONNECTOR_ID,
  RELAY_APP_CONNECTION_SO_TYPE,
  RELAY_APP_CONNECTION_STATUS,
  type SlackAppAvailableChannelsResponse,
  type SlackAppBindingsResponse,
  type SlackAppCancelReconnectResponse,
  type SlackAppConfirmResponse,
  type SlackAppConnectResponse,
  type SlackAppDisconnectResponse,
  type SlackAppStatusResponse,
  type SlackAppWorkspace,
} from '@kbn/elastic-apps-common';
import type { ElasticAppsProvider, ElasticAppsServer } from '../types';
import { RELAY_APP_CONNECTION_SO_ID, type RelayAppConnectionAttributes } from './saved_object';
import { StatusError } from '../lib/status_error';
import { AppUnavailableError, toErrorMessage } from '../lib/errors';
import { RelayCredentials } from '../lib/credentials';
import { getKibanaUrl } from './get_kibana_url';

/** The Elastic Slack app is not its own connector type — it is the `relay` auth method on this one. */
const ELASTIC_APPS_SLACK_CONNECTOR_TYPE_ID = '.slack2';

const ELASTIC_APPS_SLACK_CONNECTOR_NAME = 'Slack (Elastic app)';

const buildConnector = (tenantKey: string): InMemoryConnector => ({
  id: ELASTIC_APPS_SLACK_CONNECTOR_ID,
  actionTypeId: ELASTIC_APPS_SLACK_CONNECTOR_TYPE_ID,
  name: ELASTIC_APPS_SLACK_CONNECTOR_NAME,
  // The Relay holds the Slack credentials, so naming the workspace is all this needs. `config`
  // mirrors the auth type in plaintext, as `ensureConfigAuthType` does for saved connectors.
  config: { authType: RELAY_AUTH_ID },
  secrets: { authType: RELAY_AUTH_ID, tenantKey },
  isMissingSecrets: false,
  isPreconfigured: true,
  isDeprecated: false,
  isSystemAction: false,
  isConnectorTypeDeprecated: false,
  // Events are on for this connector.
  isInboundEventsEnabled: true,
});

/**
 * Stored as `oauth_in_progress` with a tenant key rather than a status of its own, so older Kibana
 * versions can still read the document during a rolling upgrade or rollback.
 */
const isAwaitingConfirmation = ({ status, tenantKey }: RelayAppConnectionAttributes): boolean =>
  status === RELAY_APP_CONNECTION_STATUS.oauthInProgress && Boolean(tenantKey);

const toWorkspace = (connection: RelayAppConnectionAttributes): SlackAppWorkspace | undefined => {
  const { status, tenantKey, tenantName, tenantUrl } = connection;
  const hasWorkspace =
    isAwaitingConfirmation(connection) || status === RELAY_APP_CONNECTION_STATUS.connected;
  if (!hasWorkspace || !tenantKey) {
    return undefined;
  }
  return {
    tenantKey,
    ...(tenantName ? { name: tenantName } : {}),
    ...(tenantUrl ? { url: tenantUrl } : {}),
  };
};

const INSTALL_LINK_EXPIRED_MESSAGE = 'The Slack install link expired. Connect Slack to try again.';

const toWorkspaceDetails = (
  connection: RelayAppConnectionAttributes
): Pick<SlackAppStatusResponse, 'workspace' | 'createdBy' | 'createdAt'> => {
  const workspace = toWorkspace(connection);
  if (!workspace) {
    return {};
  }
  const { createdBy, createdAt } = connection;
  return {
    workspace,
    ...(createdBy ? { createdBy } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
};

const toReconnect = ({
  pendingInstall,
}: RelayAppConnectionAttributes): SlackAppStatusResponse['reconnect'] => {
  if (!pendingInstall) {
    return undefined;
  }
  const { tenantKey, tenantName, tenantUrl } = pendingInstall;
  if (!tenantKey) {
    return { status: RELAY_APP_CONNECTION_STATUS.oauthInProgress };
  }
  return {
    status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
    workspace: {
      tenantKey,
      ...(tenantName ? { name: tenantName } : {}),
      ...(tenantUrl ? { url: tenantUrl } : {}),
    },
  };
};

/** Pagination options for a single page of connected channels. */
export interface ListBindingsOptions {
  /** Opaque cursor from a previous page's `nextCursor`; omit for the first page. */
  cursor?: string;
  /** Max entries to return in this page. */
  perPage?: number;
}

export class SlackAppService {
  private readonly logger: Logger;

  /**
   * An id collision clears only by editing `kibana.yml` and restarting, so the reconcile loop would
   * otherwise repeat the warning every interval for the life of the process.
   */
  private idTakenWarned = false;

  private readonly credentials: RelayCredentials;

  constructor(private readonly server: ElasticAppsServer) {
    this.logger = server.logger.get('slack-app');
    this.credentials = new RelayCredentials(server, this.logger);
  }

  private async getRelayClient(): Promise<RelayClientContract | undefined> {
    return (await this.getAvailable())?.relayClient;
  }

  private async getAvailable(): Promise<
    { relayClient: RelayClientContract; provider: ElasticAppsProvider } | undefined
  > {
    const { relayClient, agentBuilder, provider } = this.server;
    if (!relayClient || !agentBuilder || !provider) {
      return undefined;
    }
    return (await provider.isEnabled()) ? { relayClient, provider } : undefined;
  }

  private getSoClient(request: KibanaRequest): SavedObjectsClientContract {
    return this.server.core.savedObjects.getScopedClient(request, {
      includedHiddenTypes: [RELAY_APP_CONNECTION_SO_TYPE],
    });
  }

  /**
   * Unregisters first because `registerDynamicConnector` is a no-op when the id is taken, so a
   * reconnect to a different workspace would otherwise keep serving the previous tenant key.
   *
   * When the id is held by a connector this app does not own (a preconfigured `elastic-apps-slack`
   * in `kibana.yml`) the unregister leaves it in place and the register is refused, so the call must
   * not be treated as having taken effect.
   */
  private publishConnector(tenantKey: string): void {
    this.server.actions.unregisterDynamicConnector(ELASTIC_APPS_SLACK_CONNECTOR_ID);

    if (this.server.actions.registerDynamicConnector(buildConnector(tenantKey))) {
      this.logger.debug(`Registered the ${ELASTIC_APPS_SLACK_CONNECTOR_ID} connector`);
      this.idTakenWarned = false;
      return;
    }

    if (!this.idTakenWarned) {
      this.idTakenWarned = true;
      this.logger.warn(
        `Could not register the "${ELASTIC_APPS_SLACK_CONNECTOR_ID}" connector: a connector with that id already exists and is not managed by the Elastic Slack app. Remove it from your Kibana configuration so the Elastic Slack app can own the id.`
      );
    }
  }

  private withdrawConnector(): void {
    if (this.server.actions.unregisterDynamicConnector(ELASTIC_APPS_SLACK_CONNECTOR_ID)) {
      this.logger.debug(`Unregistered the ${ELASTIC_APPS_SLACK_CONNECTOR_ID} connector`);
    }
  }

  /**
   * Lets a reconcile tell "already correct" from "registered for the wrong workspace". Matches on
   * `isDynamic` as well as the id, because only dynamic connectors are ones this app registered and
   * can unregister: a foreign connector squatting the id must never read as already correct.
   */
  private getRegisteredTenantKey(): string | undefined {
    const connector = this.server.actions.inMemoryConnectors.find(
      ({ id, isDynamic }) => id === ELASTIC_APPS_SLACK_CONNECTOR_ID && isDynamic === true
    );
    const tenantKey = (connector?.secrets as { tenantKey?: unknown } | undefined)?.tenantKey;
    return typeof tenantKey === 'string' ? tenantKey : undefined;
  }

  /**
   * Brings this process's connector in line with the stored connection. In-memory connectors are
   * per-process, so a connect handled by another node only reaches here. Safe to call repeatedly.
   */
  async reconcileConnector(soClient: SavedObjectsClientContract): Promise<void> {
    // Gated like every request, so disabling the app also withdraws the connector rather than
    // leaving one that can only fail.
    const available = await this.getRelayClient();
    const connection = available ? await this.readConnection(soClient) : undefined;
    const desiredTenantKey =
      connection?.status === RELAY_APP_CONNECTION_STATUS.connected
        ? (connection.tenantKey ?? undefined)
        : undefined;

    if (desiredTenantKey === this.getRegisteredTenantKey()) {
      return;
    }
    if (!desiredTenantKey) {
      this.withdrawConnector();
      return;
    }
    this.publishConnector(desiredTenantKey);
  }

  private async readConnectionObject(
    soClient: SavedObjectsClientContract
  ): Promise<SavedObject<RelayAppConnectionAttributes> | undefined> {
    try {
      return await soClient.get<RelayAppConnectionAttributes>(
        RELAY_APP_CONNECTION_SO_TYPE,
        RELAY_APP_CONNECTION_SO_ID
      );
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error as Error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async readConnection(
    soClient: SavedObjectsClientContract
  ): Promise<RelayAppConnectionAttributes | undefined> {
    return (await this.readConnectionObject(soClient))?.attributes;
  }

  /** Pass the `version` that was read to fail with a conflict if another request wrote in between. */
  private async writeConnection(
    soClient: SavedObjectsClientContract,
    attributes: Omit<RelayAppConnectionAttributes, 'updatedAt'>,
    version?: string
  ): Promise<void> {
    await soClient.create<RelayAppConnectionAttributes>(
      RELAY_APP_CONNECTION_SO_TYPE,
      { ...attributes, updatedAt: new Date().toISOString() },
      { id: RELAY_APP_CONNECTION_SO_ID, overwrite: true, ...(version ? { version } : {}) }
    );
  }

  private async revokeStoredCredentials(
    request: KibanaRequest,
    connection: Pick<RelayAppConnectionAttributes, 'apiKeyId' | 'serviceAccountId'> | undefined,
    context: string
  ): Promise<void> {
    if (connection?.apiKeyId) {
      await this.credentials.invalidateApiKey(connection.apiKeyId, context);
    }
    if (connection?.serviceAccountId) {
      await this.credentials.revokeServiceAccount(request, connection.serviceAccountId, context);
    }
  }

  private async unbindBestEffort(
    relayClient: RelayClientContract,
    tenantKey: string,
    context: string
  ): Promise<void> {
    await relayClient.unbind(tenantKey).catch((error) => {
      this.logger.warn(`Failed to unbind from Relay ${context}: ${toErrorMessage(error)}`);
    });
  }

  private async discardPendingInstall(
    request: KibanaRequest,
    relayClient: RelayClientContract | undefined,
    connection: RelayAppConnectionAttributes,
    context: string
  ): Promise<void> {
    const { pendingInstall } = connection;
    if (!pendingInstall) {
      return;
    }
    if (relayClient && pendingInstall.claimId && !pendingInstall.tenantKey) {
      await relayClient.cancelInstall(pendingInstall.claimId).catch((error) => {
        this.logger.debug(
          `Could not cancel the Relay install claim ${context}: ${toErrorMessage(error)}`
        );
      });
    }
    if (relayClient && pendingInstall.tenantKey) {
      await this.unbindBestEffort(relayClient, pendingInstall.tenantKey, context);
    }
    await this.revokeStoredCredentials(request, pendingInstall, context);
  }

  private async dropPendingInstall(
    request: KibanaRequest,
    soClient: SavedObjectsClientContract,
    relayClient: RelayClientContract | undefined,
    connection: RelayAppConnectionAttributes,
    context: string
  ): Promise<RelayAppConnectionAttributes> {
    await this.discardPendingInstall(request, relayClient, connection, context);
    const { pendingInstall: _pendingInstall, ...liveConnection } = connection;
    await this.writeConnection(soClient, liveConnection);
    return liveConnection;
  }

  async connect(request: KibanaRequest): Promise<SlackAppConnectResponse> {
    const available = await this.getAvailable();
    if (!available) {
      throw new AppUnavailableError('The Elastic Slack App is not available on this deployment');
    }

    const soClient = this.getSoClient(request);
    const now = new Date().toISOString();
    const existingConnection = await this.readConnection(soClient);
    const credential = await this.credentials.mint(request, available);
    const { relayClient } = available;

    const user = this.server.security.authc.getCurrentUser(request);
    const username = user?.username;
    const createdBy = user ? getUserDisplayName(user) : undefined;

    let installResponse;
    try {
      // Falls back to 'basic' in the (practically unreachable) case where no
      // license doc exists on the cluster at all, so the required field always
      // has a valid LicenseType value.
      const license = await this.server.licensing.getLicense();
      const agentId = await credential.resolveAgentId();

      installResponse = await relayClient.startInstall({
        ...credential.installAuth,
        kibana_url: getKibanaUrl(this.server.core, this.server.cloud),
        kibana_version: this.server.kibanaVersion,
        license_info: license.type ?? 'basic',
        // Do not send display name, only the username for security reasons, as it could be an email or other sensitive information.
        ...(username ? { created_by_user_key: username } : {}),
        ...(agentId ? { agent_id: agentId } : {}),
      });
    } catch (error) {
      this.logger.error(`Slack app install failed: ${toErrorMessage(error)}`);
      await credential.revoke('after Relay install error');
      throw error;
    }

    if (existingConnection?.status === RELAY_APP_CONNECTION_STATUS.connected) {
      await this.discardPendingInstall(
        request,
        relayClient,
        existingConnection,
        'before a new reconnect'
      );
      await this.writeConnection(soClient, {
        ...existingConnection,
        pendingInstall: { claimId: installResponse.claim_id, ...credential.stored },
      });
      return { authorizeUrl: installResponse.authorize_url };
    }

    // A prior connection may already hold a live credential. Revoke it only after
    // startInstall succeeds — revoking up front would brick a working connection
    // if startInstall then failed, since the SO write also only happens on success.
    await this.revokeStoredCredentials(request, existingConnection, 'after successful reconnect');

    await this.writeConnection(soClient, {
      status: RELAY_APP_CONNECTION_STATUS.oauthInProgress,
      ...credential.stored,
      claimId: installResponse.claim_id,
      tenantKey: null,
      surface: 'slack',
      createdBy,
      createdAt: now,
    });

    // The install may land on a different workspace, so any leftover connector now carries a stale
    // tenant key. Republished once the claim completes.
    this.withdrawConnector();

    return { authorizeUrl: installResponse.authorize_url };
  }

  private async failInProgressInstall(
    request: KibanaRequest,
    soClient: SavedObjectsClientContract,
    connection: RelayAppConnectionAttributes,
    error: RelayRequestError,
    messageOverride?: string
  ): Promise<SlackAppStatusResponse> {
    await this.revokeStoredCredentials(request, connection, 'after install failure');

    const message = messageOverride ?? toErrorMessage(error);
    this.logger.warn(`Slack app install failed terminally: ${message}`);
    await this.writeConnection(soClient, {
      ...connection,
      status: RELAY_APP_CONNECTION_STATUS.error,
      apiKeyId: null,
      serviceAccountId: null,
      error: message,
    });
    this.withdrawConnector();

    return { available: true, status: RELAY_APP_CONNECTION_STATUS.error, error: message };
  }

  async getStatus(
    request: KibanaRequest,
    { canAdvanceInstall }: { canAdvanceInstall: boolean }
  ): Promise<SlackAppStatusResponse> {
    const soClient = this.getSoClient(request);
    const [relayClient, connection] = await Promise.all([
      this.getRelayClient(),
      this.readConnection(soClient),
    ]);

    if (!relayClient) {
      return { available: false, status: RELAY_APP_CONNECTION_STATUS.notConnected };
    }

    if (!connection) {
      return { available: true, status: RELAY_APP_CONNECTION_STATUS.notConnected };
    }

    // While an install is in progress, poll the Relay for claim fulfillment (the Slack
    // OAuth callback lands on the Relay, not Kibana). The Relay resolves the pending
    // claim from the transport-level deployment identity.
    if (
      canAdvanceInstall &&
      connection.status === RELAY_APP_CONNECTION_STATUS.oauthInProgress &&
      !connection.tenantKey
    ) {
      // An in-progress install without a claim id cannot be polled: fail it terminally.
      if (!connection.claimId) {
        return this.failInProgressInstall(
          request,
          soClient,
          connection,
          new RelayRequestError('/v1/slack/install/claim', 400, 'missing claim id')
        );
      }
      try {
        const claim = await relayClient.fetchClaim(connection.claimId);
        if (claim.status === 'complete') {
          if (!claim.tenant_key) {
            return this.failInProgressInstall(
              request,
              soClient,
              connection,
              new RelayRequestError(
                '/v1/slack/install/claim',
                502,
                'completed claim has no tenant key'
              )
            );
          }
          // A forwarded install link can register someone else's workspace, so it stays unusable until
          // the admin confirms. No claim id makes an older Kibana fail the install, not connect it.
          const pending: RelayAppConnectionAttributes = {
            ...connection,
            claimId: undefined,
            tenantKey: claim.tenant_key,
            tenantName: claim.tenant_name,
            tenantUrl: claim.tenant_url,
          };
          await this.writeConnection(soClient, pending);
          return {
            available: true,
            status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation,
            ...toWorkspaceDetails(pending),
          };
        }
      } catch (error) {
        if (error instanceof RelayRequestError && error.isTerminal) {
          return this.failInProgressInstall(
            request,
            soClient,
            connection,
            error,
            error.statusCode === 404 ? INSTALL_LINK_EXPIRED_MESSAGE : undefined
          );
        }
        this.logger.warn(`Failed to poll Relay install claim: ${toErrorMessage(error)}`);
      }
    }

    const current =
      canAdvanceInstall &&
      connection.status === RELAY_APP_CONNECTION_STATUS.connected &&
      connection.pendingInstall?.claimId &&
      !connection.pendingInstall.tenantKey
        ? await this.advanceReconnect(
            request,
            soClient,
            relayClient,
            connection,
            connection.pendingInstall.claimId
          )
        : connection;

    const reconnect = toReconnect(current);
    return {
      available: true,
      status: isAwaitingConfirmation(current)
        ? RELAY_APP_CONNECTION_STATUS.pendingConfirmation
        : current.status,
      ...(current.error ? { error: current.error } : {}),
      ...toWorkspaceDetails(current),
      ...(reconnect ? { reconnect } : {}),
    };
  }

  private async advanceReconnect(
    request: KibanaRequest,
    soClient: SavedObjectsClientContract,
    relayClient: RelayClientContract,
    connection: RelayAppConnectionAttributes,
    claimId: string
  ): Promise<RelayAppConnectionAttributes> {
    const { pendingInstall } = connection;
    if (!pendingInstall) {
      return connection;
    }
    try {
      const claim = await relayClient.fetchClaim(claimId);
      if (claim.status !== 'complete') {
        return connection;
      }
      if (!claim.tenant_key) {
        this.logger.warn('Slack app reconnect failed: completed claim has no tenant key');
        return await this.dropPendingInstall(
          request,
          soClient,
          relayClient,
          connection,
          'after reconnect failure'
        );
      }
      if (claim.tenant_key === connection.tenantKey) {
        const { pendingInstall: _pendingInstall, ...liveConnection } = connection;
        const promoted = {
          ...liveConnection,
          apiKeyId: pendingInstall.apiKeyId,
          serviceAccountId: pendingInstall.serviceAccountId,
          tenantName: claim.tenant_name,
          tenantUrl: claim.tenant_url,
        };
        await this.writeConnection(soClient, promoted);
        await this.revokeStoredCredentials(request, connection, 'after reconnecting the workspace');
        return promoted;
      }
      const awaitingConfirmation = {
        ...connection,
        pendingInstall: {
          ...pendingInstall,
          claimId: undefined,
          tenantKey: claim.tenant_key,
          tenantName: claim.tenant_name,
          tenantUrl: claim.tenant_url,
        },
      };
      await this.writeConnection(soClient, awaitingConfirmation);
      return awaitingConfirmation;
    } catch (error) {
      if (error instanceof RelayRequestError && error.isTerminal) {
        this.logger.warn(`Slack app reconnect failed: ${toErrorMessage(error)}`);
        return this.dropPendingInstall(
          request,
          soClient,
          relayClient,
          connection,
          'after reconnect failure'
        );
      }
      this.logger.warn(`Failed to poll Relay reconnect claim: ${toErrorMessage(error)}`);
      return connection;
    }
  }

  /**
   * Accepts the workspace the install registered. `tenantKey` is the one the admin was shown, so a
   * reconnect that landed in between cannot be confirmed by a stale dialog.
   */
  async confirm(request: KibanaRequest, tenantKey: string): Promise<SlackAppConfirmResponse> {
    const relayClient = await this.getRelayClient();
    if (!relayClient) {
      throw new AppUnavailableError('The Elastic Slack App is not available on this deployment');
    }

    const soClient = this.getSoClient(request);
    const saved = await this.readConnectionObject(soClient);
    const connection = saved?.attributes;
    const workspaceChanged = new StatusError(
      'The Slack workspace awaiting confirmation has changed. Review it and confirm again.',
      409
    );
    if (saved && connection?.pendingInstall?.tenantKey) {
      return this.confirmReconnect(
        request,
        soClient,
        relayClient,
        saved,
        tenantKey,
        workspaceChanged
      );
    }
    if (!saved || !connection?.tenantKey || !isAwaitingConfirmation(connection)) {
      throw new AppUnavailableError('No Slack workspace is awaiting confirmation');
    }
    if (connection.tenantKey !== tenantKey) {
      throw workspaceChanged;
    }

    try {
      await this.writeConnection(
        soClient,
        { ...connection, status: RELAY_APP_CONNECTION_STATUS.connected },
        saved.version
      );
    } catch (error) {
      if (SavedObjectsErrorHelpers.isConflictError(error as Error)) {
        throw workspaceChanged;
      }
      throw error;
    }
    this.publishConnector(connection.tenantKey);
    return { status: RELAY_APP_CONNECTION_STATUS.connected };
  }

  private async confirmReconnect(
    request: KibanaRequest,
    soClient: SavedObjectsClientContract,
    relayClient: RelayClientContract,
    saved: SavedObject<RelayAppConnectionAttributes>,
    tenantKey: string,
    workspaceChanged: StatusError
  ): Promise<SlackAppConfirmResponse> {
    const { attributes: connection, version } = saved;
    const { pendingInstall, ...liveConnection } = connection;
    if (!pendingInstall?.tenantKey || pendingInstall.tenantKey !== tenantKey) {
      throw workspaceChanged;
    }

    try {
      await this.writeConnection(
        soClient,
        {
          ...liveConnection,
          tenantKey: pendingInstall.tenantKey,
          tenantName: pendingInstall.tenantName,
          tenantUrl: pendingInstall.tenantUrl,
          apiKeyId: pendingInstall.apiKeyId,
          serviceAccountId: pendingInstall.serviceAccountId,
          createdBy: this.server.security.authc.getCurrentUser(request)?.username,
          createdAt: new Date().toISOString(),
        },
        version
      );
    } catch (error) {
      if (SavedObjectsErrorHelpers.isConflictError(error as Error)) {
        throw workspaceChanged;
      }
      throw error;
    }

    if (connection.tenantKey) {
      await this.unbindBestEffort(relayClient, connection.tenantKey, 'after switching workspace');
    }
    await this.revokeStoredCredentials(request, connection, 'after switching workspace');
    this.publishConnector(pendingInstall.tenantKey);
    return { status: RELAY_APP_CONNECTION_STATUS.connected };
  }

  /** With `tenantKey`, refuses to cancel if a different workspace is awaiting confirmation. */
  async cancelReconnect(
    request: KibanaRequest,
    tenantKey?: string
  ): Promise<SlackAppCancelReconnectResponse> {
    const soClient = this.getSoClient(request);
    const [relayClient, connection] = await Promise.all([
      this.getRelayClient(),
      this.readConnection(soClient),
    ]);

    if (!connection?.pendingInstall) {
      return { status: 'cancelled' };
    }
    if (tenantKey && connection.pendingInstall.tenantKey !== tenantKey) {
      throw new StatusError(
        'The Slack workspace awaiting confirmation has changed. Review it and try again.',
        409
      );
    }

    const { pendingInstall } = connection;
    let current = connection;
    if (relayClient && pendingInstall.claimId && !pendingInstall.tenantKey) {
      try {
        await relayClient.cancelInstall(pendingInstall.claimId);
        current = { ...connection, pendingInstall: { ...pendingInstall, claimId: undefined } };
      } catch (error) {
        if (!(error instanceof RelayRequestError && error.statusCode === 409)) {
          throw error;
        }
        current = await this.advanceReconnect(
          request,
          soClient,
          relayClient,
          connection,
          pendingInstall.claimId
        );
        if (!current.pendingInstall?.tenantKey) {
          return { status: 'cancelled' };
        }
      }
    }

    await this.dropPendingInstall(request, soClient, relayClient, current, 'on reconnect cancel');
    return { status: 'cancelled' };
  }

  async listBindings(
    request: KibanaRequest,
    options: ListBindingsOptions = {}
  ): Promise<SlackAppBindingsResponse> {
    const soClient = this.getSoClient(request);
    const [relayClient, connection] = await Promise.all([
      this.getRelayClient(),
      this.readConnection(soClient),
    ]);

    if (!relayClient) {
      return { bindings: [] };
    }

    if (connection?.status !== RELAY_APP_CONNECTION_STATUS.connected || !connection.tenantKey) {
      return { bindings: [] };
    }

    let page;
    try {
      page = await relayClient.listBindings(connection.tenantKey, {
        cursor: options.cursor,
        limit: options.perPage,
      });
    } catch (error) {
      this.logger.warn(`Failed to list bindings from Relay: ${toErrorMessage(error)}`);
      throw error;
    }

    // The Relay returns only this deployment's own SUB bindings (the connected channels),
    // each carrying its persisted display snapshot, so no additional Slack call is needed.
    const bindings: SlackAppBindingsResponse['bindings'] = [];
    for (const entry of page.bindings) {
      if (entry.scope_id == null) {
        continue;
      }
      const binding: SlackAppBindingsResponse['bindings'][number] = {
        channel: entry.scope_id,
        status: 'bound_to_self',
      };
      if (entry.display_name != null) {
        binding.displayName = entry.display_name;
      }
      if (entry.visibility != null) {
        binding.visibility = entry.visibility;
      }
      bindings.push(binding);
    }

    return { bindings, nextCursor: page.nextCursor };
  }

  async listAvailableChannels(request: KibanaRequest): Promise<SlackAppAvailableChannelsResponse> {
    const { relayClient, tenantKey } = await this.requireConnectedTenant(request);
    let page;
    try {
      page = await relayClient.listAvailableChannels(tenantKey);
    } catch (error) {
      this.logger.warn(`Failed to list available channels from Relay: ${toErrorMessage(error)}`);
      throw error;
    }
    return {
      channels: page.channels.map(({ scope_id, display_name }) => ({
        channel: scope_id,
        displayName: display_name,
      })),
      truncated: page.truncated,
    };
  }

  private async requireConnectedTenant(
    request: KibanaRequest
  ): Promise<{ relayClient: RelayClientContract; tenantKey: string }> {
    const soClient = this.getSoClient(request);
    const [relayClient, connection] = await Promise.all([
      this.getRelayClient(),
      this.readConnection(soClient),
    ]);
    if (!relayClient) {
      throw new AppUnavailableError('The Elastic Slack App is not available on this deployment');
    }
    if (connection?.status !== RELAY_APP_CONNECTION_STATUS.connected || !connection.tenantKey) {
      throw new AppUnavailableError('Connection is not in a connected state');
    }
    return { relayClient, tenantKey: connection.tenantKey };
  }

  async isChannelBound(request: KibanaRequest, channelId: string): Promise<boolean> {
    try {
      const { relayClient, tenantKey } = await this.requireConnectedTenant(request);
      return await relayClient.isChannelBound(tenantKey, channelId);
    } catch (error) {
      if (error instanceof AppUnavailableError) return false;
      const details =
        error instanceof RelayRequestError
          ? [`status ${error.statusCode}`, ...(error.reason ? [`reason ${error.reason}`] : [])]
          : [];
      this.logger.warn(
        `Could not check the binding of Slack channel ${channelId}: ${[
          ...details,
          toErrorMessage(error),
        ].join(', ')}`
      );
      throw error;
    }
  }

  async bindChannel(request: KibanaRequest, channelId: string): Promise<void> {
    const { relayClient, tenantKey } = await this.requireConnectedTenant(request);
    await relayClient.bind(tenantKey, channelId);
  }

  async unbindChannel(request: KibanaRequest, channelId: string): Promise<void> {
    const { relayClient, tenantKey } = await this.requireConnectedTenant(request);
    await relayClient.unbindChannel(tenantKey, channelId);
  }

  /** With `tenantKey`, refuses to tear down any workspace other than the one the caller was shown. */
  async disconnect(
    request: KibanaRequest,
    tenantKey?: string
  ): Promise<SlackAppDisconnectResponse> {
    const soClient = this.getSoClient(request);
    const [relayClient, connection] = await Promise.all([
      this.getRelayClient(),
      this.readConnection(soClient),
    ]);

    if (!connection) {
      return { status: 'disconnected' };
    }
    if (tenantKey && connection.tenantKey !== tenantKey) {
      throw new StatusError('The Slack workspace has changed. Review it and try again.', 409);
    }

    // Up front, not on the success path: a failed unbind below leaves the connection in `error` for
    // the user to retry, and rules must not keep posting through a connection being torn down.
    this.withdrawConnector();

    await this.revokeStoredCredentials(request, connection, 'on disconnect');
    await this.discardPendingInstall(request, relayClient, connection, 'on disconnect');

    if (relayClient && connection.tenantKey) {
      try {
        await relayClient.unbind(connection.tenantKey);
      } catch (error) {
        const message = toErrorMessage(error);
        this.logger.warn(`Failed to unbind from Relay on disconnect: ${message}`);
        await this.writeConnection(soClient, {
          ...connection,
          pendingInstall: undefined,
          status: RELAY_APP_CONNECTION_STATUS.error,
          apiKeyId: null,
          serviceAccountId: null,
          error: message,
        });
        throw error;
      }
    }

    const {
      error: _staleError,
      pendingInstall: _pendingInstall,
      ...retainedConnection
    } = connection;
    await this.writeConnection(soClient, {
      ...retainedConnection,
      status: RELAY_APP_CONNECTION_STATUS.notConnected,
      apiKeyId: null,
      serviceAccountId: null,
      tenantKey: null,
    });

    return { status: 'disconnected' };
  }
}
