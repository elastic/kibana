/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation } from '@kbn/react-query';

import type {
  TaskManagerUnavailableResponse,
  api_entity_analytics_risk_engine_engine_configure_saved_object_route_gen_ConfigureRiskEngineSavedObjectRequestBody as ConfigureRiskEngineSavedObjectRequestBody,
  api_entity_analytics_risk_engine_engine_configure_saved_object_route_gen_ConfigureRiskEngineSavedObjectResponse as ConfigureRiskEngineSavedObjectResponse,
} from '@kbn/security-solution-entity-analytics-common';
import { useEntityAnalyticsRoutes } from '../api';

interface ConfigureRiskEngineParams {
  includeClosedAlerts: boolean;
  range: { start: string; end: string };
  enableResetToZero: boolean;
  filters?: ConfigureRiskEngineSavedObjectRequestBody['filters'];
}

export const useConfigureSORiskEngineMutation = (
  options?: UseMutationOptions<
    ConfigureRiskEngineSavedObjectResponse,
    { body: ConfigureRiskEngineSavedObjectResponse | TaskManagerUnavailableResponse },
    ConfigureRiskEngineParams
  >
) => {
  const { updateSavedObjectConfiguration } = useEntityAnalyticsRoutes();

  return useMutation<
    ConfigureRiskEngineSavedObjectResponse,
    { body: ConfigureRiskEngineSavedObjectResponse | TaskManagerUnavailableResponse },
    ConfigureRiskEngineParams
  >(async (params: ConfigureRiskEngineParams) => {
    await updateSavedObjectConfiguration({
      exclude_alert_statuses: params.includeClosedAlerts ? [] : ['closed'],
      range: params.range,
      enable_reset_to_zero: params.enableResetToZero,
      filters: params.filters,
    });
    return { risk_engine_saved_object_configured: true };
  }, options);
};
