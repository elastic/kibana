/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN } from './constants';
import type { SearchIdentityCredentialsInput } from './types';
import { SearchIdentityCredentialsInputSchema } from './types';

interface ExposedSecret {
  type?: string;
  effectively_clear?: boolean;
  hashes?: unknown;
  details?: unknown;
}

interface Cookie {
  value?: string;
  [key: string]: unknown;
}

interface Credential {
  exposed_secret?: ExposedSecret;
  cookies?: Cookie[];
  [key: string]: unknown;
}

interface IdentityResponse {
  identities?: Array<string | { credentials?: Credential[]; [key: string]: unknown }>;
  [key: string]: unknown;
}

/**
 * Removes the leaked secret material from a credential lookup or search: the password hashes and
 * cleartext details of each exposed secret, and the value of each stolen cookie.
 */
export const redactCredentials = (response: IdentityResponse): IdentityResponse => ({
  ...response,
  identities: response.identities?.map((identity) =>
    typeof identity === 'string'
      ? identity
      : {
          ...identity,
          credentials: identity.credentials?.map(
            ({ exposed_secret: secret, cookies, ...rest }) => ({
              ...rest,
              ...(secret
                ? {
                    exposed_secret: {
                      type: secret.type,
                      effectively_clear: secret.effectively_clear,
                    },
                  }
                : {}),
              ...(cookies ? { cookies: cookies.map((cookie) => omit(cookie, 'value')) } : {}),
            })
          ),
        }
  ),
});

export const identityActions: ConnectorSpec['actions'] = {
  searchIdentityCredentials: {
    isTool: true,
    scope: 'read',
    description:
      'Search Recorded Future Identity Intelligence for leaked credentials. Give domains to list the compromised identities of those domains, ' +
      'or one identity (an email address, or a username with identityDomain) to get its credential exposures: source, malware family, ' +
      'compromised host and first and last download time. Exactly one of domains or identity. ' +
      'Exposed password values, password hashes and cookie values are removed. Returns count and next_offset; pass next_offset as offset for the next page.',
    input: SearchIdentityCredentialsInputSchema,
    handler: async (ctx, input: SearchIdentityCredentialsInput) => {
      const {
        domains,
        domain_types: domainTypes,
        identity,
        identityDomain,
        organization_id: organizationId,
        latest_downloaded_gte: latestDownloadedGte,
        first_downloaded_gte: firstDownloadedGte,
        limit,
        offset,
      } = input;
      const common = {
        organization_id: organizationId,
        filter:
          latestDownloadedGte || firstDownloadedGte
            ? {
                latest_downloaded_gte: latestDownloadedGte,
                first_downloaded_gte: firstDownloadedGte,
              }
            : undefined,
        limit,
        offset,
      };

      if (identity === undefined) {
        const { data } = await ctx.client.post<IdentityResponse>(
          `${API_ORIGIN}/identity/credentials/search`,
          { ...common, domains, domain_types: domainTypes }
        );
        return redactCredentials(data);
      }

      const subject = identity.includes('@')
        ? { subjects: [identity] }
        : { subjects_login: [{ login: identity, domain: identityDomain }] };
      const { data } = await ctx.client.post<IdentityResponse>(
        `${API_ORIGIN}/identity/credentials/lookup`,
        { ...common, ...subject }
      );
      return redactCredentials(data);
    },
  },
};
