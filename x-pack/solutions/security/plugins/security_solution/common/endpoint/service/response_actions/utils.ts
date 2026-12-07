/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type endpoint_service_response_actions_constants_ConsoleResponseActionCommands as ConsoleResponseActionCommands,
  endpoint_service_response_actions_constants_RESPONSE_CONSOLE_ACTION_COMMANDS_TO_REQUIRED_AUTHZ as RESPONSE_CONSOLE_ACTION_COMMANDS_TO_REQUIRED_AUTHZ,
  type EndpointPrivileges,
} from '@kbn/security-solution-endpoint-common';

export const getRbacControl = ({
  commandName,
  privileges,
}: {
  commandName: ConsoleResponseActionCommands;
  privileges: EndpointPrivileges;
}): boolean => {
  return Boolean(privileges[RESPONSE_CONSOLE_ACTION_COMMANDS_TO_REQUIRED_AUTHZ[commandName]]);
};
