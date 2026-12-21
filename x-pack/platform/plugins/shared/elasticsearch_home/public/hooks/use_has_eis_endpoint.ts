/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { useQuery } from '@kbn/react-query';
import { useHomeServices } from '../context';

interface HasEisEndpoint {
  hasEisEndpoint: boolean;
  isLoading: boolean;
}

/** Whether an Elastic Inference Service endpoint is available. */
export const useHasEisEndpoint = (): HasEisEndpoint => {
  const { http } = useHomeServices();

  const { data: inferenceEndpoints = [], isLoading } = useQuery({
    queryKey: ['elasticsearchHomeInferenceEndpoints'],
    queryFn: () =>
      http.get<estypes.InferenceInferenceEndpointInfo[]>(
        '/internal/data_visualizer/inference_endpoints',
        { version: '1' }
      ),
    retry: false,
  });

  return {
    hasEisEndpoint: inferenceEndpoints.some(({ service }) => service === 'elastic'),
    isLoading,
  };
};
