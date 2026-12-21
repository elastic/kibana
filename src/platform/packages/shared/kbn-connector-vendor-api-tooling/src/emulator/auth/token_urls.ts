/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { compileUrlMatcher } from '../contract/match_operation';
import { isRecord } from '../schema/schema_walk';
import type { ContractOperation, OperationServer, ServerVariable } from '../contract/operation';
import type { OpenApiDocument } from '../schema/types';
import { splitUrlOrigin, TEMPLATE_VARIABLE } from '../contract/url_templates';

/** RFC 7523's grant type, which service accounts (e.g. Google's) use to trade a signed JWT. */
export const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

// The grant types each OAuth 2 flow uses at its token URL.
const FLOW_GRANTS: Readonly<Record<string, string>> = {
  clientCredentials: 'client_credentials',
  password: 'password',
  authorizationCode: 'authorization_code',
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

export const ABSOLUTE_URL = /^[a-z][a-z\d+.-]*:/i;
const TEMPLATE_VARIABLES = new RegExp(TEMPLATE_VARIABLE, 'g');
// OpenAPI's default when a spec declares no servers.
const DEFAULT_SERVER: OperationServer = { url: '/', variables: {} };

const withoutQuery = (url: string): string => {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
};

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
  new URL(url.replace(TEMPLATE_VARIABLES, '0'), 'https://relative.invalid');
  if (ABSOLUTE_URL.test(url)) {
    return [{ url: withoutQuery(url), variables }];
  }
  // Relative servers such as `/v1` have no origin, and their token URLs match on the path only.
  const { origin = '', path: basePath } = splitUrlOrigin(base);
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
type TokenUrlServer =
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
    new URL(url.replace(TEMPLATE_VARIABLES, '0'));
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
