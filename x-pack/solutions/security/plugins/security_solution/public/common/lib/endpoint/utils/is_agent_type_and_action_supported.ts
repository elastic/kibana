/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  endpoint_service_response_actions_constants_ResponseActionAgentType as ResponseActionAgentType,
  endpoint_service_response_actions_constants_ResponseActionsApiCommandNames as ResponseActionsApiCommandNames,
  endpoint_service_response_actions_constants_ResponseActionType as ResponseActionType,
} from '@kbn/security-solution-endpoint-common';
import { isActionSupportedByAgentType } from '../../../../../common/endpoint/service/response_actions/is_response_action_supported';
import { ExperimentalFeaturesService } from '../../../experimental_features_service';

/**
 * Checks if a given Agent type is supported (aka: is feature flag enabled) and optionally
 * also checks if a given response action is implemented for that agent type.
 */
export const isAgentTypeAndActionSupported = (
  agentType: ResponseActionAgentType,
  actionName?: ResponseActionsApiCommandNames,
  actionType: ResponseActionType = 'manual'
): boolean => {
  const features = ExperimentalFeaturesService.get();
  const isSentinelOneRunScriptEnabled = features.responseActionsSentinelOneRunScriptEnabled;

  const isAgentTypeSupported =
    agentType === 'endpoint' ||
    agentType === 'sentinel_one' ||
    agentType === 'crowdstrike' ||
    agentType === 'microsoft_defender_endpoint';

  let isActionNameSupported: boolean =
    !actionName || isActionSupportedByAgentType(agentType, actionName, actionType);

  // if response action is supported, then do specific response action FF checks
  if (isAgentTypeSupported && isActionNameSupported && actionName) {
    switch (agentType) {
      case 'sentinel_one':
        if (actionName === 'runscript' && !isSentinelOneRunScriptEnabled) {
          isActionNameSupported = false;
        }
        break;

      case 'crowdstrike':
        // Placeholder for future individual response actions FF checks
        break;
    }
  }

  return Boolean(isAgentTypeSupported && isActionNameSupported);
};
