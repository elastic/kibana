/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ActionDefinition } from '../../connector_spec';

export const ITOP_URL = 'https://itop.example.com';
export const API_URL = `${ITOP_URL}/webservices/rest.php`;

export const makeCtx = (request: jest.Mock, url = ITOP_URL): ActionContext =>
  ({ client: { request }, config: { url } }) as unknown as ActionContext;

/** Calls an action after parsing its input, the way the executor does. */
export const run = async (
  action: ActionDefinition,
  request: jest.Mock,
  input: unknown
): Promise<unknown> => action.handler(makeCtx(request), action.input.parse(input));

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

/** What iTop answers, still with HTTP 200, when it refuses a change. */
export const VENDOR_REFUSALS = [
  INVALID_LOGIN,
  { code: 100, message: 'Error: Invalid object Incident::99999' },
  {
    code: 100,
    message: "Invalid stimulus: 'ev_resolve' on the object I-000006 in state 'new'",
    objects: null,
  },
  {
    code: 100,
    message: 'Missing mandatory attribute(s) for applying the stimulus: request_type.',
    objects: null,
  },
];
