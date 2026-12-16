/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { SendRequestResponse } from '@kbn/es-ui-shared-plugin/public';

import { setupRouteService, fleetSetupRouteService } from '../../services';

import type { GetFleetStatusResponse, PostFleetSetupResponse } from '../../types';
import { API_VERSIONS } from '../../../common/constants';

import type { RequestError } from './use_request';
import { sendRequest, sendRequestForRq } from './use_request';

export const sendSetup = () => {
  return sendRequest<PostFleetSetupResponse>({
    path: setupRouteService.getSetupPath(),
    method: 'post',
    version: API_VERSIONS.public.v1,
  });
};

export const sendGetFleetStatus = () => {
  return sendRequest<GetFleetStatusResponse>({
    path: fleetSetupRouteService.getFleetSetupPath(),
    method: 'get',
    version: API_VERSIONS.public.v1,
  });
};

/**
 * Returns whether Fleet setup must run: unless the last setup run on the Kibana instance
 * completed without non-fatal errors. Non-fatal errors can be temporary, so they're retried.
 */
export const isFleetSetupNeeded = (fleetStatus?: GetFleetStatusResponse | null): boolean => {
  const setup = fleetStatus?.setup;
  return !(setup?.status === 'completed' && setup.non_fatal_errors.length === 0);
};

/**
 * Runs Fleet setup only when the last setup run on the Kibana instance needs to be retried.
 */
export const sendSetupIfNeeded = async (): Promise<
  SendRequestResponse<PostFleetSetupResponse, RequestError>
> => {
  // The status route doesn't exist when agents are disabled: fall back to running setup
  const { data: statusData } = await sendGetFleetStatus();
  if (!isFleetSetupNeeded(statusData)) {
    return { data: { isInitialized: true, nonFatalErrors: [] }, error: null };
  }
  return sendSetup();
};

export const useGetFleetStatusQuery = () => {
  return useQuery<GetFleetStatusResponse, RequestError>(['fleetStatus'], () =>
    sendRequestForRq<GetFleetStatusResponse>({
      path: fleetSetupRouteService.getFleetSetupPath(),
      method: 'get',
      version: API_VERSIONS.public.v1,
    })
  );
};

export const sendPostFleetSetup = ({ forceRecreate }: { forceRecreate: boolean }) => {
  return sendRequest({
    method: 'post',
    path: fleetSetupRouteService.postFleetSetupPath(),
    version: API_VERSIONS.public.v1,
    body: {
      forceRecreate,
    },
  });
};
