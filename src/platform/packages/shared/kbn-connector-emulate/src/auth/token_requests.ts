/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACCESS_TOKEN,
  parseScopes,
  REFRESH_TOKEN,
  scopesOf,
  withScopes,
} from '../contract/access_tokens';
import type { ContractRequest } from '../contract/types';
import { isRecord } from '../schema/schema_walk';
import { isJsonMediaType } from '../contract/validate_content';
import { decodeCode, rejectCode } from './authorization_requests';
import { issued, oauthError } from './oauth_responses';
import type { TokenExchange } from './oauth_responses';
import { JWT_BEARER } from './token_urls';
import type { TokenGrant } from './token_urls';

// Fixed like the access tokens the mock issues.
const ID_TOKEN = 'contract-mock-id-token';

// The parameters each grant type requires at a token URL.
const GRANT_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  client_credentials: [],
  password: ['username', 'password'],
  authorization_code: ['code'],
  refresh_token: ['refresh_token'],
  [JWT_BEARER]: ['assertion'],
};

const FORM_MEDIA_TYPE = /^application\/x-www-form-urlencoded/i;

type TokenRequestFormat = NonNullable<TokenGrant['bodyFormat']>;

// A token request's parameters, from a form or a JSON object; undefined for other bodies.
const readTokenParameters = ({
  headers,
  body,
}: Pick<ContractRequest, 'headers' | 'body'>):
  | { readonly format: TokenRequestFormat; readonly parameters: URLSearchParams }
  | undefined => {
  const contentType = headers['content-type'] ?? '';
  if (FORM_MEDIA_TYPE.test(contentType)) {
    return {
      format: 'form',
      parameters: new URLSearchParams(typeof body === 'string' ? body : ''),
    };
  }
  if (!isJsonMediaType(contentType) || !isRecord(body)) {
    return undefined;
  }
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(body)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      parameters.set(name, String(value));
    }
  }
  return { format: 'json', parameters };
};

/** Whether a request reads as a token request wherever it's sent: a POST of a `grant_type`. */
export const readsAsTokenRequest = (request: ContractRequest): boolean =>
  request.method === 'post' && Boolean(readTokenParameters(request)?.parameters.get('grant_type'));

// RFC 6749 §6: a refresh may ask for fewer scopes than the original grant, never more, and the
// new refresh token keeps the original grant. Refresh tokens the mock didn't issue for specific
// scopes (`grant` undefined) aren't checked.
const refresh = (grant: string[] | undefined, requested: string[]): TokenExchange => {
  const added = grant ? requested.filter((scope) => !grant.includes(scope)) : [];
  if (added.length > 0) {
    return oauthError(400, 'invalid_scope', `The refresh token wasn't granted ${added.join(' ')}`, [
      'body',
      'scope',
    ]);
  }
  const scopes = requested.length > 0 ? requested : (grant ?? []);
  return issued({
    access_token: withScopes(ACCESS_TOKEN, scopes),
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: withScopes(REFRESH_TOKEN, grant ?? []),
    ...(scopes.length > 0 ? { scope: scopes.join(' ') } : {}),
  });
};

// RFC 7523 §2.2 authenticates the client with a signed assertion instead of a secret.
const hasClientCredentials = (form: URLSearchParams, authorization: string | undefined) =>
  form.has('client_id') || form.has('client_assertion') || /^basic\s+\S/i.test(authorization ?? '');

const jwtClaims = (jwt: string): Record<string, unknown> | undefined => {
  const [, payload] = jwt.split('.');
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8'));
    return isRecord(claims) ? claims : undefined;
  } catch {
    return undefined;
  }
};

const MEDIA_TYPES: Readonly<Record<TokenRequestFormat, string>> = {
  form: 'application/x-www-form-urlencoded',
  json: 'application/json',
};

const formatOf = ({ bodyFormat = 'form' }: TokenGrant): TokenRequestFormat => bodyFormat;

// Moves the access token of an issued token to where the client reads it, such as
// `authed_user.access_token`; the other fields of the token go with it.
const placeAccessToken = (
  exchange: TokenExchange,
  { accessTokenPath }: TokenGrant
): TokenExchange => {
  const { response } = exchange;
  if (
    accessTokenPath === undefined ||
    accessTokenPath === 'access_token' ||
    response.statusCode !== 200 ||
    !isRecord(response.body) ||
    typeof response.body.access_token !== 'string'
  ) {
    return exchange;
  }
  const { access_token: accessToken, ...rest } = response.body;
  const segments = accessTokenPath.split('.');
  const field = segments.pop() ?? 'access_token';
  const placed = segments.reduceRight<Record<string, unknown>>(
    (value, segment) => ({ [segment]: value }),
    { ...rest, [field]: accessToken }
  );
  return { ...exchange, response: { ...response, body: placed } };
};

