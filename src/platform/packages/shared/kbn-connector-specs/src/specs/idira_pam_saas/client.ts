/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { Method } from 'axios';
import type { ActionContext } from '../../connector_spec';

/** Every Privilege Cloud REST route sits under this path on the tenant's Privilege Cloud host. */
export const API_BASE_PATH = '/PasswordVault/API';

/** Privilege Cloud tenant hosts: <subdomain>.privilegecloud.cyberark.cloud, or .com before Shared Services. */
const PRIVILEGE_CLOUD_HOST_SUFFIXES = [
  '.privilegecloud.cyberark.cloud',
  '.privilegecloud.cyberark.com',
] as const;

/** Identity tenant hosts, which issue the platform token: <tenant-id>.id.cyberark.cloud. */
const IDENTITY_HOST_SUFFIXES = ['.id.cyberark.cloud'] as const;

/**
 * Whether a URL is https on a subdomain of one of the hosts. Unparseable values pass here; the URL
 * schemas reject them.
 */
const isHttpsOnHost = (url: string, suffixes: readonly string[]): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' &&
      suffixes.some((suffix) => hostname.endsWith(suffix) && hostname.length > suffix.length)
    );
  } catch {
    return true;
  }
};

/** Whether a URL is an https Privilege Cloud tenant address, the only host that gets the access token. */
export const isSecureApiUrl = (url: string): boolean =>
  isHttpsOnHost(url, PRIVILEGE_CLOUD_HOST_SUFFIXES);

/** Whether a URL is an https identity tenant address, the only host that gets the client secret. */
export const isSecureTokenUrl = (url: string): boolean =>
  isHttpsOnHost(url, IDENTITY_HOST_SUFFIXES);

export const INSECURE_API_URL_MESSAGE =
  'The Privilege Cloud URL must be an https address on privilegecloud.cyberark.cloud or privilegecloud.cyberark.com, for example https://your-subdomain.privilegecloud.cyberark.cloud, because every request carries the access token.';

export const INSECURE_TOKEN_URL_MESSAGE =
  'The token URL must be an https address on id.cyberark.cloud, for example https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken, because the token request carries the client secret.';

export interface IdiraRequestOptions {
  method: Method;
  /** Path below /PasswordVault/API, starting with "/". */
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
  /** The call sends a password: its error leaves out Privilege Cloud's text, which may repeat it. */
  sendsSecret?: boolean;
}

/** `ErrorMessage` comes from the vault, `Message` from the services behind it, such as the CPM. */
interface IdiraErrorBody {
  ErrorMessage?: string;
  Message?: string;
}

/** Adds Privilege Cloud's own error text to a failed request and rethrows the same error. */
const withVendorMessage = (error: unknown): never => {
  if (isAxiosError<IdiraErrorBody>(error)) {
    const text = error.response?.data?.ErrorMessage ?? error.response?.data?.Message;
    if (text) {
      error.message = `${error.message}: ${text}`;
    }
  }
  throw error;
};

/** Sends one request to the Privilege Cloud API and returns the body as the API sent it. */
export const idiraRequest = async (
  ctx: ActionContext,
  { path, sendsSecret, ...request }: IdiraRequestOptions
): Promise<unknown> => {
  // Only the origin: users often paste the portal address, which ends in /PasswordVault.
  const { origin } = new URL(ctx.config?.apiUrl as string);
  try {
    const response = await ctx.client.request({
      ...request,
      url: `${origin}${API_BASE_PATH}${path}`,
      // A redirect would send the request, and a password in its body, to another address.
      maxRedirects: 0,
    });
    return response.data;
  } catch (error) {
    if (sendsSecret) {
      throw error;
    }
    return withVendorMessage(error);
  }
};

export const accountPath = (accountId: string, suffix = '') =>
  `/Accounts/${encodeURIComponent(accountId)}${suffix}`;
