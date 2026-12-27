/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escape } from 'lodash';
import type { ActionContext } from '../../connector_spec';
import { DEFAULT_LIMIT } from './types';
import type { ItopConfig } from './types';

const API_PATH = '/webservices/rest.php';
// The first version with pages.
const API_VERSION = '1.4';

interface ItopObject {
  class: string;
  fields: Record<string, unknown>;
}

interface ItopAnswer {
  code: number;
  message: string;
  /** Missing or null when iTop found or changed nothing. */
  objects?: Record<string, ItopObject> | null;
  relations?: unknown;
}

/** An object with its real class, such as Server for a FunctionalCI. Its `fields` include the ID. */
export const toItems = (objects: ItopAnswer['objects']) =>
  Object.values(objects ?? {}).map(({ class: itopClass, fields }) => ({
    class: itopClass,
    ...fields,
  }));

/** Sends one operation of the iTop REST/JSON API, as the form that iTop asks for. */
export const itopRequest = async (
  ctx: ActionContext,
  operation: { operation: string } & Record<string, unknown>
): Promise<ItopAnswer> => {
  const { url } = ctx.config as ItopConfig;
  const { data } = await ctx.client.request<ItopAnswer>({
    method: 'POST',
    // The path of the configured address is kept: iTop can be served from a folder.
    url: `${url.replace(/\/+$/, '')}${API_PATH}`,
    params: { version: API_VERSION },
    data: new URLSearchParams({ json_data: JSON.stringify(operation) }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  // iTop answers its errors with HTTP 200, and a portal or a proxy can answer 200 too.
  if (data?.code === undefined) {
    throw new Error(
      'iTop did not return an API response. Check that the configured URL points at iTop and not at a portal or a proxy.'
    );
  }
  if (data.code !== 0) {
    throw new Error(`iTop refused the request (code ${data.code}): ${data.message}`);
  }
  return data;
};

interface ReadOperation {
  class: string;
  /** An ID, or an OQL query whose values went through `quote` or `contains`. */
  key: string;
  output_fields: string;
}

/** One page of the objects that a query finds, and how many it finds in all. */
export const searchObjects = async (
  ctx: ActionContext,
  read: ReadOperation,
  { limit = DEFAULT_LIMIT, page = 1 }: { limit?: number; page?: number }
) => {
  const { message, objects } = await itopRequest(ctx, {
    operation: 'core/get',
    ...read,
    limit: String(limit),
    page: String(page),
  });
  // The message reads `Found: 9`, in every language.
  return { total: Number(message.replace('Found: ', '')), items: toItems(objects) };
};

export const notFoundError = (name: string, id: string) =>
  new Error(`iTop found no ${name} with ID ${id}, or the account has no right to see it.`);

/** Reads one object by its ID. `name` is what the error calls it. */
export const getObject = async (ctx: ActionContext, read: ReadOperation, name: string) => {
  const { objects } = await itopRequest(ctx, { operation: 'core/get', ...read });
  const [item] = toItems(objects);
  if (!item) {
    throw notFoundError(name, read.key);
  }
  return item;
};

/** A value as an OQL string. iTop reads a backslash as the start of an escaped character. */
export const quote = (value: string): string => `'${value.replace(/[\\']/g, '\\$&')}'`;

/** The OQL pattern of a text that contains the value, whose own wildcards are plain characters. */
export const contains = (value: string): string => quote(`%${value.replace(/[\\%_]/g, '\\$&')}%`);

/** Plain text as HTML. iTop cuts a text at the first tag it does not know, without an error. */
export const toHtml = (value: string): string => escape(value).replace(/\r\n|\r|\n/g, '<br>');

/** Plain text as iTop saves it in a description, where it escapes these three characters only. */
export const toSavedText = (value: string): string =>
  value.replace(/[&<>]/g, (character) => escape(character));