/**
 * Answers a request to a token URL as an OAuth 2 authorization server would (RFC 6749): a POST
 * with a grant type the URL accepts, sent in the format that grant uses (a form, unless it says
 * JSON), and with the parameters it requires, gets a bearer token. Credentials are not checked.
 */
export const respondToTokenRequest = (
  grants: ReadonlyMap<string, TokenGrant>,
  request: ContractRequest
): TokenExchange => {
  const { method, headers } = request;
  if (method !== 'post') {
    return oauthError(405, 'invalid_request', 'Token requests must use POST', ['method']);
  }
  const read = readTokenParameters(request);
  const accepted = [...new Set([...grants.values()].map(formatOf))];
  if (!read || !accepted.includes(read.format)) {
    const mediaTypes = accepted.map((format) => MEDIA_TYPES[format]).join(' or ');
    return oauthError(400, 'invalid_request', `Token requests must be sent as ${mediaTypes}`, [
      'header',
      'content-type',
    ]);
  }
  const { format, parameters: form } = read;
  const grant = form.get('grant_type') ?? '';
  const tokenGrant = grants.get(grant);
  if (!tokenGrant) {
    return oauthError(
      400,
      'unsupported_grant_type',
      `Expected grant_type ${[...grants.keys()].join(', ')}`,
      ['body', 'grant_type']
    );
  }
  if (formatOf(tokenGrant) !== format) {
    const message = `Token requests for grant_type ${grant} must be sent as ${
      MEDIA_TYPES[formatOf(tokenGrant)]
    }`;
    return oauthError(400, 'invalid_request', message, ['header', 'content-type']);
  }
  const { usernameField = 'username' } = tokenGrant;
  const missing = (GRANT_PARAMETERS[grant] ?? [])
    .map((name) => (name === 'username' ? usernameField : name))
    .filter((name) => !form.get(name));
  if (missing.length > 0) {
    return oauthError(400, 'invalid_request', `Missing ${missing.join(', ')}`, [
      'body',
      missing[0],
    ]);
  }
  return placeAccessToken(answerTokenRequest(grant, form, headers.authorization), tokenGrant);
};

const answerTokenRequest = (
  grant: string,
  form: URLSearchParams,
  authorizationHeader: string | undefined
): TokenExchange => {
  if (grant === 'client_credentials' && !hasClientCredentials(form, authorizationHeader)) {
    return oauthError(401, 'invalid_client', 'Expected client_id or Basic client authentication', [
      'security',
    ]);
  }
  if (grant === JWT_BEARER) {
    const claims = jwtClaims(form.get('assertion') ?? '');
    if (!claims) {
      return oauthError(400, 'invalid_grant', 'The assertion is not a JWT', ['body', 'assertion']);
    }
    // Google issues an ID token instead when the assertion asks for one. Google puts the scopes
    // in the assertion's claims; RFC 7523 also allows them as the request's `scope`.
    const claimed = parseScopes(claims.scope);
    const scopes = claimed.length > 0 ? claimed : parseScopes(form.get('scope'));
    const token =
      typeof claims.target_audience === 'string'
        ? { id_token: ID_TOKEN }
        : { access_token: withScopes(ACCESS_TOKEN, scopes), token_type: 'Bearer' };
    return issued({ ...token, expires_in: 3600 });
  }
  const authorization =
    grant === 'authorization_code' ? decodeCode(form.get('code') ?? '') : undefined;
  const rejected = authorization && rejectCode(authorization, form);
  if (rejected) {
    return rejected;
  }
  // A code grants what its authorization request asked for.
  const requested = parseScopes(authorization?.scope ?? form.get('scope'));
  if (grant === 'refresh_token') {
    return refresh(scopesOf(form.get('refresh_token') ?? '', REFRESH_TOKEN), requested);
  }
  return issued({
    access_token: withScopes(ACCESS_TOKEN, requested),
    token_type: 'Bearer',
    expires_in: 3600,
    ...(grant === 'client_credentials'
      ? {}
      : { refresh_token: withScopes(REFRESH_TOKEN, requested) }),
    ...(requested.length > 0 ? { scope: requested.join(' ') } : {}),
  });
};
