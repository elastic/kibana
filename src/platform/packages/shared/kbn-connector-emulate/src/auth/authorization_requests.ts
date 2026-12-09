/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';

import type { ContractRequest } from '../contract/types';
import { isRecord } from '../schema/schema_walk';
import { oauthError } from './oauth_responses';
import type { TokenExchange } from './oauth_responses';
import { ABSOLUTE_URL } from './token_urls';

// Fixed like the access tokens the emulator issues.

const AUTHORIZATION_CODE = 'contract-emulator-authorization-code';

/** Whether a request reads as an authorization request (RFC 6749 §4.1.1) wherever it's sent. */
export const readsAsAuthorizationRequest = ({ method, url }: ContractRequest): boolean =>
  method === 'get' &&
  ['response_type', 'client_id', 'redirect_uri'].every((name) => url.searchParams.has(name));

// What an authorization request asked for. The code carries it, so the emulator keeps no state for it.
export interface AuthorizationGrant {
  readonly redirectUri: string;
  readonly scope?: string;
  readonly codeChallenge?: string;
  readonly codeChallengeMethod?: string;
}

const encodeCode = (grant: AuthorizationGrant): string =>
  `${AUTHORIZATION_CODE}.${Buffer.from(JSON.stringify(grant)).toString('base64url')}`;

const isAuthorizationGrant = (value: unknown): value is AuthorizationGrant =>
  isRecord(value) && typeof value.redirectUri === 'string';

// Undefined for codes the emulator didn't issue, which aren't checked.
export const decodeCode = (code: string): AuthorizationGrant | undefined => {
  if (!code.startsWith(`${AUTHORIZATION_CODE}.`)) {
    return undefined;
  }
  try {
    const grant: unknown = JSON.parse(
      Buffer.from(code.slice(AUTHORIZATION_CODE.length + 1), 'base64url').toString('utf8')
    );
    return isAuthorizationGrant(grant) ? grant : undefined;
  } catch {
    return undefined;
  }
};

// RFC 7636 §4.2.
const PKCE_VALUE = /^[A-Za-z\d\-._~]{43,128}$/;

const pkceProblem = (query: URLSearchParams): string | undefined => {
  const challenge = query.get('code_challenge');
  const method = query.get('code_challenge_method');
  if (challenge === null) {
    return method === null ? undefined : 'code_challenge_method needs a code_challenge';
  }
  if (method !== null && method !== 'S256' && method !== 'plain') {
    return `Unsupported code_challenge_method ${method}`;
  }
  return PKCE_VALUE.test(challenge)
    ? undefined
    : 'code_challenge must be 43 to 128 unreserved characters';
};

const usableRedirectUri = (redirectUri: string | null): URL | undefined => {
  if (redirectUri === null || !ABSOLUTE_URL.test(redirectUri)) {
    return undefined;
  }
  try {
    const url = new URL(redirectUri);
    return url.hash === '' ? url : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Answers a request to an authorization URL as an OAuth 2 authorization server would (RFC 6749
 * §4.1), without a consent page: a valid request redirects straight back with a code. Errors go
 * back the same way, except when the client or its redirect URI can't be trusted (§4.1.2.1).
 */
export const respondToAuthorizationRequest = ({ url }: ContractRequest): TokenExchange => {
  const { searchParams: query } = url;
  const redirectUri = query.get('redirect_uri');
  const target = usableRedirectUri(redirectUri);
  if (redirectUri === null || !target) {
    const message = 'redirect_uri must be an absolute URL without a fragment';
    return oauthError(400, 'invalid_request', message, ['query', 'redirect_uri']);
  }
  if (!query.get('client_id')) {
    return oauthError(400, 'invalid_request', 'Missing client_id', ['query', 'client_id']);
  }
  const redirect = (params: Record<string, string>, violations: TokenExchange['violations']) => {
    const state = query.get('state');
    Object.entries({ ...params, ...(state === null ? {} : { state }) }).forEach(([name, value]) =>
      target.searchParams.set(name, value)
    );
    return {
      response: {
        statusCode: 302,
        headers: { location: target.toString(), 'cache-control': 'no-store' },
      },
      violations,
    };
  };
  const refuse = (error: string, message: string, parameter: string) =>
    redirect({ error, error_description: message }, [
      { path: ['query', parameter], code: error, message },
    ]);

  const responseType = query.get('response_type');
  if (responseType === null) {
    return refuse('invalid_request', 'Missing response_type', 'response_type');
  }
  if (responseType !== 'code') {
    const message = 'Expected response_type code';
    return refuse('unsupported_response_type', message, 'response_type');
  }
  const problem = pkceProblem(query);
  if (problem) {
    return refuse('invalid_request', problem, 'code_challenge');
  }
  const code = encodeCode({
    redirectUri,
    ...(query.has('scope') ? { scope: query.get('scope') ?? '' } : {}),
    ...(query.has('code_challenge')
      ? {
          codeChallenge: query.get('code_challenge') ?? '',
          // RFC 7636 §4.3: `plain` unless the request says otherwise.
          codeChallengeMethod: query.get('code_challenge_method') ?? 'plain',
        }
      : {}),
  });
  return redirect({ code }, []);
};

const verifierMatches = (
  verifier: string | null,
  { codeChallenge, codeChallengeMethod }: AuthorizationGrant
): boolean =>
  verifier !== null &&
  (codeChallengeMethod === 'S256'
    ? createHash('sha256').update(verifier).digest('base64url')
    : verifier) === codeChallenge;

// RFC 6749 §4.1.3 and RFC 7636 §4.6: what the token request must repeat from the authorization.
export const rejectCode = (
  grant: AuthorizationGrant,
  form: URLSearchParams
): TokenExchange | undefined => {
  if (form.get('redirect_uri') !== grant.redirectUri) {
    const message = "redirect_uri doesn't match the authorization request";
    return oauthError(400, 'invalid_grant', message, ['body', 'redirect_uri']);
  }
  const verifier = form.get('code_verifier');
  if (grant.codeChallenge !== undefined && verifier !== null && !PKCE_VALUE.test(verifier)) {
    const message = 'code_verifier must be 43 to 128 unreserved characters';
    return oauthError(400, 'invalid_grant', message, ['body', 'code_verifier']);
  }
  if (grant.codeChallenge !== undefined && !verifierMatches(verifier, grant)) {
    const message = "code_verifier doesn't match the code_challenge";
    return oauthError(400, 'invalid_grant', message, ['body', 'code_verifier']);
  }
  return undefined;
};
