/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser, CoreSetup, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { AuditServiceSetup } from '@kbn/security-plugin-types-server';

import { getImportTransformsFactory } from './access_control_transforms';
import { SavedObjectsOlsExtension } from './saved_objects_ols_extension';
import { SavedObjectsSecurityExtension } from './saved_objects_security_extension';
import type { SecurityLicense } from '../../common';
import type { AuthorizationServiceSetupInternal } from '../authorization';
import type { OlsService } from '../authorization/ols/ols_service';

export { SecurityAction } from './types';

interface SetupSavedObjectsParams {
  audit: AuditServiceSetup;
  authz: Pick<
    AuthorizationServiceSetupInternal,
    'mode' | 'actions' | 'checkSavedObjectsPrivilegesWithRequest'
  >;
  savedObjects: CoreSetup['savedObjects'];
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  /** Whether object-level security (OLS) is enabled in configuration. */
  olsEnabled: boolean;
  /** The license, which tells whether Security can decide OLS for a request yet. */
  license: SecurityLicense;
  /** Returns the OLS service, which exists once the plugin has started. */
  getOlsService: () => OlsService;
  /** Logs operational errors of the Saved Objects extensions. */
  logger: Logger;
}

export function setupSavedObjects({
  audit,
  authz,
  savedObjects,
  getCurrentUser,
  olsEnabled,
  license,
  getOlsService,
  logger,
}: SetupSavedObjectsParams) {
  savedObjects.setClientFactoryProvider(
    // This is not used by Kibana itself, but it can be leveraged for Kibana to use a third-party authentication header if there is a custom
    // authentication layer sitting between Kibana and Elasticsearch, and if Elasticsearch security is disabled. It's unclear if it's even
    // possible for that to function anymore, perhaps we should deprecate this custom client factory provider and remove it in 9.0?
    (repositoryFactory) =>
      ({ request, includedHiddenTypes, extensions }) => {
        return new SavedObjectsClient(
          authz.mode.useRbacForRequest(request)
            ? repositoryFactory.createInternalRepository(
                includedHiddenTypes,
                extensions,
                request.serverTiming
              )
            : repositoryFactory.createScopedRepository(request, includedHiddenTypes, extensions)
        );
      }
  );

  savedObjects.setSecurityExtension(({ request, typeRegistry }) => {
    return authz.mode.useRbacForRequest(request)
      ? new SavedObjectsSecurityExtension({
          actions: authz.actions,
          auditLogger: audit.asScoped(request),
          checkPrivileges: authz.checkSavedObjectsPrivilegesWithRequest(request),
          errors: SavedObjectsClient.errors,
          getCurrentUser: () => getCurrentUser(request),
          typeRegistry,
        })
      : undefined;
  });

  savedObjects.setOlsExtension(({ request }) => {
    // Until Kibana has a license from Elasticsearch, Security cannot tell whether security is
    // enabled there, so it cannot decide OLS for the request. Without an extension, Core uses one
    // that fails closed. `core.security.authz.ols` decides in the same way, so the two agree.
    if (olsEnabled && !license.isLicenseAvailable()) {
      return undefined;
    }

    // While OLS is disabled, the extension reports `enabled: false`, and Core neither filters nor
    // checks objects. That is a deliberate state, so it is not left to the fail-closed default.
    return new SavedObjectsOlsExtension(
      getOlsService().asScoped(request),
      audit.asScoped(request),
      logger
    );
  });

  savedObjects.setAccessControlTransforms({
    createImportTransforms: getImportTransformsFactory(),
  });
}

export { SavedObjectsSecurityExtension };
