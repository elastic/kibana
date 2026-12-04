/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { existsSync } from 'fs';
import path from 'path';
import axios from 'axios';
import { get } from 'lodash';
import type { CombinedEmulator, Emulator } from '@kbn/connector-emulate';
import {
  combineEmulators,
  createEmulatorFetch,
  emulatorCredential,
  JWT_BEARER,
} from '@kbn/connector-emulate';
import { loggerMock } from '@kbn/logging-mocks';
import { authTypeSpecs } from '../../../../server';
import type {
  AuthContext,
  AuthTypeDef,
  AuthTypeTokenGrant,
  AuthTypeTokenRequests,
  NormalizedAuthType,
} from '../../../connector_spec';
import {
  authTypeTokenRequests,
  connectorOAuthEndpoints,
  oauthOrigins,
} from './connector_oauth_endpoints';
import { sampleAuthSecrets } from '../contract/create_contract_context';
import type { FoundConnector } from '../common/find_connector';
import { listConnectors } from '../common/find_connector';
import { loadVendorSpecs, SILENT_LOG } from '../spec/load_vendor_specs';

// The jsdom environment has no Web Crypto, which the GCP auth types sign with.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

// Stands in for a token or authorization URL the user enters.
const ENTERED_TOKEN_URL = 'https://login.example.com/oauth2/token';
const ENTERED_AUTHORIZATION_URL = 'https://login.example.com/oauth2/authorize';
const REDIRECT_URI = 'https://kibana.example.com/api/actions/connector/_oauth_callback';

const FORM = { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' };

const nameOf = ({ connector }: FoundConnector): string => connector.metadata.id.replace(/^\./, '');

const authTypesOf = ({ connector }: FoundConnector): AuthTypeDef[] =>
  (connector.auth?.types ?? []).map((entry) =>
    typeof entry === 'string' ? { type: entry, defaults: {} } : entry
  );

const unsignedJwt = (claims: Record<string, unknown>): string =>
  [{ alg: 'RS256', typ: 'JWT' }, claims, 'signature']
    .map((part) =>
      Buffer.from(typeof part === 'string' ? part : JSON.stringify(part)).toString('base64url')
    )
    .join('.');

const postForm = (emulator: CombinedEmulator, url: string, form: Record<string, string>) =>
  emulator.fetch(url, {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams(form).toString(),
  });

// Authorizes as Kibana's authorization code flow does, and returns the code.
const authorize = async (
  emulator: CombinedEmulator,
  authorizationUrl: string,
  clientId: string
): Promise<string | null> => {
  const url = new URL(authorizationUrl);
  Object.entries({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    state: 'state-1',
  }).forEach(([name, value]) => url.searchParams.set(name, value));
  const response = await emulator.fetch(url, { redirect: 'manual' });
  expect(response.status).toBe(302);
  return new URL(response.headers.get('location') ?? '').searchParams.get('code');
};

// The parameters Kibana sends for each grant type, as `requestOAuthToken` and the GCP helpers
// send them; they depend on the OAuth grant, not on the auth type that requests it.
const grantParameters = async (
  emulator: CombinedEmulator,
  clientId: string,
  { authorizationUrl = ENTERED_AUTHORIZATION_URL }: AuthTypeTokenRequests,
  { grantType, usernameField = 'username' }: AuthTypeTokenGrant
): Promise<Record<string, string>> => {
  switch (grantType) {
    case 'authorization_code':
      return {
        code: (await authorize(emulator, authorizationUrl, clientId)) ?? '',
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        client_secret: 'secret',
        grant_type: grantType,
      };
    case 'client_credentials':
      return { client_id: clientId, client_secret: 'secret', grant_type: grantType };
    case 'password':
      return { [usernameField]: clientId, password: 'secret', grant_type: grantType };
    case JWT_BEARER:
      return {
        grant_type: grantType,
        assertion: unsignedJwt({ iss: `${clientId}@project.iam.gserviceaccount.com` }),
      };
    default:
      throw new Error(`The test doesn't know how Kibana sends a ${grantType} grant`);
  }
};

// A path segment for each `{name}` in a fixed token URL, such as AKS's tenant.
const tokenUrlOf = ({ tokenUrl = ENTERED_TOKEN_URL }: AuthTypeTokenRequests): string =>
  tokenUrl.replace(/\{[^}]+\}/g, 'segment-1');

