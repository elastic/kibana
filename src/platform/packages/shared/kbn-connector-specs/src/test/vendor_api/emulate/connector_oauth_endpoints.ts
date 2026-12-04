/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OAuthEndpoints, TokenGrant, TokenUrl } from '@kbn/connector-emulate';
import { authTypeSpecs } from '../../../../server';
import type { AuthTypeDef, AuthTypeTokenRequests, ConnectorSpec } from '../../../connector_spec';

/** The token requests an auth type declares, given the connector's defaults for it. */
export const authTypeTokenRequests = ({
  type,
  defaults,
}: AuthTypeDef): AuthTypeTokenRequests | undefined =>
  Object.values(authTypeSpecs)
    .find((spec) => spec.id === type)
    ?.tokenRequests?.(defaults);

/**
 * The OAuth 2 token and authorization URLs a connector's auth types call, as their
 * `tokenRequests` declare them, for its emulator to answer: the fixed ones, and, for URLs the
 * user enters, the requests that read as token or authorization requests wherever they're sent.
 */
export const connectorOAuthEndpoints = ({ auth }: Pick<ConnectorSpec, 'auth'>): OAuthEndpoints => {
  const tokenUrls: TokenUrl[] = [];
  const authorizationUrls: string[] = [];
  const unlistedGrants: TokenGrant[] = [];
  let unlistedAuthorization = false;
  for (const entry of auth?.types ?? []) {
    const tokenRequests = authTypeTokenRequests(
      typeof entry === 'string' ? { type: entry, defaults: {} } : entry
    );
    if (!tokenRequests) {
      continue;
    }
    const { grants, tokenUrl, authorizes = false, authorizationUrl } = tokenRequests;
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
