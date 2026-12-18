/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';

import type { ContractRequest, ContractResponse } from '../contract/types';
import { compileUrlMatcher } from './match_operation';
import { isRecord } from './schema_walk';
import { isJsonMediaType } from './validate_content';
import type {
  ContractOperation,
  OpenApiDocument,
  OperationServer,
  ServerVariable,
  Violation,
} from './types';

// The mock accepts any token, so the issued ones are fixed, apart from the scopes they carry.
const ACCESS_TOKEN = 'contract-mock-access-token';
const REFRESH_TOKEN = 'contract-mock-refresh-token';
const ID_TOKEN = 'contract-mock-id-token';
const AUTHORIZATION_CODE = 'contract-mock-authorization-code';

/** Space-delimited scopes, as OAuth 2 requests and JWT claims carry them (RFC 6749 §3.3). */
const parseScopes = (value: unknown): string[] =>
  typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];

// The Microsoft identity platform's `<resource>/.default` scope grants the permissions configured
// for the app, which a spec can't tell, so such a token gets the vendor's defaults like one
// requested without a scope.
const isDefaultScope = (scope: string): boolean => scope.endsWith('/.default');

// Tokens granted specific scopes carry them, base64url-encoded, so scope checks can read them.
const withScopes = (token: string, scopes: readonly string[]): string =>
  scopes.length === 0 || scopes.some(isDefaultScope)
    ? token
    : `${token}.${Buffer.from(JSON.stringify(scopes)).toString('base64url')}`;

