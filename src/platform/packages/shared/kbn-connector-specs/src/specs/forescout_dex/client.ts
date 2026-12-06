/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Builder, Parser } from 'xml2js';
import type { ActionContext } from '../../connector_spec';

export const HOSTS_PATH = '/fsapi/niCore/Hosts';
export const LISTS_PATH = '/fsapi/niCore/Lists';
export const HOSTS_API_VERSION = '2.0';
export const LISTS_API_VERSION = '2.0';
export const FSAPI_SUCCESS_CODE = 'FSAPI_OK';
const FSAPI_AUTHENTICATION_FAILED = 'FSAPI_AUTHENTICATION_FAILED';

export type ListTransaction = 'add_list_values' | 'delete_list_values';

export interface FsapiStatus {
  code: string;
  message: string;
}

interface FsapiResponse {
  FSAPI?: { STATUS?: { CODE?: unknown; MESSAGE?: unknown } };
}

const builder = new Builder({
  xmldec: { version: '1.0', encoding: 'UTF-8' },
  renderOpts: { pretty: false },
});

/** Builds an FSAPI request document; xml2js escapes every attribute and text value. */
export const buildFsapiRequest = (apiVersion: string, transaction: object): string =>
  builder.buildObject({
    FSAPI: { $: { TYPE: 'request', API_VERSION: apiVersion }, TRANSACTION: transaction },
  });

/** The Basic username DEX expects: the account user joined to the DEX account name. */
export const getBasicUsername = (username: string, accountName: string): string =>
  `${username}@${accountName.trim()}`;

const getBasicAuth = (ctx: ActionContext) => {
  const username = ctx.secrets?.username;
  const password = ctx.secrets?.password;
  const accountName = ctx.config?.accountName;
  if (typeof username !== 'string' || typeof password !== 'string') {
    throw new Error('Forescout DEX connector is missing the username or password.');
  }
  if (typeof accountName !== 'string' || accountName.trim() === '') {
    throw new Error('Forescout DEX connector is missing the account name.');
  }
  return { username: getBasicUsername(username, accountName), password };
};

const getBaseUrl = (ctx: ActionContext): string => {
  const url = ctx.config?.url;
  if (typeof url !== 'string' || url.trim() === '') {
    throw new Error('Forescout DEX connector is missing the Forescout URL.');
  }
  return url.trim().replace(/\/+$/, '');
};

const parseStatus = async (body: unknown): Promise<FsapiStatus | undefined> => {
  if (typeof body !== 'string') {
    return undefined;
  }
  try {
    const parsed: FsapiResponse = await new Parser({ explicitArray: false }).parseStringPromise(
      body
    );
    const status = parsed?.FSAPI?.STATUS;
    if (typeof status?.CODE !== 'string' || status.CODE === '') {
      return undefined;
    }
    return { code: status.CODE, message: typeof status.MESSAGE === 'string' ? status.MESSAGE : '' };
  } catch {
    return undefined;
  }
};

const credentialsRefusedMessage = (actionName: string) =>
  `${actionName}: Forescout refused the DEX credentials (${FSAPI_AUTHENTICATION_FAILED}). Check the username, password and account name, and that the Kibana address is on the DEX IP allowlist.`;

const failureMessage = (actionName: string, { code, message }: FsapiStatus) =>
  code === FSAPI_AUTHENTICATION_FAILED
    ? credentialsRefusedMessage(actionName)
    : `${actionName}: Forescout returned ${code}: ${message}`;

/**
 * Forescout answers a failed request with an HTTP error status (400 for bad request data, 401 for a
 * refused sign-in) and an FSAPI body. The platform error is kept, so its status reaches the caller,
 * with the Forescout code and message in place of the generic text.
 */
const getErrorResponseStatus = async (error: Error): Promise<FsapiStatus | undefined> => {
  const { response } = error as { response?: { data?: unknown } };
  return parseStatus(response?.data);
};

/**
 * Posts one FSAPI document and returns its status. Forescout can also report an error in the body
 * of an HTTP 200 answer, so anything but the success code fails, and an unreadable answer fails closed.
 */
export const postFsapi = async (
  ctx: ActionContext,
  actionName: string,
  path: string,
  document: string
): Promise<FsapiStatus> => {
  const response = await ctx.client
    .post<string>(`${getBaseUrl(ctx)}${path}`, document, {
      auth: getBasicAuth(ctx),
      headers: { 'Content-Type': 'application/xml' },
      responseType: 'text',
    })
    .catch(async (error: unknown) => {
      if (error instanceof Error) {
        const errorStatus = await getErrorResponseStatus(error);
        if (errorStatus) {
          error.message = failureMessage(actionName, errorStatus);
        }
      }
      throw error;
    });
  const status = await parseStatus(response.data);
  if (!status) {
    throw new Error(
      `${actionName}: Forescout returned a response the connector does not recognize. Check in the Forescout Console whether the change was made before you run the action again.`
    );
  }
  if (status.code !== FSAPI_SUCCESS_CODE) {
    throw new Error(failureMessage(actionName, status));
  }
  return status;
};

/** Builds a list transaction: every value goes to every named list. */
export const buildListRequest = (
  transaction: ListTransaction,
  lists: readonly string[],
  values: readonly string[]
): string =>
  buildFsapiRequest(LISTS_API_VERSION, {
    $: { TYPE: transaction },
    LISTS: { LIST: lists.map((name) => ({ $: { NAME: name }, VALUE: [...values] })) },
  });
