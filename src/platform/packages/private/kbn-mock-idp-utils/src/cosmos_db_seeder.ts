/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Agent } from 'undici';

import {
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS,
  MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS,
  MOCK_IDP_UIAM_COSMOS_DB_NAME,
  MOCK_IDP_UIAM_COSMOS_DB_URL,
} from './constants';
import type {
  MockIdpUiamOrganizationRoleAssignment,
  MockIdpUiamProjectRoleAssignment,
} from './uiam_role_assignments';
import { buildMockIdpUiamRoleAssignments } from './uiam_role_assignments';
import { generateCosmosDBApiRequestHeaders } from '..';

/**
 * Create an HTTPS agent that accepts self-signed certificates
 * for local Cosmos DB emulator development
 */
const httpsAgent = new Agent({ connect: { rejectUnauthorized: false } });

/**
 * User data structure for seeding
 */
export interface TestUserData {
  userId: string;
  email?: string;
  firstName: string;
  lastName?: string;
  organizationId: string;
  projectType: string;
  applicationRoles: string[];
  /** Built-in UIAM organization roles, see `buildMockIdpUiamRoleAssignments`. */
  organizationRoleIds?: string[];
  /** Built-in UIAM project roles, see `buildMockIdpUiamRoleAssignments`. */
  projectRoles?: string[];
}

/**
 * PersistableUser structure matching the Cosmos DB schema
 */
interface PersistableUser {
  id: string;
  email?: string;
  first_name: string;
  last_name?: string;
  organization_memberships: Array<{
    organization_id: string;
    member_since: string;
  }>;
  role_assignments: {
    user: any[];
    project: MockIdpUiamProjectRoleAssignment[];
    deployment: any[];
    platform: any[];
    organization: MockIdpUiamOrganizationRoleAssignment[];
    cloudConnected: any[];
  };
  enabled: boolean;
  mfa_enforced: boolean;
  metadata: {
    created: string;
    last_modified: string;
  };
}

/**
 * Api key data structure for seeding.
 */
export interface TestApiKeyData {
  creator: string;
  organizationId: string;
}

/**
 * PersistableApiKey structure matching the Cosmos DB schema
 */
interface PersistableApiKey {
  id: string;
  type: 'static';
  hash: string;
  creator: string;
  creator_type: 'user';
  organization_id: string;
  expiration: string;
  role_assignments: {
    organization: Array<{ organization_id: string; application_roles: string[]; role_id: string }>;
    deployment: unknown[];
    project: unknown[];
    cloud_connected_resource: unknown[];
  };
  internal: boolean;
  revoked: boolean;
  description?: string;
  metadata: { created: string; last_modified: string };
}

/**
 * Create a user document matching PersistableUser structure
 */
function createUserDocument(userData: TestUserData): PersistableUser {
  const currentTime = new Date().toISOString();
  const { organization, project } = buildMockIdpUiamRoleAssignments({
    organizationId: userData.organizationId,
    projectType: userData.projectType,
    applicationRoles: userData.applicationRoles,
    organizationRoleIds: userData.organizationRoleIds,
    projectRoles: userData.projectRoles,
  });
  return {
    id: userData.userId,
    email: userData.email,
    first_name: userData.firstName,
    last_name: userData.lastName,
    organization_memberships: [
      {
        organization_id: userData.organizationId,
        member_since: currentTime,
      },
    ],
    role_assignments: {
      user: [],
      project,
      deployment: [],
      platform: [],
      organization,
      cloudConnected: [],
    },
    enabled: true,
    mfa_enforced: true,
    metadata: {
      created: currentTime,
      last_modified: currentTime,
    },
  };
}

/**
 * Seed a test user in Cosmos DB
 *
 * @param userData - User data to seed
 * @returns Promise that resolves when user is created or already exists
 *
 * @example
 * ```typescript
 * await seedTestUser({
 *   userId: '12345',
 *   email: 'test@elastic.co',
 *   firstName: 'Test',
 *   lastName: 'User',
 *   organizationId: '1234567890',
 *   projectType: 'observability',
 *   applicationRoles: ['viewer', 'editor'],
 * });
 * ```
 */
