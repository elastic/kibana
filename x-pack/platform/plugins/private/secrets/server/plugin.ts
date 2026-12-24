/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { createAuditedSecretProvidersClient } from './audit/audited_secret_providers_client';
import { createAuditedSecretsClient } from './audit/audited_secrets_client';
import { createAuditedSecretsResolver } from './audit/audited_secrets_resolver';
import type { SecretAuditWorkload } from './audit/secret_audit_log';
import { createSecretsClient } from './client/secrets_client';
import type { SecretsClient } from './client/types';
import { createUnavailableSecretsClient } from './client/unavailable_secrets_client';
import type { SecretsConfig } from './config';
import { createSecretProvidersClient } from './providers/client';
import type { SecretProvidersClient } from './providers/client_types';
import { createSecretProviderHttpClient } from './providers/http_client';
import { DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS } from './providers/network_settings';
import type { GetSecretProviderNetworkSettings } from './providers/network_settings';
import { createUnavailableSecretProvidersClient } from './providers/unavailable_client';
import { createSecretsResolver } from './resolver/secrets_resolver';
import type { SecretsResolver } from './resolver/types';
import { createUnavailableSecretsResolver } from './resolver/unavailable_secrets_resolver';
import { registerSecretProviderType } from './saved_objects/secret_provider_saved_object';
import { registerSecretType } from './saved_objects/secret_saved_object';
import { createSecretProvidersStorageFactory } from './storage/saved_objects_secret_providers_storage';
import { createSecretsStorageFactory } from './storage/saved_objects_secrets_storage';
import type {
  SecretsPluginSetup,
  SecretsPluginSetupDependencies,
  SecretsPluginStart,
  SecretsPluginStartDependencies,
} from './types';

const NO_ENCRYPTION_KEY_REASON =
  'Secrets are unavailable: set xpack.encryptedSavedObjects.encryptionKey in kibana.yml to store them encrypted.';

export class SecretsPlugin implements Plugin<
  SecretsPluginSetup,
  SecretsPluginStart,
  SecretsPluginSetupDependencies,
  SecretsPluginStartDependencies
> {
  private readonly logger: Logger;
  private canEncrypt = false;
  private getProviderNetworkSettings?: GetSecretProviderNetworkSettings;

  constructor(initializerContext: PluginInitializerContext<SecretsConfig>) {
    this.logger = initializerContext.logger.get();
  }

  public setup(
    { savedObjects }: CoreSetup,
    { encryptedSavedObjects }: SecretsPluginSetupDependencies
  ): SecretsPluginSetup {
    this.canEncrypt = encryptedSavedObjects.canEncrypt;
    if (!this.canEncrypt) {
      this.logger.warn(NO_ENCRYPTION_KEY_REASON);
    }
    registerSecretType({ savedObjects, encryptedSavedObjects });
    registerSecretProviderType({ savedObjects, encryptedSavedObjects });
    return {
      setProviderNetworkSettings: (getNetworkSettings) => {
        if (this.getProviderNetworkSettings) {
          throw new Error('The network settings of secret providers are already set');
        }
        this.getProviderNetworkSettings = getNetworkSettings;
      },
    };
  }

  public start(
    { savedObjects, security }: CoreStart,
    { encryptedSavedObjects }: SecretsPluginStartDependencies
  ): SecretsPluginStart {
    const auditedClient = (request: KibanaRequest, client: SecretsClient): SecretsClient =>
      createAuditedSecretsClient({
        client,
        auditLogger: security.audit.asScoped(request),
        spaceId: request.spaceId,
      });

    const auditedProvidersClient = (
      request: KibanaRequest,
      client: SecretProvidersClient
    ): SecretProvidersClient =>
      createAuditedSecretProvidersClient({
        client,
        auditLogger: security.audit.asScoped(request),
        spaceId: request.spaceId,
      });

    const auditedResolver = ({
      request,
      workload,
      resolver,
    }: {
      request: KibanaRequest;
      workload: SecretAuditWorkload;
      resolver: SecretsResolver;
    }): SecretsResolver =>
      createAuditedSecretsResolver({
        resolver,
        auditLogger: security.audit.asScoped(request),
        spaceId: request.spaceId,
        workload,
      });

    if (!this.canEncrypt) {
      const unavailableClient = createUnavailableSecretsClient({
        reason: NO_ENCRYPTION_KEY_REASON,
      });
      const unavailableResolver = createUnavailableSecretsResolver({
        reason: NO_ENCRYPTION_KEY_REASON,
      });
      const unavailableProvidersClient = createUnavailableSecretProvidersClient({
        reason: NO_ENCRYPTION_KEY_REASON,
      });
      return {
        getClient: ({ request }) => auditedClient(request, unavailableClient),
        getProvidersClient: ({ request }) =>
          auditedProvidersClient(request, unavailableProvidersClient),
        getResolver: ({ request, workload }) =>
          auditedResolver({ request, workload, resolver: unavailableResolver }),
      };
    }

    const getStorage = createSecretsStorageFactory({ savedObjects, encryptedSavedObjects });

    const { logger } = this;
    const getProvidersStorage = createSecretProvidersStorageFactory({
      savedObjects,
      encryptedSavedObjects,
      logger,
    });
    const createHttpFor = (request: KibanaRequest) => () =>
      createSecretProviderHttpClient({
        networkSettings:
          this.getProviderNetworkSettings?.() ?? DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS,
        logger,
        kibanaRequest: request,
      });

    return {
      getClient: ({ request }) =>
        auditedClient(
          request,
          createSecretsClient({
            storage: getStorage({ spaceId: request.spaceId }),
            profileId: security.authc.getCurrentUser(request)?.profile_uid ?? null,
          })
        ),
      getProvidersClient: ({ request }) =>
        auditedProvidersClient(
          request,
          createSecretProvidersClient({
            storage: getProvidersStorage({ spaceId: request.spaceId }),
            createHttp: createHttpFor(request),
            logger,
            profileId: security.authc.getCurrentUser(request)?.profile_uid ?? null,
          })
        ),
      getResolver: ({ request, workload }) =>
        auditedResolver({
          request,
          workload,
          resolver: createSecretsResolver({ storage: getStorage({ spaceId: request.spaceId }) }),
        }),
    };
  }

  public stop(): void {}
}
