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
 * Runs Fleet setup only when the last setup run on the Kibana instance didn't complete.
 */
export const sendSetupIfNeeded = async (): Promise<
  SendRequestResponse<PostFleetSetupResponse, RequestError>
> => {
  // The status route doesn't exist when agents are disabled: fall back to running setup
  const { data: statusData } = await sendGetFleetStatus();
  const setup = statusData?.setup;
  if (setup?.status === 'completed') {
    return {
      data: { isInitialized: true, nonFatalErrors: setup.non_fatal_errors },
      error: null,
    };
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
