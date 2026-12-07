/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type GetAllIntegrationsResponse,
  type GetInstalledIntegrationsResponse,
  api_detection_engine_fleet_integrations_GET_ALL_INTEGRATIONS_URL as GET_ALL_INTEGRATIONS_URL,
  GET_INSTALLED_INTEGRATIONS_URL,
} from '@kbn/security-solution-detection-common';
import { KibanaServices } from '../../../common/lib/kibana';

import type {
  FetchAllIntegrationsArgs,
  FetchInstalledIntegrationsArgs,
  IFleetIntegrationsApiClient,
} from './api_client_interface';

export const fleetIntegrationsApi: IFleetIntegrationsApiClient = {
  fetchAllIntegrations: (args: FetchAllIntegrationsArgs): Promise<GetAllIntegrationsResponse> => {
    return http().fetch<GetAllIntegrationsResponse>(GET_ALL_INTEGRATIONS_URL, {
      method: 'GET',
      version: '1',
      signal: args.signal,
    });
  },

  fetchInstalledIntegrations: (
    args: FetchInstalledIntegrationsArgs
  ): Promise<GetInstalledIntegrationsResponse> => {
    const { packages, signal } = args;

    return http().fetch<GetInstalledIntegrationsResponse>(GET_INSTALLED_INTEGRATIONS_URL, {
      method: 'GET',
      version: '1',
      query: {
        packages: packages?.sort()?.join(','),
      },
      signal,
    });
  },
};

const http = () => KibanaServices.get().http;
