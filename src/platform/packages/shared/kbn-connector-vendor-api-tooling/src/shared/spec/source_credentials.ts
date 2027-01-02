/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VendorApiManifest } from '../common/manifest';
import { isRecord } from '../../emulator/schema/schema_walk';
import { HttpStatusError } from './http_status_error';
import type { PostForm, PostJson } from './live_protocol_sources';
import { introspectGraphql, listMcpTools } from './live_protocol_sources';
import type { SavedSpecs } from './saved_specs';
import { savedFetch, savingFetch } from './saved_specs';

type FetchText = (url: string) => Promise<string>;
type Authenticated = NonNullable<VendorApiManifest['sources'][string]['authenticated']>;
type OAuth = NonNullable<Authenticated['oauth']>;
type Env = Readonly<Record<string, string | undefined>>;

/** The environment variable the pipeline puts a Vault field of an `authenticated` source in. */
export const credentialVariable = (field: string): string =>
  `CONNECTOR_VENDOR_API_SECRET_${field.toUpperCase()}`;

/** The credential of an `authenticated` source is missing, or the vendor refused it. */
export class SourceCredentialError extends Error {
  constructor(
    public readonly reason: 'missing' | 'expired',
    message: string
  ) {
    super(message);
    this.name = 'SourceCredentialError';
  }
}

interface Field {
  readonly name: string;
  readonly required: boolean;
}

// The Vault fields a source reads: its secret, or for an OAuth client the parts of the client.
const fieldsOf = ({ secret, oauth }: Authenticated): Field[] => {
  if (oauth === undefined) {
    return [{ name: secret, required: true }];
  }
  return [
    { name: `${secret}_client_id`, required: true },
    // A refresh token's app may have no secret (PKCE), so it is only needed for the other grant.
    { name: `${secret}_client_secret`, required: oauth.grant === 'client_credentials' },
    { name: `${secret}_refresh_token`, required: oauth.grant === 'refresh_token' },
  ].filter(({ name }) => oauth.grant === 'refresh_token' || !name.endsWith('_refresh_token'));
};

/** The Vault fields the `authenticated` sources of a manifest read, for the pipeline to fetch. */
export const secretsOf = (manifest: VendorApiManifest): string[] => [
  ...new Set(
    Object.values(manifest.sources).flatMap(({ authenticated }) =>
      authenticated === undefined ? [] : fieldsOf(authenticated).map(({ name }) => name)
    )
  ),
];

const headerOf = (
  { header = 'authorization', scheme = 'Bearer' }: Authenticated,
  credential: string
): Record<string, string> => ({
  [header]: scheme === 'none' ? credential : `${scheme} ${credential}`,
});

// Tells whether two sources send the same credential the same way.
const credentialKey = (authenticated: Authenticated): string =>
  JSON.stringify([authenticated.secret, headerOf(authenticated, ''), authenticated.oauth]);

const readFields = (
  authenticated: Authenticated,
  env: Env,
  url: string
): Record<string, string> => {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const { name, required } of fieldsOf(authenticated)) {
    const value = env[credentialVariable(name)];
    if (value) {
      values[name] = value;
    } else if (required) {
      missing.push(credentialVariable(name));
    }
  }
  if (missing.length > 0) {
    throw new SourceCredentialError(
      'missing',
      `credential missing: ${missing.join(', ')} not set, so ${url} can't be fetched`
    );
  }
  return values;
};

// A Basic header carries the client ID and secret form-encoded (RFC 6749, section 2.3.1).
const formEncode = (value: string): string =>
  new URLSearchParams([['', value]]).toString().slice(1);

// The `error` code of a token endpoint's refusal (RFC 6749, section 5.2), such as `invalid_grant`.
const oauthErrorOf = ({ body = '' }: HttpStatusError): string | undefined => {
  try {
    const answer: unknown = JSON.parse(body);
    return isRecord(answer) && typeof answer.error === 'string' && /^\w+$/.test(answer.error)
      ? answer.error
      : undefined;
  } catch {
    return undefined;
  }
};

