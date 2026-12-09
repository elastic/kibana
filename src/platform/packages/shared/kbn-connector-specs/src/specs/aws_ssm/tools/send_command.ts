/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionDefinition } from '../../../connector_spec';
import { callSsmApi } from '../aws_ssm_api';
import { commandDocumentShape, toCommandDocumentBody } from './command_document';
import { COMMAND_INSTANCE_IDS_MAX, instanceIdSchema, toIsoDate } from './shared';

const SendCommandInputSchema = lazySchema(() =>
  z.object({
    instanceIds: z
      .array(instanceIdSchema())
      .min(1)
      .max(COMMAND_INSTANCE_IDS_MAX)
      .describe(
        `The managed nodes to run the command on (1-${COMMAND_INSTANCE_IDS_MAX}), by EC2 instance ID (e.g. i-0123456789abcdef0) or hybrid managed node ID (e.g. mi-0123456789abcdef0). Find them with describeInstanceInformation.`
      ),
    ...commandDocumentShape(),
  })
);
type SendCommandInput = z.infer<typeof SendCommandInputSchema>;

const SendCommandResponseSchema = lazySchema(() =>
  z.object({
    Command: z
      .object({
        CommandId: z.string().optional(),
        DocumentName: z.string().optional(),
        InstanceIds: z.array(z.string()).optional(),
        RequestedDateTime: z.number().optional(),
        Status: z.string().optional(),
      })
      .optional(),
  })
);

export const sendCommand: ActionDefinition<SendCommandInput> = {
  // Agent Builder only labels `destroy` actions for the agent and never asks the user to confirm,
  // so the IAM policy on the connector's credentials is the only guard on what this runs.
  isTool: true,
  scope: 'destroy',
  description:
    'Run an SSM document, typically shell commands, on up to 50 managed nodes. Use "AWS-RunShellScript" with parameters { "commands": [...] } for Linux and macOS, or "AWS-RunPowerShellScript" for Windows; get the instance IDs from describeInstanceInformation and check the nodes are Online first. Returns immediately with a commandId and status Pending: the command runs asynchronously, so call getCommandInvocation with the commandId and each instance ID to read the result. The commands run with the privileges of SSM Agent on the node (root or SYSTEM).',
  input: SendCommandInputSchema,
  handler: async (ctx, { instanceIds, ...commandDocument }: SendCommandInput) => {
    const data = await callSsmApi({
      ctx,
      operation: 'SendCommand',
      body: { InstanceIds: instanceIds, ...toCommandDocumentBody(commandDocument) },
    });
    const { Command = {} } = SendCommandResponseSchema.parse(data);
    const { CommandId, DocumentName, InstanceIds, Status, RequestedDateTime } = Command;
    return {
      commandId: CommandId,
      documentName: DocumentName,
      instanceIds: InstanceIds,
      status: Status,
      requestedDateTime: toIsoDate(RequestedDateTime),
    };
  },
};