export async function seedTestUser(
  userData: TestUserData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}/docs`,
      {
        method: 'POST',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'POST',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([userData.userId]),
        },
        body: JSON.stringify(createUserDocument(userData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 201) {
      return {
        success: true,
        message: `✓ Test user created successfully: ${userData.userId}`,
        response: responseData,
      };
    }

    if (response.status === 409) {
      // User already exists, update it instead.
      return await updateTestUser(userData);
    }

    return {
      success: false,
      message: `✗ Failed to create test user (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error creating test user: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Update an existing test user in Cosmos DB
 *
 * @param userData - User data to update
 * @returns Promise that resolves when user is updated
 *
 * @example
 * ```typescript
 * await updateTestUser({
 *   userId: '12345',
 *   email: 'updated@elastic.co',
 *   firstName: 'Updated',
 *   lastName: 'User',
 *   organizationId: '1234567890',
 *   projectType: 'security',
 *   applicationRoles: ['admin', 'editor'],
 * });
 * ```
 */
export async function updateTestUser(
  userData: TestUserData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}/docs/${userData.userId}`,
      {
        method: 'PUT',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'PUT',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_USERS}/docs/${userData.userId}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([userData.userId]),
        },
        body: JSON.stringify(createUserDocument(userData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 200) {
      return {
        success: true,
        message: `✓ Test user updated successfully: ${userData.userId}`,
        response: responseData,
      };
    }

    return {
      success: false,
      message: `✗ Failed to update test user (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error updating test user: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

const API_KEY_ID = '72kse5wBzbyj5dh9Iz13';

/**
 * Create an api key document matching PersistableApiKey structure.
 */
function createApiKeyDocument(apiKeyData: TestApiKeyData): PersistableApiKey {
  const currentTime = new Date().toISOString();
  return {
    // Hash for API key value "n2-RiRLS2gNSwXSR0pc2tg" is generated with the following snippet:
    // python3 -c 'import os, hashlib, base64; pwd=b"n2-RiRLS2gNSwXSR0pc2tg"; salt=os.urandom(32); h=hashlib.sha256(salt + pwd).digest(); print(f"{{SSHA-256}}${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}")'
    // Corresponds to: essu_dev_TnpKcmMyVTFkMEo2WW5scU5XUm9PVWw2TVRNNmJqSXRVbWxTVEZNeVowNVRkMWhUVWpCd1l6SjBadz09AAAAAN10T0s=
    id: API_KEY_ID,
    // UIAM rejects a stored key without a type. A `static` key holds its own role assignments.
    type: 'static',
    hash: '{SSHA-256}$yY06GoiBnlS/V2kNqWOTlh7OplBxIayo9C5wa5J5FxM=$OdktViokHd1IPPxULCSW4WEuxsY1ploVNbDsISwrLyk=',
    creator: apiKeyData.creator,
    // UIAM no longer infers the creator type from the creator id and fails to read a key without it.
    creator_type: 'user',
    organization_id: apiKeyData.organizationId,
    // Set expiration to 1 year in the future for testing purposes.
    expiration: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    role_assignments: {
      organization: [
        {
          role_id: 'organization-admin',
          organization_id: apiKeyData.organizationId,
          application_roles: ['admin'],
        },
      ],
      deployment: [],
      project: [],
      cloud_connected_resource: [],
    },
    internal: false,
    revoked: false,
    description: 'test UIAM API key',
    metadata: { created: currentTime, last_modified: currentTime },
  };
}

/**
 * Seed a test Api Key in Cosmos DB
 *
 * @param apiKeyData - Api key data to seed.
 * @returns Promise that resolves when api key is created or already exists
 *
 * @example
 * ```ts
 * await seedTestApiKey({
 *   creator: '12345',
 *   organizationId: '1234567890'
 * });
 * ```
 */
export async function seedTestApiKey(
  apiKeyData: TestApiKeyData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}/docs`,
      {
        method: 'POST',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'POST',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([API_KEY_ID]),
        },
        body: JSON.stringify(createApiKeyDocument(apiKeyData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 201) {
      return {
        success: true,
        message: `✓ Test API key created successfully: ${apiKeyData.creator}`,
        response: responseData,
      };
    }

    if (response.status === 409) {
      // API key already exists, update it instead.
      return await updateTestApiKey(apiKeyData);
    }

    return {
      success: false,
      message: `✗ Failed to create test API key (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error creating test API key: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Update an existing API key in Cosmos DB.
 *
 * @param apiKeyData - API key data to update
 * @returns Promise that resolves when API key is updated
 *
 * @example
 * ```ts
 * await updateTestApiKey({
 *   creator: '12345',
 *   organizationId: '1234567890'
 * });
 * ```
 */
export async function updateTestApiKey(
  apiKeyData: TestApiKeyData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}/docs/${API_KEY_ID}`,
      {
        method: 'PUT',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'PUT',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_API_KEYS}/docs/${API_KEY_ID}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([API_KEY_ID]),
        },
        body: JSON.stringify(createApiKeyDocument(apiKeyData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 200) {
      return {
        success: true,
        message: `✓ Test API key updated successfully: ${apiKeyData.creator}`,
        response: responseData,
      };
    }

    return {
      success: false,
      message: `✗ Failed to update test API key (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error updating test API key: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

interface TestOAuthConnectionData {
  connectionId: string;
  clientId: string;
  organizationId: string;
  userId: string;
  resource: string;
  name?: string;
  nameOrigin?: 'generated' | 'user-defined';
  scopes?: string[];
  revoked?: boolean;
  expired?: boolean;
  created?: string;
}

interface PersistableOAuthConnection {
  id: string;
  user_id: string;
  organization_id: string;
  client_id: string;
  scopes: string[];
  resource: string;
  connection_name?: { name: string; name_origin: 'generated' | 'user-defined' };
  revoked: boolean;
  expired: boolean;
  created: string;
  metadata: { created: string };
}

function createOAuthConnectionDocument(
  connectionData: TestOAuthConnectionData
): PersistableOAuthConnection {
  const nowIso = new Date().toISOString();
  const document: PersistableOAuthConnection = {
    id: connectionData.connectionId,
    user_id: connectionData.userId,
    organization_id: connectionData.organizationId,
    client_id: connectionData.clientId,
    scopes: connectionData.scopes ?? ['all'],
    resource: connectionData.resource,
    revoked: connectionData.revoked ?? false,
    expired: connectionData.expired ?? false,
    created: connectionData.created ?? nowIso,
    metadata: { created: nowIso },
  };

  if (connectionData.name) {
    document.connection_name = {
      name: connectionData.name,
      name_origin: connectionData.nameOrigin ?? 'user-defined',
    };
  }

  return document;
}

/**
 * Seed a test OAuth connection in Cosmos DB.
 *
 * @param connectionData - Connection data to seed.
 * @returns Promise that resolves when the connection is created.
 *
 * @example
 * ```ts
 * await seedTestOAuthConnection({
 *   connectionId: 'conn-123',
 *   clientId: 'client-abc',
 *   organizationId: 'org1234567890',
 *   userId: '1234567890',
 *   resource: 'http://localhost:5620/api/agent_builder/mcp',
 *   name: 'My connection',
 *   scopes: ['all'],
 * });
 * ```
 */
export async function seedTestOAuthConnection(
  connectionData: TestOAuthConnectionData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}/docs`,
      {
        method: 'POST',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'POST',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([connectionData.clientId]),
        },
        body: JSON.stringify(createOAuthConnectionDocument(connectionData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 201) {
      return {
        success: true,
        message: `✓ Test OAuth connection created successfully: ${connectionData.connectionId}`,
        response: responseData,
      };
    }

    if (response.status === 409) {
      // Connection already exists, replace it instead.
      return await updateTestOAuthConnection(connectionData);
    }

    return {
      success: false,
      message: `✗ Failed to create test OAuth connection (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error creating test OAuth connection: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Update (replace) an existing OAuth connection in Cosmos DB.
 *
 * @param connectionData - Connection data to update.
 * @returns Promise that resolves when the connection is updated.
 */
export async function updateTestOAuthConnection(
  connectionData: TestOAuthConnectionData
): Promise<{ success: boolean; message: string; response?: any }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}/docs/${connectionData.connectionId}`,
      {
        method: 'PUT',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'PUT',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}/docs/${connectionData.connectionId}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([connectionData.clientId]),
        },
        body: JSON.stringify(createOAuthConnectionDocument(connectionData)),
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    const responseData = await response.json();
    if (response.status === 200) {
      return {
        success: true,
        message: `✓ Test OAuth connection updated successfully: ${connectionData.connectionId}`,
        response: responseData,
      };
    }

    return {
      success: false,
      message: `✗ Failed to update test OAuth connection (HTTP ${response.status})`,
      response: responseData,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error updating test OAuth connection: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Delete a seeded OAuth connection from Cosmos DB.
 *
 * @param connectionId - The connection document id.
 * @param clientId - The owning client id (partition key).
 * @returns Promise that resolves when the connection is deleted or absent.
 */
export async function deleteTestOAuthConnection({
  connectionId,
  clientId,
}: {
  connectionId: string;
  clientId: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    const response = await fetch(
      `${MOCK_IDP_UIAM_COSMOS_DB_URL}/dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}/docs/${connectionId}`,
      {
        method: 'DELETE',
        headers: {
          ...generateCosmosDBApiRequestHeaders(
            'DELETE',
            'docs',
            `dbs/${MOCK_IDP_UIAM_COSMOS_DB_NAME}/colls/${MOCK_IDP_UIAM_COSMOS_DB_COLLECTION_OAUTH_APP_CONNECTIONS}/docs/${connectionId}`
          ),
          'x-ms-documentdb-partitionkey': JSON.stringify([clientId]),
        },
        // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
        dispatcher: httpsAgent,
      }
    );

    if (response.status === 204 || response.status === 404) {
      return {
        success: true,
        message: `✓ Test OAuth connection deleted: ${connectionId}`,
      };
    }

    return {
      success: false,
      message: `✗ Failed to delete test OAuth connection (HTTP ${response.status})`,
    };
  } catch (error) {
    return {
      success: false,
      message: `✗ Error deleting test OAuth connection: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}
