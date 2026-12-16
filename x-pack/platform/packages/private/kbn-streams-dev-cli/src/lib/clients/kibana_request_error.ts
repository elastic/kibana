/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Kibana errors are JSON with a `message`; fall back to the raw body for anything else. */
const describeErrorBody = (body: string): string => {
  try {
    const { message } = JSON.parse(body) as { message?: unknown };
    return typeof message === 'string' ? message : body;
  } catch {
    return body;
  }
};

/** A non-2xx answer from Kibana, keeping the status so callers can tell 404 from 503. */
export class KibanaRequestError extends Error {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly status: number,
    public readonly responseBody: string
  ) {
    super(`${method} ${path} answered ${status}: ${describeErrorBody(responseBody)}`);
    this.name = 'KibanaRequestError';
  }
}
