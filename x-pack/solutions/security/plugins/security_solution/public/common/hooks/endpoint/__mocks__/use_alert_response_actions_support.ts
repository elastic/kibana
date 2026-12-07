/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  endpoint_service_response_actions_constants_RESPONSE_ACTION_API_COMMANDS_NAMES as RESPONSE_ACTION_API_COMMANDS_NAMES,
  endpoint_service_response_actions_constants_RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS as RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS,
} from '@kbn/security-solution-endpoint-common';
import type { AlertResponseActionsSupport } from '../use_alert_response_actions_support';

const useAlertResponseActionsSupportMock = (): AlertResponseActionsSupport => {
  return {
    isSupported: true,
    unsupportedReason: undefined,
    isAlert: true,
    details: {
      agentId: '123',
      agentType: 'endpoint',
      agentIdField: RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS.endpoint[0],
      hostName: 'host-a',
      platform: 'linux',
      agentSupport: RESPONSE_ACTION_API_COMMANDS_NAMES.reduce<
        AlertResponseActionsSupport['details']['agentSupport']
      >(
        (acc, responseActionName) => {
          acc[responseActionName] = true;
          return acc;
        },
        {} as AlertResponseActionsSupport['details']['agentSupport']
      ),
    },
  };
};

export { useAlertResponseActionsSupportMock as useAlertResponseActionsSupport };
