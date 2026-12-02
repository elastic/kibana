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
import type { SlackAppStatusResponse, SlackAppBindingsResponse } from '@kbn/slack-app-common';
import type { ListBindingsOptions } from './lib/service';

/**
 * What the solution that owns the Slack app supplies. Until one registers, the app is unavailable.
 */
export interface SlackAppProvider {
  /** Checked on every request and reconcile, so turning it off withdraws the connector. */
  isEnabled(): Promise<boolean>;
  /** Agents that answer Slack turns, in order of preference. The first available one is declared. */
  getAgentIds(): string[];
  /** The UIAM service account Relay presents. Every role must exist, or connect is refused. */
  serviceAccount: { namePrefix: string; roles: string[] };
  /** The managed API key Relay presents where UIAM is off. */
  apiKey: Pick<
    CreateRestAPIKeyWithKibanaPrivilegesParams,
    'name' | 'metadata' | 'kibana_role_descriptors'
  >;
}

export interface SlackAppServer {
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
  provider?: SlackAppProvider;
}

export interface SlackAppPluginSetupDependencies {
  cloud?: CloudSetup;
}

export interface SlackAppPluginStartDependencies {
  actions: ActionsPluginStart;
  security: SecurityPluginStart;
  licensing: LicensingPluginStart;
  agentBuilder?: AgentBuilderPluginStart;
}

export interface SlackAppPluginSetup {
  /** Only one provider can register. */
  registerProvider(provider: SlackAppProvider): void;
}

export interface SlackAppPluginStart {
  getStatus(
    request: KibanaRequest,
    options: { canAdvanceInstall: boolean }
  ): Promise<SlackAppStatusResponse>;
  listBindings(
    request: KibanaRequest,
    options?: ListBindingsOptions
  ): Promise<SlackAppBindingsResponse>;
  isChannelBound(request: KibanaRequest, channelId: string): Promise<boolean>;
}
