/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

export const ITOP_URL = 'https://itop.example.com';
export const API_URL = `${ITOP_URL}/webservices/rest.php`;

export const makeCtx = (request: jest.Mock, url = ITOP_URL): ActionContext =>
  ({ client: { request }, config: { url } }) as unknown as ActionContext;

/** A client whose only answer has this body. iTop sends it with HTTP 200, even for an error. */
export const answering = (data: unknown) => jest.fn().mockResolvedValue({ status: 200, data });

/** The operation in the form that iTop receives. */
export const sentOperation = (request: jest.Mock) => {
  const [{ data }] = request.mock.calls[0];
  return JSON.parse((data as URLSearchParams).get('json_data') ?? '');
};

/** An object as iTop returns it. */
export const itopObject = (
  itopClass: string,
  fields: { id: string } & Record<string, unknown>,
  message = ''
) => ({
  [`${itopClass}::${fields.id}`]: { code: 0, message, class: itopClass, key: fields.id, fields },
});

/** The answers of iTop when it finds nothing, and when it refuses the token. */
export const NOTHING_FOUND = { code: 0, message: 'Found: 0', objects: null };
export const INVALID_LOGIN = { code: 1, message: 'Error: Invalid login' };
