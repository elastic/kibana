/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const hasStringBody = (arg: unknown): arg is { body: string } =>
  typeof arg === 'object' && arg !== null && 'body' in arg && typeof arg.body === 'string';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Parsed JSON body of a mocked `http.post` or `http.put` call. The HTTP mocks are typed for the
 * overload that takes only an options object, but the code under test calls `(path, options)`, so
 * the call arguments are searched for the options object that carries the body.
 */
export const parseRequestBody = (call: readonly unknown[] | undefined): Record<string, unknown> => {
  const options = call?.find(hasStringBody);
  if (options === undefined) {
    throw new Error('Expected the request to have a string body');
  }
  const body: unknown = JSON.parse(options.body);
  if (!isRecord(body)) {
    throw new Error('Expected the request body to be a JSON object');
  }
  return body;
};
