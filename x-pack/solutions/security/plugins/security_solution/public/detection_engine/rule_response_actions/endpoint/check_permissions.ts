/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESPONSE_ACTION_API_COMMAND_TO_CONSOLE_COMMAND_MAP } from '../../../../common/endpoint/service/response_actions/constants';
import { getRbacControl } from '../../../../common/endpoint/service/response_actions/utils';
import { useUserPrivileges } from '../../../common/components/user_privileges';

const isKnownCommand = (
  command: string
): command is keyof typeof RESPONSE_ACTION_API_COMMAND_TO_CONSOLE_COMMAND_MAP =>
  Object.hasOwn(RESPONSE_ACTION_API_COMMAND_TO_CONSOLE_COMMAND_MAP, command);

// returns true if the user does not have the required privileges to execute the endpoint command, false if they do or no command is selected yet. A command that is not known is treated as not permitted.
export const useCheckEndpointPermissions = (command: string): boolean => {
  const endpointPrivileges = useUserPrivileges().endpointPrivileges;

  if (!command) return false;
  if (!isKnownCommand(command)) return true;

  return !getRbacControl({
    commandName: RESPONSE_ACTION_API_COMMAND_TO_CONSOLE_COMMAND_MAP[command],
    privileges: endpointPrivileges,
  });
};
