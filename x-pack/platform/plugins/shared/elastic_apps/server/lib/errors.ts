/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RelayRequestError } from '@kbn/actions-plugin/server';
import { StatusError } from './status_error';

/**
 * Thrown when an Elastic app is not configured or available on this deployment.
 * Extends `StatusError` so `createServerRoute` maps it to a 400 response.
 */
export class AppUnavailableError extends StatusError {
  constructor(message: string) {
    super(message, 400);
    this.name = 'AppUnavailableError';
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof RelayRequestError) {
    return error.relayMessage ?? error.message;
  }
  if (error instanceof Error && error.cause instanceof Error) {
    return `${error.message} cause: ${error.cause.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}
