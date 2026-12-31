/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RecordedCall } from './recording_client';

const SECRET = /kbnsecret[a-zA-Z0-9_]*q/;

const SECRET_VALUE = /^kbnsecret[a-zA-Z0-9_]*q$/;

/** Whether a request carries a secret anywhere, a form body included. */
export const carriesSecret = (call: RecordedCall): boolean => {
  const { data } = call;
  // JSON.stringify gives `{}` for URLSearchParams.
  const body = data instanceof URLSearchParams ? data.toString() : JSON.stringify(data ?? null);
  return SECRET.test(JSON.stringify({ ...call, data: body }));
};

export interface AuthRewrite {
  readonly type: 'api_key_query' | 'api_key_header';
  readonly defaults: { readonly paramNames: string[] } | { readonly headerField: string };
}

/**
 * A secret a handler sends as is, in a query parameter or a header, is what the api_key_query or
 * api_key_header auth type sends; the handler's own auth becomes that auth type. Returns the auth
 * type and the call without the secret, or undefined when the secret is sent any other way.
 */
export const withoutSecretAuth = (
  call: RecordedCall
): { auth: AuthRewrite; call: RecordedCall } | undefined => {
  const url = new URL(call.url);
  const params: Record<string, unknown> = {
    ...Object.fromEntries(url.searchParams),
    ...(call.params ?? {}),
  };
  const headers = call.headers ?? {};
  const queryNames = Object.keys(params).filter((name) => SECRET_VALUE.test(String(params[name])));
  const headerNames = Object.keys(headers).filter((name) =>
    SECRET_VALUE.test(String(headers[name]))
  );
  if (
    queryNames.length + headerNames.length === 0 ||
    (queryNames.length > 0 && headerNames.length > 0) ||
    headerNames.length > 1
  ) {
    return undefined;
  }
  queryNames.forEach((name) => url.searchParams.delete(name));
  const stripped: RecordedCall = {
    ...call,
    url: url.toString(),
    params:
      call.params &&
      Object.fromEntries(
        Object.entries(call.params).filter(([name]) => !queryNames.includes(name))
      ),
    headers:
      call.headers &&
      Object.fromEntries(
        Object.entries(call.headers).filter(([name]) => !headerNames.includes(name))
      ),
  };
  if (carriesSecret(stripped)) {
    return undefined;
  }
  const auth: AuthRewrite =
    queryNames.length > 0
      ? { type: 'api_key_query', defaults: { paramNames: queryNames.sort() } }
      : { type: 'api_key_header', defaults: { headerField: headerNames[0] } };
  return { auth, call: stripped };
};
