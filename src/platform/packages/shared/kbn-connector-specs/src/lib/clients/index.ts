/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createMcpClientType } from '../mcp/client/client_type';
import type { ClientTypeSpecs } from './client_registry';
import { ldapClientType } from './ldap/ldap_client_type';
import { mongodbClientType } from './mongodb_client_type';
import { mssqlClientType } from './mssql';
import { mysqlClientType } from './mysql';
import { oracleClientType } from './oracle';
import { postgresqlClientType } from './postgresql';
import { redisClientType } from './redis';

export type {
  ClientTypeSpec,
  BuildContext,
  ConnectorNetworkSettings,
  ConnectorResponseSettings,
  CredentialAccessor,
  HostTarget,
  PlatformServices,
} from './client_type_spec';

export type { ClientRegistry, ClientTypeId, ClientTypeSpecs } from './client_registry';
export type { LdapClient, LdapEntry, LdapChange } from './ldap/ldap_client';

export const clientTypes: ClientTypeSpecs = {
  ldap: ldapClientType,
  mcp: createMcpClientType(),
  mongodb: mongodbClientType,
  mssql: mssqlClientType,
  mysql: mysqlClientType,
  oracle: oracleClientType,
  postgresql: postgresqlClientType,
  redis: redisClientType,
};
