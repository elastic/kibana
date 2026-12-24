/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type {
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { SecretAuditWorkload } from './audit/secret_audit_log';
import type { SecretsClient } from './client/types';
import type { SecretProvidersClient } from './providers/client_types';
import type { GetSecretProviderNetworkSettings } from './providers/network_settings';
import type { SecretsResolver } from './resolver/types';

export interface GetSecretsClientParams {
  /** Gives the space of the secrets and the user recorded as their author. */
  readonly request: KibanaRequest;
}

export interface GetSecretProvidersClientParams {
  /** Gives the space of the secret providers and the user recorded as their author. */
  readonly request: KibanaRequest;
}

export interface GetSecretsResolverParams {
  /** Gives the space of the secrets and the user the reads are recorded for. */
  readonly request: KibanaRequest;
  /**
   * What the values are read for, such as the run of a workflow. Required, so that every read says
   * on whose behalf it happens. It is recorded in the audit event of each read.
   */
  readonly workload: SecretAuditWorkload;
}

/** Setup contract of the secrets plugin. Its presence says, at setup, that the plugin is enabled. */
export interface SecretsPluginSetup {
  /**
   * Makes the requests of secret providers follow the outbound network settings of the caller:
   * its allowed hosts, proxy, TLS verification, TLS settings of single hosts, response timeout and
   * response size limit. The plugin that owns
   * the outbound settings of Kibana calls it, so that an operator sets them in one place. Without
   * a call, the requests connect directly to any host. Throws when it is called a second time.
   */
  setProviderNetworkSettings(getNetworkSettings: GetSecretProviderNetworkSettings): void;
}

export interface SecretsPluginStart {
  /**
   * Returns the secrets client for the space of the request. It makes no permission check: the
   * consumer owns the permissions and checks them first. When Kibana has no encryption key, every
   * operation of the client throws `SecretsUnavailableError`.
   */
  getClient(params: GetSecretsClientParams): SecretsClient;
  /**
   * Returns the secret providers client for the space of the request. It makes no permission
   * check: the consumer owns the permissions and checks them first. When Kibana has no encryption
   * key, every operation of the client throws `SecretsUnavailableError`.
   */
  getProvidersClient(params: GetSecretProvidersClientParams): SecretProvidersClient;
  /**
   * Returns the resolver for the space of the request, which returns secret values. It is for
   * server-side code that uses a value, never for an HTTP route. It makes no permission check: the
   * caller owns the decision to read. `resolve` throws `SecretsUnavailableError` when Kibana has
   * no encryption key.
   */
  getResolver(params: GetSecretsResolverParams): SecretsResolver;
}

export interface SecretsPluginSetupDependencies {
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
}

export interface SecretsPluginStartDependencies {
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
}
