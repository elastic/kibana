/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { IKibanaResponse, KibanaResponseFactory } from '@kbn/core/server';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';

export const PRIVILEGE_MONITORING_ENGINE_RETIRED_ERROR = i18n.translate(
  'xpack.securitySolution.api.privilegeMonitoring.engineRetired',
  {
    defaultMessage:
      'The privilege monitoring engine has been retired, so this API no longer does anything. Use Watchlists instead.',
  }
);

/**
 * The legacy engine routes that need the privilege monitoring task answer with this instead of
 * failing with a server error, now that the task is no longer registered. 410 Gone: the request
 * is valid, but the engine it asks for has been retired.
 */
export const engineRetiredResponse = (response: KibanaResponseFactory): IKibanaResponse =>
  buildSiemResponse(response).error({
    statusCode: 410,
    body: PRIVILEGE_MONITORING_ENGINE_RETIRED_ERROR,
  });