const requestToken = async (
  emulator: CombinedEmulator,
  connector: string,
  tokenRequests: AuthTypeTokenRequests,
  grant: AuthTypeTokenGrant
): Promise<Response> => {
  const parameters = await grantParameters(
    emulator,
    emulatorCredential(connector),
    tokenRequests,
    grant
  );
  return grant.bodyFormat === 'json'
    ? emulator.fetch(tokenUrlOf(tokenRequests), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parameters),
      })
    : postForm(emulator, tokenUrlOf(tokenRequests), parameters);
};

describe('connectorOAuthEndpoints', () => {
  it('lists fixed URLs, and answers user-entered ones by how the request reads', () => {
    expect(
      connectorOAuthEndpoints({
        auth: {
          types: [
            'bearer',
            {
              type: 'oauth_authorization_code',
              defaults: {
                authorizationUrl: 'https://slack.com/oauth/v2/authorize',
                tokenUrl: 'https://slack.com/api/oauth.v2.access',
                accessTokenPath: 'authed_user.access_token',
              },
            },
            { type: 'oauth_client_credentials', defaults: {} },
            {
              type: 'oauth_password',
              defaults: { usernameField: 'email', requestBodyFormat: 'json' },
            },
          ],
        },
      })
    ).toEqual({
      tokenUrls: [
        {
          url: 'https://slack.com/api/oauth.v2.access',
          grants: [
            { grantType: 'authorization_code', accessTokenPath: 'authed_user.access_token' },
            { grantType: 'refresh_token', accessTokenPath: 'authed_user.access_token' },
          ],
        },
      ],
      authorizationUrls: ['https://slack.com/oauth/v2/authorize'],
      unlisted: {
        grants: [
          { grantType: 'client_credentials' },
          { grantType: 'password', bodyFormat: 'json', usernameField: 'email' },
          { grantType: 'refresh_token', bodyFormat: 'json' },
        ],
      },
    });
  });

  it('has nothing for connectors without OAuth', () => {
    expect(connectorOAuthEndpoints({ auth: { types: ['bearer', 'basic'] } })).toEqual({});
  });

  it('lists the fixed HTTPS origins for the CA trust', () => {
    expect(
      oauthOrigins({
        tokenUrls: [
          { url: 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token', grants: [] },
          { url: 'https://{instance}.example.com/token', grants: [] },
        ],
        authorizationUrls: ['https://www.figma.com/oauth'],
      })
    ).toEqual(['https://login.microsoftonline.com', 'https://www.figma.com']);
  });
});

// Whether configuring the auth type requests a token from a token URL: through Kibana's
// `getToken`, or by posting a grant with the connector's client.
const requestsToken = async (authType: NormalizedAuthType): Promise<boolean> => {
  let requested = false;
  const ctx: AuthContext = {
    getCustomHostSettings: () => undefined,
    getToken: async (opts) => {
      requested ||= 'tokenUrl' in opts;
      return 'Bearer token';
    },
    logger: loggerMock.create(),
    sslSettings: {},
  };
  const client = axios.create({
    adapter: async (config) => {
      requested ||= String(config.data).includes('grant_type=');
      const data = JSON.stringify({ access_token: 'token', id_token: 'token', expires_in: 3600 });
      return { status: 200, statusText: 'OK', headers: {}, config, data };
    },
  });
  await authType.configure(ctx, client, sampleAuthSecrets(authType.id));
  return requested;
};

describe('auth types', () => {
  const configurable = [
    ...new Map(
      Object.values(authTypeSpecs).flatMap((spec) =>
        'configure' in spec ? [[spec.id, spec as NormalizedAuthType] as const] : []
      )
    ).values(),
  ];

  it.each(configurable.map((authType) => [authType.id, authType] as const))(
    '%s declares tokenRequests exactly when it requests a token',
    async (_id, authType) => {
      expect(authType.tokenRequests !== undefined).toBe(await requestsToken(authType));
    }
  );
});

describe("the emulator answers every connector's OAuth requests as Kibana sends them", () => {
  let oauthConnectors: FoundConnector[];
  let emulator: CombinedEmulator;

  beforeAll(async () => {
    oauthConnectors = (await listConnectors()).filter(
      (found) => Object.keys(connectorOAuthEndpoints(found.connector)).length > 0
    );
    const emulators: Record<string, Emulator> = {};
    for (const found of oauthConnectors) {
      if (!existsSync(path.join(found.directory, 'manifest.json'))) {
        continue;
      }
      const { specs, pagination } = await loadVendorSpecs({
        directory: found.directory,
        fetchText: async (url) => {
          throw new Error(`${url} was fetched; the test uses the committed snapshots`);
        },
        log: SILENT_LOG,
      });
      emulators[nameOf(found)] = createEmulatorFetch({
        specs,
        pagination,
        oauth: connectorOAuthEndpoints(found.connector),
      });
    }
    emulator = combineEmulators(emulators);
  }, 600_000);

  it('serves every connector that has recorded vendor specs', () => {
    const unrecorded = oauthConnectors
      .filter(({ directory }) => !existsSync(path.join(directory, 'manifest.json')))
      .map(nameOf);
    expect(unrecorded).toEqual(['graphql', 'servicenow_search', 'microsoft_defender_endpoint2']);
  });

  it('issues a token for each OAuth auth type, where the connector reads it', async () => {
    const failures: string[] = [];
    const checked: string[] = [];
    for (const connector of emulator.connectors) {
      const found = oauthConnectors.find((candidate) => nameOf(candidate) === connector);
      for (const authType of found ? authTypesOf(found) : []) {
        const tokenRequests = authTypeTokenRequests(authType);
        if (!tokenRequests) {
          continue;
        }
        checked.push(`${connector} ${authType.type}`);
        // A refresh needs a token issued first; the emulator's own tests cover it.
        for (const grant of tokenRequests.grants.filter(
          ({ grantType }) => grantType !== 'refresh_token'
        )) {
          const response = await requestToken(emulator, connector, tokenRequests, grant);
          const body: unknown = await response.json();
          const token: unknown = get(body, grant.accessTokenPath ?? 'access_token');
          if (
            response.status !== 200 ||
            typeof token !== 'string' ||
            !token.startsWith(`${emulatorCredential(connector)}.`)
          ) {
            failures.push(
              `${connector} ${authType.type} ${grant.grantType}: ${
                response.status
              } ${JSON.stringify(body)}`
            );
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(checked).toMatchInlineSnapshot(`
      Array [
        "jira-cloud oauth_authorization_code",
        "bigquery gcp_service_account",
        "databricks oauth_authorization_code",
        "gcp_cloud_functions gcp_service_account",
        "figma oauth_authorization_code",
        "github oauth_authorization_code",
        "google_calendar oauth_authorization_code",
        "google_docs oauth_authorization_code",
        "google_drive oauth_authorization_code",
        "notion oauth_authorization_code",
        "salesforce oauth_authorization_code",
        "salesforce oauth_client_credentials",
        "sharepoint-online oauth_authorization_code",
        "sharepoint-online oauth_client_credentials",
        "sharepoint-online oauth_client_credentials_private_key_jwt",
        "slack2 oauth_authorization_code",
        "gmail oauth_authorization_code",
        "1password oauth_client_credentials",
        "zoom oauth_authorization_code",
        "zendesk oauth_authorization_code",
        "hubspot oauth_authorization_code",
        "google_cloud_storage oauth_authorization_code",
        "microsoft-teams oauth_authorization_code",
        "microsoft-teams oauth_client_credentials",
        "microsoft-teams oauth_client_credentials_private_key_jwt",
        "monday_com oauth_authorization_code",
        "outlook oauth_authorization_code",
        "snowflake oauth_authorization_code",
        "box oauth_authorization_code",
        "dropbox oauth_authorization_code",
        "one_drive oauth_authorization_code",
        "workday oauth_authorization_code",
        "workday oauth_client_credentials",
        "kubernetes kubernetes_gke",
        "kubernetes kubernetes_aks",
        "azure_monitor oauth_client_credentials",
        "google_cloud_monitoring gcp_service_account",
        "okta oauth_client_credentials_private_key_jwt",
        "gcp_iam gcp_service_account",
        "gcp_secret_manager gcp_service_account",
        "google_gke gcp_service_account",
        "azure_aks oauth_client_credentials",
        "gitlab oauth_authorization_code",
        "azure_functions oauth_client_credentials",
        "threatq oauth_client_credentials",
        "threatq oauth_password",
        "sophos_central oauth_client_credentials",
      ]
    `);
  });
});