const scopesOf = (token: string, prefix: string): string[] | undefined => {
  if (!token.startsWith(`${prefix}.`)) {
    return undefined;
  }
  try {
    const scopes: unknown = JSON.parse(
      Buffer.from(token.slice(prefix.length + 1), 'base64url').toString('utf8')
    );
    return Array.isArray(scopes) && scopes.every((scope) => typeof scope === 'string')
      ? scopes
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The scopes an access token issued by the mock was granted; undefined for tokens the mock
 * didn't issue (e.g. static bearer tokens from connector config) and tokens issued without a
 * scope, which get the vendor's default scopes.
 */
export const grantedScopes = (token: string): readonly string[] | undefined =>
  scopesOf(token, ACCESS_TOKEN);

/**
 * An access token as the mock's token URLs issue it for `scope` (space-delimited), for code that
 * stands in for a token exchange, such as a connector's `getToken`. Without a scope, or with a
 * Microsoft `<resource>/.default` one, the token gets the vendor's defaults, so it isn't scope
 * checked.
 */
export const issueAccessToken = (scope?: string): string =>
  withScopes(ACCESS_TOKEN, parseScopes(scope));

/** RFC 7523's grant type, which service accounts (e.g. Google's) use to trade a signed JWT. */
export const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

// The grant types each OAuth 2 flow uses at its token URL, and the parameters they require.
const FLOW_GRANTS: Readonly<Record<string, string>> = {
  clientCredentials: 'client_credentials',
  password: 'password',
  authorizationCode: 'authorization_code',
};
const GRANT_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  client_credentials: [],
  password: ['username', 'password'],
  authorization_code: ['code'],
  refresh_token: ['refresh_token'],
  [JWT_BEARER]: ['assertion'],
};

/**
 * A grant type a token URL accepts, and how the client sends and reads it where that differs
 * from RFC 6749, as some vendors' token URLs do.
 */
export interface TokenGrant {
  readonly grantType: string;
  /** How the request body is encoded: a form (`form`, the default, as RFC 6749 has it) or JSON. */
  readonly bodyFormat?: 'form' | 'json';
  /** The parameter of the password grant that carries the username, e.g. `email`. */
  readonly usernameField?: string;
  /** Where the response carries the access token, e.g. Slack's `authed_user.access_token`. */
  readonly accessTokenPath?: string;
}

/** Grants accepted at the token URLs a request URL matches, by grant type, if any. */
export type TokenEndpoints = (url: URL) => ReadonlyMap<string, TokenGrant> | undefined;

/** A token URL the specs don't declare, such as one in a connector's auth defaults. */
export interface TokenUrl {
  /** An absolute URL; `{name}` stands for any one path segment or host label. */
  readonly url: string;
  readonly grants: readonly TokenGrant[];
}

/**
 * OAuth 2 endpoints the specs don't declare, such as the token and authorization URLs of a
 * connector's auth types.
 */
export interface OAuthEndpoints {
  /** Answered as token URLs, ahead of any operation at the same URL. */
  readonly tokenUrls?: readonly TokenUrl[];
  /** Answered as authorization URLs (GET), ahead of any operation at the same URL. */
  readonly authorizationUrls?: readonly string[];
  /**
   * For URLs that aren't known in advance, such as token URLs the user enters: a request that no
   * operation or listed URL matches is a token request when it's a POST whose form or JSON body
   * has a `grant_type`, answered with these grants; and, with `authorization`, an authorization
   * request when it's a GET with `response_type`, `client_id` and `redirect_uri`.
   */
  readonly unlisted?: {
    readonly grants?: readonly TokenGrant[];
    readonly authorization?: boolean;
  };
}

/** Grants by grant type; the first of several for one type wins. */
export const toGrantMap = (grants: Iterable<TokenGrant>): Map<string, TokenGrant> => {
  const map = new Map<string, TokenGrant>();
  for (const grant of grants) {
    if (!map.has(grant.grantType)) {
      map.set(grant.grantType, grant);
    }
  }
  return map;
};

const ABSOLUTE_URL = /^[a-z][a-z\d+.-]*:/i;
const ORIGIN = /^([a-z][a-z\d+.-]*:\/\/[^/?#]*)(.*)$/i;
// Excluding `{` too keeps it linear on a run of unclosed braces.
const TEMPLATE_VARIABLE = /\{[^{}]+\}/g;
// OpenAPI's default when a spec declares no servers.
const DEFAULT_SERVER: OperationServer = { url: '/', variables: {} };

const withoutQuery = (url: string): string => url.replace(/[?#].*$/, '');

// RFC 3986 section 5.2.4.
const removeDotSegments = (path: string): string => {
  const output: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '..') {
      if (output.length > 1) {
        output.pop();
      }
    } else if (segment !== '.') {
      output.push(segment);
    }
  }
  return output.join('/');
};

// Resolves a token URL against a server as a URL reference (RFC 3986) on the templates
// themselves, since `URL` rejects or mangles variables such as `{subdomain}` or `{port}`. Throws
// when the token URL isn't a URL, checked with each variable as `0`, which any component accepts.
// A scheme-relative URL on a server whose scheme is a variable resolves once per scheme it allows.
const resolveTokenUrl = (
  url: string,
  { url: base, variables }: OperationServer
): OperationServer[] => {
  new URL(url.replace(TEMPLATE_VARIABLE, '0'), 'https://relative.invalid');
  if (ABSOLUTE_URL.test(url)) {
    return [{ url: withoutQuery(url), variables }];
  }
  // Relative servers such as `/v1` have no origin, and their token URLs match on the path only.
  const [, origin = '', basePath = base] = ORIGIN.exec(base) ?? [];
  if (url.startsWith('//')) {
    // A server such as `/v1` has no scheme to take, and the URL only matches by host with one. A
    // scheme that is a variable, `{protocol}://…`, is each value it allows.
    const templated = /^\{([^}]+)\}:\/\//.exec(base)?.[1];
    const variable = templated === undefined ? undefined : variables[templated];
    const declared =
      templated === undefined
        ? [origin.split(':')[0]]
        : (variable?.enum ?? (variable === undefined ? [] : [variable.default]));
    const schemes = [...new Set(declared.filter((scheme) => scheme !== ''))];
    return (schemes.length > 0 ? schemes : ['https']).map((scheme) => ({
      url: withoutQuery(`${scheme}:${url}`),
      variables,
    }));
  }
  const path = url.startsWith('/')
    ? url
    : `${withoutQuery(basePath || '/').replace(/[^/]*$/, '')}${url}`;
  return [{ url: `${origin}${removeDotSegments(withoutQuery(path))}`, variables }];
};

/** A server a token URL resolves against: its URL, with its variables when it has any. */
export type TokenUrlServer =
  | string
  | { readonly url: string; readonly variables?: Readonly<Record<string, ServerVariable>> };

/**
 * Resolves a spec's `tokenUrl` against its server URLs, for a reader that has the committed
 * document but has not loaded it, such as a test of a connector's token requests. Template variables
 * survive: `URL` lowercases `{yourOktaDomain}` and rejects `{protocol}://{name}` outright, so
 * resolving with it would silently produce a URL that matches nothing. A server the token URL
 * cannot be resolved against is left out, and the raw value stands when none resolves.
 */
export const resolveTokenUrlAgainstServers = (
  tokenUrl: string,
  serverUrls: readonly TokenUrlServer[]
): string[] => {
  const servers: OperationServer[] =
    serverUrls.length > 0
      ? serverUrls.map((server) =>
          typeof server === 'string'
            ? { url: server, variables: {} }
            : { url: server.url, variables: server.variables ?? {} }
        )
      : [DEFAULT_SERVER];
  const resolved = servers.flatMap((server) => {
    try {
      return resolveTokenUrl(tokenUrl, server).map(({ url }) => url);
    } catch {
      return [];
    }
  });
  return resolved.length > 0 ? [...new Set(resolved)] : [tokenUrl];
};

const uniqueServers = (operations: readonly ContractOperation[]): OperationServer[] => {
  const servers = operations.flatMap(({ servers: declared }) =>
    declared.length > 0 ? declared : [DEFAULT_SERVER]
  );
  return [...new Map(servers.map((server) => [JSON.stringify(server), server])).values()];
};

// Collects the URLs `urlsOf` picks from the OAuth 2 flows declared by the operations' specs, each
// as the field holding it and what that URL accepts. Relative ones resolve against every server
// of the spec, and `include` keeps only some of the resolved URLs. Throws on URLs that can't be
// parsed.
const findFlowEndpoints = (
  operations: readonly ContractOperation[],
  urlsOf: (
    flow: string,
    settings: Record<string, unknown>
  ) => ReadonlyArray<readonly [field: string, accepts: string]>,
  include: (endpoint: OperationServer) => boolean
): ((url: URL) => ReadonlySet<string> | undefined) => {
  const endpoints = new Map<string, { matches: (url: URL) => boolean; grants: Set<string> }>();
  const operationsBySpec = new Map<OpenApiDocument, ContractOperation[]>();
  for (const operation of operations) {
    const { document } = operation.spec;
    const specOperations = operationsBySpec.get(document);
    if (specOperations) {
      specOperations.push(operation);
    } else {
      operationsBySpec.set(document, [operation]);
    }
  }
  for (const [document, specOperations] of operationsBySpec) {
    const servers = uniqueServers(specOperations);
    const add = (url: unknown, grant: string, describe: () => string) => {
      if (typeof url !== 'string') {
        return;
      }
      for (const server of servers) {
        let resolved: OperationServer[];
        try {
          resolved = resolveTokenUrl(url, server);
        } catch {
          throw new Error(`${describe()} ${JSON.stringify(url)} is not a valid URL`);
        }
        for (const endpoint of resolved.filter(include)) {
          const key = JSON.stringify(endpoint);
          const existing = endpoints.get(key);
          if (existing) {
            existing.grants.add(grant);
          } else {
            endpoints.set(key, { matches: compileUrlMatcher(endpoint), grants: new Set([grant]) });
          }
        }
      }
    };
    const { securitySchemes } = isRecord(document.components) ? document.components : {};
    for (const [name, scheme] of Object.entries(isRecord(securitySchemes) ? securitySchemes : {})) {
      if (!isRecord(scheme) || scheme.type !== 'oauth2' || !isRecord(scheme.flows)) {
        continue;
      }
      for (const [flow, settings] of Object.entries(scheme.flows)) {
        if (!isRecord(settings)) {
          continue;
        }
        const describe = (field: string) => () =>
          `The ${field} of the ${flow} flow of security scheme ${name}`;
        for (const [field, accepts] of urlsOf(flow, settings)) {
          add(settings[field], accepts, describe(field));
        }
      }
    }
  }
  const list = [...endpoints.values()];
  return (url) => {
    const grants = list
      .filter(({ matches }) => matches(url))
      .flatMap(({ grants: set }) => [...set]);
    return grants.length > 0 ? new Set(grants) : undefined;
  };
};

/**
 * Collects the token and refresh URLs of the OAuth 2 flows declared by the operations' specs.
 * Relative ones resolve against every server of the spec, and `include` keeps only some of the
 * resolved URLs. Throws on URLs that can't be parsed.
 */
export const findTokenEndpoints = (
  operations: readonly ContractOperation[],
  { include = () => true }: { include?: (endpoint: OperationServer) => boolean } = {}
): TokenEndpoints => {
  const endpoints = findFlowEndpoints(
    operations,
    (flow, { refreshUrl }) => [
      ...(flow in FLOW_GRANTS
        ? ([
            ['tokenUrl', FLOW_GRANTS[flow]],
            // OpenAPI has no flow for it, but token URLs commonly accept it too.
            ['tokenUrl', JWT_BEARER],
          ] as const)
        : []),
      [refreshUrl === undefined ? 'tokenUrl' : 'refreshUrl', 'refresh_token'],
    ],
    include
  );
  return (url) => {
    const grants = endpoints(url);
    return grants && toGrantMap([...grants].map((grantType) => ({ grantType })));
  };
};

const compileListedUrl = (url: string, describe: string): ((url: URL) => boolean) => {
  if (!ABSOLUTE_URL.test(url)) {
    throw new Error(`The ${describe} ${JSON.stringify(url)} must be an absolute URL`);
  }
  try {
    new URL(url.replace(TEMPLATE_VARIABLE, '0'));
  } catch {
    throw new Error(`The ${describe} ${JSON.stringify(url)} is not a valid URL`);
  }
  return compileUrlMatcher({ url: withoutQuery(url), variables: {} });
};

/** The grants of the listed token URLs a request URL matches. Throws on URLs that aren't absolute. */
export const listTokenEndpoints = (tokenUrls: readonly TokenUrl[]): TokenEndpoints => {
  const compiled = tokenUrls.map(({ url, grants }) => ({
    matches: compileListedUrl(url, 'token URL'),
    grants,
  }));
  return (url) => {
    const grants = compiled.filter(({ matches }) => matches(url)).flatMap((entry) => entry.grants);
    return grants.length > 0 ? toGrantMap(grants) : undefined;
  };
};

/** Whether a request URL is one of the listed authorization URLs. */
export const listAuthorizationEndpoints = (urls: readonly string[]): ((url: URL) => boolean) => {
  const compiled = urls.map((url) => compileListedUrl(url, 'authorization URL'));
  return (url) => compiled.some((matches) => matches(url));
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

/** Whether a request reads as an authorization request (RFC 6749 §4.1.1) wherever it's sent. */
export const readsAsAuthorizationRequest = ({ method, url }: ContractRequest): boolean =>
  method === 'get' &&
  ['response_type', 'client_id', 'redirect_uri'].every((name) => url.searchParams.has(name));

/**
 * Google's original authorization URL. Discovery documents don't name one, so specs converted
 * from them declare this one, and are also answered at the current one its connectors use.
 */
export const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/auth';

const GOOGLE_V2_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/**
 * Finds whether a URL is the `authorizationUrl` of an authorization code flow declared by the
 * operations' specs, resolved like token URLs. Throws on URLs that can't be parsed.
 */
export const findAuthorizationEndpoints = (
  operations: readonly ContractOperation[],
  { include = () => true }: { include?: (endpoint: OperationServer) => boolean } = {}
): ((url: URL) => boolean) => {
  const endpoints = findFlowEndpoints(
    operations,
    (flow) => (flow === 'authorizationCode' ? [['authorizationUrl', 'code']] : []),
    include
  );
  return (url) =>
    endpoints(url) !== undefined ||
    (`${url.origin}${url.pathname}` === GOOGLE_V2_AUTHORIZATION_URL &&
      endpoints(new URL(GOOGLE_AUTHORIZATION_URL)) !== undefined);
};

/** A token URL's response, with the OAuth error of a rejected request as a violation. */
export interface TokenExchange {
  readonly response: ContractResponse;
  readonly violations: readonly Violation[];
  /** Where the response has the access token, when the grant moved it from `access_token`. */
  readonly accessTokenPath?: string;
}

const oauthError = (
  statusCode: number,
  error: string,
  description: string,
  path: readonly string[]
): TokenExchange => ({
  response: {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: { error, error_description: description },
  },
  violations: [{ path, code: error, message: description }],
});

const issued = (body: Record<string, unknown>): TokenExchange => ({
  response: {
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body,
  },
  violations: [],
});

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

// What an authorization request asked for. The code carries it, so the mock keeps no state for it.
interface AuthorizationGrant {
  readonly redirectUri: string;
  readonly scope?: string;
  readonly codeChallenge?: string;
  readonly codeChallengeMethod?: string;
}

const encodeCode = (grant: AuthorizationGrant): string =>
  `${AUTHORIZATION_CODE}.${Buffer.from(JSON.stringify(grant)).toString('base64url')}`;

const isAuthorizationGrant = (value: unknown): value is AuthorizationGrant =>
  isRecord(value) && typeof value.redirectUri === 'string';

// Undefined for codes the mock didn't issue, which aren't checked.
const decodeCode = (code: string): AuthorizationGrant | undefined => {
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
const rejectCode = (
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
  return { ...exchange, response: { ...response, body: placed }, accessTokenPath };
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
