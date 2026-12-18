/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosError } from 'axios';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';

export const httpResponseUserErrorCodes = [
  401, 402, 403, 404, 407, 409, 412, 413, 417, 422, 423, 429, 451,
];

/**
 * Gateway errors returned by the external system (or a proxy in front of it) when the remote
 * service can't be reached, i.e. a down or hibernated instance. Kept apart from
 * `httpResponseUserErrorCodes` since they only make sense for requests to external systems.
 */
export const httpResponseUpstreamUserErrorCodes = [502];

/**
 * Categorizes errored actions HTTP requests against external systems, creating user errors based
 * on the status code of the response and any overrides provided.
 */
export const createAndThrowUserError = <T = unknown, D = unknown>(error: AxiosError<T, D>) => {
  const statusCode = error.response?.status;
  if (statusCode != null) {
    if (
      httpResponseUserErrorCodes.includes(Number(statusCode)) ||
      httpResponseUpstreamUserErrorCodes.includes(Number(statusCode))
    ) {
      throw createTaskRunError(error, TaskErrorSource.USER);
    }
  }
};
