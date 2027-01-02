/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

const MAX_MESSAGE_LENGTH = 500;

interface ProfileProblem {
  field?: string;
  errorMessage?: string;
}

/**
 * The forms of a Keycloak error. `field` with `errorMessage`, or a list of them in `errors`, names the
 * profile attributes that Keycloak refuses.
 */
interface KeycloakErrorBody extends ProfileProblem {
  error?: string;
  error_description?: string;
  errors?: ProfileProblem[];
}

const describeProblem = (problem?: ProfileProblem): string | undefined =>
  problem?.field ? `${problem.field}: ${problem.errorMessage}` : problem?.errorMessage;

const keycloakMessage = (data?: KeycloakErrorBody): string | undefined => {
  const problems = Array.isArray(data?.errors) ? data.errors : [data];
  const text =
    data?.error_description ||
    problems.map(describeProblem).filter(Boolean).join(', ') ||
    data?.error;
  // A proxy can answer with an error of another form.
  return typeof text === 'string' ? text.slice(0, MAX_MESSAGE_LENGTH) : undefined;
};

export interface KeycloakRequest {
  method: 'GET' | 'PUT' | 'POST' | 'DELETE';
  /** Path below the configured realm, for example `/users`. */
  path: string;
  params?: Record<string, string | string[] | number | boolean | undefined>;
  data?: unknown;
}

/** Sends one request to the admin API of the configured realm. */
export const keycloakRequest = async <T = unknown>(
  ctx: ActionContext,
  { method, path, params, data }: KeycloakRequest
): Promise<T> => {
  const { url, realm } = ctx.config as { url: string; realm: string };
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `${url.replace(/\/+$/, '')}/admin/realms/${encodeURIComponent(realm)}${path}`,
      params,
      // Keycloak reads type=A&type=B. It ignores type[]=A, the default form, and returns every type.
      paramsSerializer: { indexes: null },
      data,
      // A redirect followed to a sign-in page would answer 200, and a read would return this page.
      maxRedirects: 0,
      // Keycloak confirms a change with 204 and no body. A page that answers 200 in its place, such as
      // the sign-in page of a proxy, must not look like a success.
      ...(method === 'GET' ? {} : { validateStatus: (status: number) => status === 204 }),
    });
    return response.data;
  } catch (error) {
    if (isAxiosError(error)) {
      const message = keycloakMessage(error.response?.data);
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};
