/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { convertSecurityApi } from './convert_security_api';
export { getDefaultSecurityImplementation } from './default_implementation';
export { createFailClosedOls, type AccessPolicyRegistry } from './fail_closed_ols';
export { createPluginScopedServiceAccounts } from './plugin_scoped_service_accounts';
export type { PluginScopedServiceAccountsOptions } from './plugin_scoped_service_accounts';

export interface SecurityServiceConfigType {
  fipsMode?: {
    enabled: boolean;
  };
  encryptionKey?: string;
  uiam?:
    | { enabled: false }
    | {
        enabled: true;
        ssl?: { certificate?: string; key?: string };
        assertionExpiration?: { apiKey?: string | number; token?: string | number };
      };
}

export interface PKCS12ConfigType {
  ssl?: {
    keystore?: {
      path?: string;
    };
    truststore?: {
      path?: string;
    };
  };
}