// Exchanges an OAuth client for an access token. The client secret and refresh token go to the
// token URL the manifest names and nowhere else.
const exchangeToken = async (
  { secret, oauth }: Authenticated & { oauth: OAuth },
  values: Record<string, string>,
  postForm: PostForm
): Promise<string> => {
  const clientId = values[`${secret}_client_id`];
  const clientSecret = values[`${secret}_client_secret`];
  const useBasic = oauth.clientAuth === 'basic' && clientSecret !== undefined;
  const form: Record<string, string> = {
    grant_type: oauth.grant,
    ...(oauth.scope === undefined ? {} : { scope: oauth.scope }),
    ...oauth.params,
    ...(oauth.grant === 'refresh_token'
      ? { refresh_token: values[`${secret}_refresh_token`] }
      : {}),
    ...(useBasic ? {} : { client_id: clientId }),
    ...(useBasic || clientSecret === undefined ? {} : { client_secret: clientSecret }),
  };
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...(useBasic
      ? {
          authorization: `Basic ${Buffer.from(
            `${formEncode(clientId)}:${formEncode(clientSecret)}`
          ).toString('base64')}`,
        }
      : {}),
  };
  try {
    const { text } = await postForm(oauth.tokenUrl, headers, form);
    const body: unknown = JSON.parse(text);
    if (!isRecord(body) || typeof body.access_token !== 'string' || body.access_token === '') {
      throw new Error(`${oauth.tokenUrl} answered without an access token`);
    }
    return body.access_token;
  } catch (error) {
    if (!(error instanceof HttpStatusError)) {
      throw error;
    }
    const code = oauthErrorOf(error);
    const refusal = `${oauth.tokenUrl} answered ${error.message}${code ? ` (${code})` : ''} to the ${
      oauth.grant
    } request of ${secret}`;
    // The vendor refusing the client or the refresh token means it lapsed, or was revoked. Any other
    // code, such as `invalid_scope`, is a mistake in the manifest.
    const refused =
      code === undefined
        ? error.status === 401 || error.status === 403
        : code === 'invalid_grant' || code === 'invalid_client';
    if (refused) {
      throw new SourceCredentialError('expired', `credential expired: ${refusal}`);
    }
    throw new Error(refusal);
  }
};

export interface SourceCredentialOptions {
  readonly manifest: VendorApiManifest;
  /** Fetches a document with the headers given. */
  readonly fetchWith: (url: string, headers: Record<string, string>) => Promise<string>;
  readonly env?: Env;
  /** Sends the requests of GraphQL and MCP sources that ask their server. */
  readonly post?: PostJson;
  /** Sends the token requests of sources whose credential is an OAuth client. */
  readonly postForm?: PostForm;
}

/** How a connector's sources are fetched, with and without credentials. */
export interface SourceFetchers {
  readonly fetchText: FetchText;
  readonly fetchWithHeaders?: SourceCredentialOptions['fetchWith'];
  readonly postJson?: PostJson;
  readonly postForm?: PostForm;
  /** Saves what the authenticated sources answer, or reads it instead of using credentials. */
  readonly savedSpecs?: SavedSpecs;
}

/**
 * The fetch for the sources of a manifest: `fetchText` itself, unless one is `authenticated`. Both
 * the drift check and a refresh read the sources through it.
 */
