/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface QueryLogId {
  index: string;
  id: string;
}

export const encodeQueryLogId = ({ index, id }: QueryLogId): string =>
  Buffer.from(JSON.stringify([index, id])).toString('base64url');

/** Accept only canonical row tokens; the index is a filter, never a search target. */
export const decodeQueryLogId = (token: string): QueryLogId | undefined => {
  try {
    const pair = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const [index, id] = pair;
    if (
      typeof index !== 'string' ||
      !index ||
      Buffer.byteLength(index) > 255 ||
      typeof id !== 'string' ||
      !id ||
      Buffer.byteLength(id) > 512
    )
      return;
    const key = { index, id };
    return encodeQueryLogId(key) === token ? key : undefined;
  } catch {
    return undefined;
  }
};
