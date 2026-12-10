/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { McpClient } from '@kbn/mcp-client';
import type { MongoClient } from 'mongodb';
import type { ConnectionPool as MssqlPool } from 'mssql';
import type { Pool as Mysql2Pool } from 'mysql2/promise';
import type { Pool as OraclePool } from 'oracledb';
import type { Redis } from 'ioredis';
import type { Pool as PgPool } from 'pg';
import type { LdapClient } from './ldap/ldap_client';
import type { ClientTypeSpec } from './client_type_spec';

export interface ClientRegistry {
  ldap: LdapClient;
  mcp: McpClient;
  mongodb: MongoClient;
  mssql: MssqlPool;
  mysql: Mysql2Pool;
  oracle: OraclePool;
  postgresql: PgPool;
  redis: Redis;
}

export type ClientTypeId = keyof ClientRegistry;

export type ClientTypeSpecs = Readonly<{
  [K in ClientTypeId]: ClientTypeSpec<ClientRegistry[K]>;
}>;
