/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import axios from 'axios';
import { get } from 'lodash';
import type { CombinedEmulator } from '../../emulator/fetch/combine_emulators';
import type { Emulator } from '../../emulator/fetch/emulator_types';
import { combineEmulators, emulatorCredential } from '../../emulator/fetch/combine_emulators';
import { createEmulatorFetch } from '../../emulator/fetch/create_emulator_fetch';
import { JWT_BEARER, resolveTokenUrlAgainstServers } from '../../emulator/auth/token_urls';
import { loggerMock } from '@kbn/logging-mocks';
import type {
  AuthContext,
  AuthTypeDef,
  AuthTypeTokenGrant,
  AuthTypeTokenRequests,
  NormalizedAuthType,
} from '@kbn/connector-specs';
import {
  authTypeTokenRequests,
  connectorOAuthEndpoints,
  oauthOrigins,
} from './connector_oauth_endpoints';
import { allAuthTypeSpecs } from './auth_type_specs';
import { readExemptions } from '../../record_connectors/connector_coverage/exemptions';
import { sampleAuthSecrets } from '../../record_connectors/contract/sample_auth_secrets';
import type { FoundConnector } from './find_connector';
import { listConnectors } from './find_connector';
import { hasManifest, offlineFetch, SILENT_LOG } from './vendor_api_files';
import { loadVendorSpecs } from '../spec/load_vendor_specs';
import { getSchemaForAuthType } from '@kbn/connector-specs';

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

const stringAt = (value: unknown, path: string): string[] => {
  const found: unknown = get(value, path);
  return typeof found === 'string' ? [found] : [];
};

// The token URLs the connector's OpenAPI specs declare, as a user could enter them: variables at
// their defaults, and relative ones on a host of a self-hosted product.
const specTokenUrls = (specs: Record<string, unknown>): string[] =>
  Object.values(specs).flatMap((spec) => {
    const declared: unknown = get(spec, 'servers');
    const servers: unknown[] = Array.isArray(declared) ? declared : [];
    const serverUrls = servers.flatMap((server) => stringAt(server, 'url'));
    const defaults = new Map(
      servers.flatMap((server) =>
        Object.entries(get(server, 'variables') ?? {}).flatMap(([name, variable]) =>
          stringAt(variable, 'default').map((value) => [name, value] as const)
        )
      )
    );
    const flows = Object.values(get(spec, ['components', 'securitySchemes']) ?? {}).flatMap(
      (scheme) =>
        get(scheme, 'type') === 'oauth2' ? Object.values(get(scheme, 'flows') ?? {}) : []
    );
    return flows
      .flatMap((flow) => stringAt(flow, 'tokenUrl'))
      .flatMap((tokenUrl) => resolveTokenUrlAgainstServers(tokenUrl, serverUrls))
      .map((url) =>
        url.replace(/\{([^}]+)\}/g, (_, name: string) => defaults.get(name) ?? 'segment-1')
      )
      .map((url) => (url.startsWith('/') ? `https://self-hosted.example.com${url}` : url));
  });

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
  const { schema } = getSchemaForAuthType(authType.id);
  // A login path is a path on the API host, which no sampled placeholder is.
  const loginPath = 'loginPath' in schema.shape ? { loginPath: '/contract-emulator/login' } : {};
  await authType.configure(
    ctx,
    client,
    sampleAuthSecrets(schema, { authType: authType.id, ...loginPath })
  );
  return requested;
};

describe('auth types', () => {
  it.each(allAuthTypeSpecs().map((authType) => [authType.id, authType] as const))(
    '%s declares tokenRequests exactly when it requests a token',
    async (_id, authType) => {
      expect(authType.tokenRequests !== undefined).toBe(await requestsToken(authType));
    }
  );
});

describe("the emulator answers every connector's OAuth requests as Kibana sends them", () => {
  let oauthConnectors: FoundConnector[];
  let emulator: CombinedEmulator;
  const specTokenUrlsOf = new Map<string, string[]>();

  beforeAll(async () => {
    oauthConnectors = (await listConnectors()).filter(
      (found) => Object.keys(connectorOAuthEndpoints(found.connector)).length > 0
    );
    const emulators: Record<string, Emulator> = {};
    for (const found of oauthConnectors) {
      if (!hasManifest(found.directory)) {
        continue;
      }
      const { specs, pagination } = await loadVendorSpecs({
        directory: found.directory,
        fetchText: offlineFetch('the test uses the committed snapshots'),
        log: SILENT_LOG,
      });
      specTokenUrlsOf.set(nameOf(found), [...new Set(specTokenUrls(specs))]);
      emulators[nameOf(found)] = createEmulatorFetch({
        specs,
        pagination,
        oauth: connectorOAuthEndpoints(found.connector),
      });
    }
    emulator = combineEmulators(emulators);
  }, 600_000);

  it('serves every OAuth connector that is not exempt from recording', () => {
    const exemptions = readExemptions();
    const unserved = oauthConnectors
      .filter(({ directory }) => !hasManifest(directory))
      .map(({ connector }) => connector.metadata.id)
      .filter((id) => !(id in exemptions));
    expect(unserved).toEqual([]);
  });

  it('issues a token for each OAuth auth type, where the connector reads it', async () => {
    const failures: string[] = [];
    const checked = new Set<string>();
    for (const connector of emulator.connectors) {
      const found = oauthConnectors.find((candidate) => nameOf(candidate) === connector);
      for (const authType of found ? authTypesOf(found) : []) {
        const tokenRequests = authTypeTokenRequests(authType);
        if (!tokenRequests) {
          continue;
        }
        checked.add(connector);
        // A user-entered token URL can be any URL, the ones the vendor's specs declare included.
        const tokenUrls =
          tokenRequests.tokenUrl === undefined
            ? [ENTERED_TOKEN_URL, ...(specTokenUrlsOf.get(connector) ?? [])]
            : [tokenRequests.tokenUrl];
        // A refresh needs a token issued first; the emulator's own tests cover it.
        for (const grant of tokenRequests.grants.filter(
          ({ grantType }) => grantType !== 'refresh_token'
        )) {
          for (const tokenUrl of tokenUrls) {
            const response = await requestToken(
              emulator,
              connector,
              { ...tokenRequests, tokenUrl },
              grant
            );
            const body: unknown = await response.json();
            const token: unknown = get(body, grant.accessTokenPath ?? 'access_token');
            if (
              response.status !== 200 ||
              typeof token !== 'string' ||
              !token.startsWith(`${emulatorCredential(connector)}.`)
            ) {
              failures.push(
                `${connector} ${authType.type} ${grant.grantType} at ${tokenUrl}: ${
                  response.status
                } ${JSON.stringify(body)}`
              );
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    // Every recorded OAuth connector, so none is skipped unnoticed.
    expect([...checked].sort()).toEqual([...emulator.connectors].sort());
  });
});
