/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

export const FIREWALL_URL = 'https://fw.example.com:8443';
export const BAN_LIST_URL = `${FIREWALL_URL}/papi/v1/banned-ip-list/addresses`;

/** The body of a successful SNS API answer. */
export const envelope = (value: unknown) => ({ success: true, result: { value } });

/** An axios-shaped rejection, as a handler receives it. */
export const httpError = (status: number, data?: unknown, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
  });

export const mockCtx = (request: jest.Mock, config: Record<string, unknown> = {}): ActionContext =>
  ({
    client: { request },
    config: { apiUrl: FIREWALL_URL, ...config },
  }) as unknown as ActionContext;
