/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** AI search for rules cannot do what was asked. `statusCode` is the HTTP status to answer. */
export class RuleAiSearchServiceUnavailableError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 503
  ) {
    super(message);
  }
}
