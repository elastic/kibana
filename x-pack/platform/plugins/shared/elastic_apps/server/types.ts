/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type {
  PluginStartContract as ActionsPluginStart,
  RelayClientContract,
} from '@kbn/actions-plugin/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type {
  CreateRestAPIKeyWithKibanaPrivilegesParams,
  SecurityPluginStart,
} from '@kbn/security-plugin/server';
import type { KibanaSolution } from '@kbn/projects-solutions-groups';
import type { SlackAppStatusResponse, SlackAppBindingsResponse } from '@kbn/elastic-apps-common';
import type { ListBindingsOptions } from './slack/service';

/**
 * What a solution supplies to turn the Elastic apps on. Until the active solution's provider
 * registers, no app routes exist.
 */
export interface ElasticAppsProvider {
  /** Only the provider for the running solution is used: the serverless project type, else Observability. */
  solution: KibanaSolution;
  /**
   * The solution's own API privileges the app routes require: `read` to view a connection, and
   * both `manage` and `configure` to change it.
   */
  privileges: { read: string; manage: string; configure: string };
  /**
   * An extra gate on top of Agent Builder and the Relay client. Checked on every request and
   * reconcile, so turning it off withdraws the connector.
   */
  isEnabled?(): Promise<boolean>;
  /** Agents that answer turns, in order of preference. The first available one is declared. */
  getAgentIds(): string[];
  /** The UIAM service account Relay presents. Every role must exist, or connect is refused. */
  serviceAccount: { namePrefix: string; roles: string[] };
  /** The managed API key Relay presents where UIAM is off. */
  apiKey: Pick<
    CreateRestAPIKeyWithKibanaPrivilegesParams,
    'name' | 'metadata' | 'kibana_role_descriptors'
  >;
}

export interface ElasticAppsServer {
  core: CoreStart;
  logger: Logger;
  security: SecurityPluginStart;
  actions: ActionsPluginStart;
  licensing: LicensingPluginStart;
  isServerless: boolean;
  agentBuilder?: AgentBuilderPluginStart;
  cloud?: CloudSetup;
  /** The running Kibana's version, e.g. `9.2.0`. Used to identify the deployment to the Relay service. */
  kibanaVersion: string;
  /** Singleton client for the Relay service, owned by the Actions plugin. */
  relayClient?: RelayClientContract;
  provider?: ElasticAppsProvider;
}

export interface ElasticAppsPluginSetupDependencies {
  cloud?: CloudSetup;
}

export interface ElasticAppsPluginStartDependencies {
  actions: ActionsPluginStart;
  security: SecurityPluginStart;
  licensing: LicensingPluginStart;
  agentBuilder?: AgentBuilderPluginStart;
}

export interface ElasticAppsPluginSetup {
  registerProvider(provider: ElasticAppsProvider): void;
}

export interface ElasticAppsPluginStart {
  slack: {
    getStatus(
      request: KibanaRequest,
      options: { canAdvanceInstall: boolean }
    ): Promise<SlackAppStatusResponse>;
    listBindings(
      request: KibanaRequest,
      options?: ListBindingsOptions
    ): Promise<SlackAppBindingsResponse>;
    isChannelBound(request: KibanaRequest, channelId: string): Promise<boolean>;
  };
}
