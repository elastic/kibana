/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { memo, useMemo } from 'react';

import type { ResponseActionGetFileRequestBody } from '@kbn/security-solution-endpoint-common';
import { useSendGetFileRequest } from '../../../hooks/response_actions/use_send_get_file_request';
import { useConsoleActionSubmitter } from '../hooks/use_console_action_submitter';
import type { ActionRequestComponentProps } from '../types';

export const GetFileActionResult = memo<
  ActionRequestComponentProps<{
    path: string[];
    export: string;
  }>
>(({ command, setStore, store, status, setStatus, ResultComponent }) => {
  const actionCreator = useSendGetFileRequest();

  const actionRequestBody = useMemo<undefined | ResponseActionGetFileRequestBody>(() => {
    const { agentType, endpointId } = command.commandDefinition?.meta ?? {};
    const { path, comment, export: exportArg } = command.args.args;
    // `force` is a bare boolean flag; it is only ever defined for the `endpoint` agent type
    const force = command.args.hasArg('force');
    // `export` (a storage provider id) is only ever defined for the `endpoint` agent type
    const exportId = exportArg?.[0];

    return endpointId
      ? {
          agent_type: agentType,
          endpoint_ids: [endpointId],
          comment: comment?.[0],
          parameters: {
            // A single `--path` is sent as `path`. Multiple `--path` arguments (which are only
            // allowed for the Endpoint agent type) are sent as `paths`
            ...(path.length > 1 ? { paths: path } : { path: path[0] }),
            ...(force ? { force: true } : {}),
            ...(exportId ? { export: exportId } : {}),
          },
        }
      : undefined;
  }, [command.args, command.commandDefinition?.meta]);

  return useConsoleActionSubmitter<ResponseActionGetFileRequestBody>({
    ResultComponent,
    setStore,
    store,
    status,
    setStatus,
    actionCreator,
    actionRequestBody,
    dataTestSubj: 'getFile',
  }).result;
});
GetFileActionResult.displayName = 'GetFileActionResult';
