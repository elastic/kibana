/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { ConnectorTokenRequest } from '@kbn/connector-specs';
import type { Logger } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { request } from './axios_utils';

export const createConnectorTokenRequest =
  (
    configurationUtilities: ActionsConfigurationUtilities,
    logger: Logger,
    signal?: AbortSignal
  ): ConnectorTokenRequest =>
  async (url, form) => {
    const { status, data } = await request({
      axios: axios.create(),
      url,
      method: 'post',
      data: form.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      configurationUtilities,
      logger,
      signal,
      // A redirect must never replay the signed assertion to another URL.
      maxRedirects: 0,
      validateStatus: () => true,
    });

    return { status, data };
  };
