/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OAuthEndpoints, TokenGrant, TokenUrl } from '@kbn/connector-emulate';
import { JWT_BEARER } from '@kbn/connector-emulate';
import { GCP_TOKEN_URL } from '../../auth_types/gcp_jwt_helpers';
import type { ConnectorSpec } from '../../connector_spec';

// The Microsoft Entra token URL the AKS auth type builds from the tenant id.
const ENTRA_TOKEN_URL = 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token';

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

interface AuthTypeEndpoints {
  /** The grants the auth type sends to its token URL. */
  readonly grants: readonly TokenGrant[];
  /** The token URL, when the auth type fixes it; else the user enters it. */
  readonly tokenUrl?: string;
  /** Whether the auth type sends the user to an authorization URL. */
  readonly authorizes?: boolean;
  /** The authorization URL, when the auth type fixes it. */
  readonly authorizationUrl?: string;
}

const authTypeEndpoints = (
  type: string,
  defaults: Readonly<Record<string, unknown>>
): AuthTypeEndpoints | undefined => {
  const tokenUrl = stringOf(defaults.tokenUrl);
  switch (type) {
    case 'oauth_authorization_code': {
      const accessTokenPath = stringOf(defaults.accessTokenPath);
      const read = accessTokenPath === undefined ? {} : { accessTokenPath };
      return {
        grants: [
          { grantType: 'authorization_code', ...read },
          { grantType: 'refresh_token', ...read },
        ],
        tokenUrl,
        authorizes: true,
        authorizationUrl: stringOf(defaults.authorizationUrl),
      };
    }
    case 'oauth_client_credentials':
    case 'oauth_client_credentials_private_key_jwt':
      return { grants: [{ grantType: 'client_credentials' }], tokenUrl };
    case 'oauth_password': {
      const bodyFormat = defaults.requestBodyFormat === 'json' ? 'json' : 'form';
      const usernameField = stringOf(defaults.usernameField);
      return {
        grants: [
          {
            grantType: 'password',
            bodyFormat,
            ...(usernameField === undefined ? {} : { usernameField }),
          },
          { grantType: 'refresh_token', bodyFormat },
        ],
        tokenUrl,
      };
    }
    case 'gcp_service_account':
    case 'kubernetes_gke':
      return { grants: [{ grantType: JWT_BEARER }], tokenUrl: GCP_TOKEN_URL };
    case 'kubernetes_aks':
      return { grants: [{ grantType: 'client_credentials' }], tokenUrl: ENTRA_TOKEN_URL };
    default:
      return undefined;
  }
};

/**
 * The OAuth 2 token and authorization URLs a connector's auth types call, for its emulator to
 * answer: the fixed ones from the auth types' defaults, and, for URLs the user enters, the
 * requests that read as token or authorization requests wherever they're sent.
 */
export const connectorOAuthEndpoints = ({ auth }: Pick<ConnectorSpec, 'auth'>): OAuthEndpoints => {
  const tokenUrls: TokenUrl[] = [];
  const authorizationUrls: string[] = [];
  const unlistedGrants: TokenGrant[] = [];
  let unlistedAuthorization = false;
  for (const entry of auth?.types ?? []) {
    const { type, defaults } = typeof entry === 'string' ? { type: entry, defaults: {} } : entry;
    const endpoints = authTypeEndpoints(type, defaults);
    if (!endpoints) {
      continue;
    }
    const { grants, tokenUrl, authorizes = false, authorizationUrl } = endpoints;
    if (tokenUrl === undefined) {
      unlistedGrants.push(...grants);
    } else {
      tokenUrls.push({ url: tokenUrl, grants });
    }
    if (authorizationUrl !== undefined) {
      authorizationUrls.push(authorizationUrl);
    } else if (authorizes) {
      unlistedAuthorization = true;
    }
  }
  const unlisted =
    unlistedGrants.length > 0 || unlistedAuthorization
      ? {
          unlisted: {
            ...(unlistedGrants.length > 0 ? { grants: unlistedGrants } : {}),
            ...(unlistedAuthorization ? { authorization: true } : {}),
          },
        }
      : {};
  return {
    ...(tokenUrls.length > 0 ? { tokenUrls } : {}),
    ...(authorizationUrls.length > 0 ? { authorizationUrls } : {}),
    ...unlisted,
  };
};

/** The fixed HTTPS origins of a connector's OAuth URLs, which Kibana must trust the CA for. */
export const oauthOrigins = ({
  tokenUrls = [],
  authorizationUrls = [],
}: OAuthEndpoints): string[] =>
  [
    ...new Set(
      [...tokenUrls.map(({ url }) => url), ...authorizationUrls].flatMap((url) => {
        const origin = /^(https:\/\/[^/?#{}]+)(?:[/?#]|$)/.exec(url)?.[1];
        return origin === undefined ? [] : [origin];
      })
    ),
  ].sort();