export const fetchTextForSources = (
  manifest: VendorApiManifest | undefined,
  { fetchText, fetchWithHeaders, postJson, postForm, savedSpecs }: SourceFetchers
): FetchText => {
  const origins = new Set(
    Object.values(manifest?.sources ?? {}).flatMap(({ url, authenticated }) =>
      authenticated === undefined ? [] : [new URL(url).origin]
    )
  );
  if (manifest === undefined || origins.size === 0) {
    return fetchText;
  }
  // What the other origins serve takes no credential, so it is always fetched.
  const forAuthenticated =
    (authenticatedFetch: FetchText): FetchText =>
    (url) =>
      (origins.has(new URL(url).origin) ? authenticatedFetch : fetchText)(url);
  if (savedSpecs?.mode === 'read') {
    return forAuthenticated(savedFetch(savedSpecs.directory));
  }
  if (fetchWithHeaders === undefined) {
    throw new Error('An authenticated source needs fetchWithHeaders');
  }
  const withCredentials = withSourceCredentials({
    manifest,
    fetchWith: fetchWithHeaders,
    post: postJson,
    postForm,
  });
  return savedSpecs === undefined
    ? withCredentials
    : forAuthenticated(savingFetch(savedSpecs.directory, withCredentials));
};

/**
 * Wraps a fetch so that requests to the origin of an `authenticated` source carry its credential,
 * and no other request does: a spec chooses the URLs it is followed to, through its `$ref`s, and a
 * credential must not go with them. An OAuth client is exchanged for a token once per run.
 */
export const withSourceCredentials = ({
  manifest,
  fetchWith,
  env = process.env,
  post,
  postForm,
}: SourceCredentialOptions): FetchText => {
  const byOrigin = new Map<string, Authenticated>();
  // The sources that ask the server instead of reading a document, by the URL they ask.
  const live = new Map<string, Authenticated>();
  for (const { url, authenticated } of Object.values(manifest.sources)) {
    if (authenticated === undefined) continue;
    // Not the origins of its `endpoints`: those are what the connector calls, not where the spec is.
    const { origin } = new URL(url);
    const other = byOrigin.get(origin);
    // A request only has its URL to tell which source it is for, so an origin takes one credential.
    if (other !== undefined && credentialKey(other) !== credentialKey(authenticated)) {
      throw new Error(`The authenticated sources at ${origin} need to use the same credential`);
    }
    byOrigin.set(origin, authenticated);
    if (authenticated.fetch === 'introspection' || authenticated.fetch === 'tools_list') {
      live.set(url, authenticated);
    }
  }
  const tokens = new Map<string, Promise<string>>();
  const credentialOf = async (authenticated: Authenticated, url: string): Promise<string> => {
    const values = readFields(authenticated, env, url);
    const { oauth } = authenticated;
    if (oauth === undefined) {
      return values[authenticated.secret];
    }
    if (postForm === undefined) {
      throw new Error(`${url} needs an OAuth token, so it needs a postForm`);
    }
    // Sources may share a client and ask for different scopes, so each request has its own token.
    const key = JSON.stringify([authenticated.secret, oauth]);
    const token = tokens.get(key) ?? exchangeToken({ ...authenticated, oauth }, values, postForm);
    tokens.set(key, token);
    return token;
  };

  return async (url) => {
    const authenticated = byOrigin.get(new URL(url).origin);
    if (authenticated === undefined) {
      return fetchWith(url, {});
    }
    const liveSource = live.get(url);
    if (liveSource !== undefined && post === undefined) {
      throw new Error(`${url} is fetched with a request of its own, so it needs a post`);
    }
    const credential = await credentialOf(authenticated, url);
    try {
      const headers = headerOf(authenticated, credential);
      if (liveSource === undefined || post === undefined) {
        return await fetchWith(url, headers);
      }
      return await (liveSource.fetch === 'introspection' ? introspectGraphql : listMcpTools)(
        url,
        headers,
        post
      );
    } catch (error) {
      if (error instanceof HttpStatusError && (error.status === 401 || error.status === 403)) {
        throw new SourceCredentialError(
          'expired',
          `credential expired: ${url} answered ${error.message} to the ${
            authenticated.oauth ? 'access token' : 'credential'
          } of ${authenticated.secret}`
        );
      }
      throw error;
    }
  };
};
