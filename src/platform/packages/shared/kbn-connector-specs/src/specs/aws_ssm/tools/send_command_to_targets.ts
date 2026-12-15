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
import { toIsoDate } from './shared';

// SendCommand takes at most 5 targets with 50 values each.
const TARGETS_MAX = 5;
const TARGET_VALUES_MAX = 50;
const TAG_KEY_MAX_LENGTH = 128;
const TAG_VALUE_MAX_LENGTH = 256;
// The patterns SSM's model gives MaxConcurrency and MaxErrors: a count or a percentage.
const MAX_CONCURRENCY_PATTERN = /^([1-9][0-9]*|[1-9][0-9]%|[1-9]%|100%)$/;
const MAX_ERRORS_PATTERN = /^([1-9][0-9]*|[0]|[1-9][0-9]%|[0-9]%|100%)$/;
// The characters SSM's model allows in a target key, which is sent as tag:<key>.
const TAG_KEY_PATTERN = /^[\p{L}\p{Z}\p{N}_.:/=\-@]*$/u;
const RATE_CONTROL_MAX_LENGTH = 7;
// The largest count that fits in RATE_CONTROL_MAX_LENGTH characters.
const RATE_CONTROL_COUNT_MAX = 9_999_999;

// YAML reads an unquoted count as a number, so a count is accepted as either a number or a string.
const toRateControl = (value: number | string | undefined): string | undefined => value?.toString();

const SendCommandToTargetsInputSchema = lazySchema(() =>
  z.object({
    tags: z
      .array(
        z.object({
          key: z
            .string()
            .min(1)
            .max(TAG_KEY_MAX_LENGTH)
            .regex(TAG_KEY_PATTERN)
            .describe('Tag key, e.g. Environment.'),
          values: z
            .array(z.string().min(1).max(TAG_VALUE_MAX_LENGTH))
            .min(1)
            .max(TARGET_VALUES_MAX)
            .describe('Tag values to match; a node matches when its tag has any of them.'),
        })
      )
      .min(1)
      .max(TARGETS_MAX)
      .describe(
        `The tags of the managed nodes to run the command on (1-${TARGETS_MAX}); a node must have every one of them. Preview the nodes they match with describeInstanceInformation and the same tags.`
      ),
    maxConcurrency: z
      .union([
        z.number().int().min(1).max(RATE_CONTROL_COUNT_MAX),
        z
          .string()
          .max(RATE_CONTROL_MAX_LENGTH)
          .regex(
            MAX_CONCURRENCY_PATTERN,
            'Must be a number such as 10, or a percentage such as 10%.'
          ),
      ])
      .optional()
      .describe(
        'How many nodes may run the command at the same time, as a number such as 10 or a percentage of the matched nodes such as 10%. Defaults to 50.'
      ),
    maxErrors: z
      .union([
        z.number().int().min(0).max(RATE_CONTROL_COUNT_MAX),
        z
          .string()
          .max(RATE_CONTROL_MAX_LENGTH)
          .regex(MAX_ERRORS_PATTERN, 'Must be a number such as 0, or a percentage such as 10%.'),
      ])
      .optional()
      .describe(
        'How many nodes may fail before the command is no longer sent to the others, as a number such as 5 or a percentage such as 10%. Defaults to 0: after the first failure no more nodes receive it. Nodes already running it are not cancelled and finish.'
      ),
    ...commandDocumentShape(),
  })
);
type SendCommandToTargetsInput = z.infer<typeof SendCommandToTargetsInputSchema>;

const SendCommandToTargetsResponseSchema = lazySchema(() =>
  z.object({
    Command: z
      .object({
        CommandId: z.string().optional(),
        DocumentName: z.string().optional(),
        MaxConcurrency: z.string().optional(),
        MaxErrors: z.string().optional(),
        RequestedDateTime: z.number().optional(),
        Status: z.string().optional(),
      })
      .optional(),
  })
);

export const sendCommandToTargets: ActionDefinition<SendCommandToTargetsInput> = {
  // A tag can match the whole fleet, and Agent Builder doesn't enforce a confirmation before a
  // `destroy` connector tool runs, so only workflows can call this.
  isTool: false,
  scope: 'destroy',
  description:
    'Run an SSM document, typically shell commands, on every managed node that has the given tags, which can be thousands of nodes. Use "AWS-RunShellScript" with parameters { "commands": [...] } for Linux and macOS, or "AWS-RunPowerShellScript" for Windows. Limit how fast it spreads with maxConcurrency and how many failures it tolerates with maxErrors. Returns immediately with a commandId and status Pending: AWS finds the matching nodes and runs the command asynchronously, so call listCommandInvocations with the commandId to see which nodes it reached and how each one ended, and getCommandInvocation for the output on a node. For a while after sending, listCommandInvocations can return no invocations, even once listCommands reports nodes for the command. No node matched the tags only when listCommands reports the command with status Success and targetCount 0, which is not an error; otherwise wait and list again. The commands run with the privileges of SSM Agent on the node (root or SYSTEM).',
  input: SendCommandToTargetsInputSchema,
  handler: async (
    ctx,
    { tags, maxConcurrency, maxErrors, ...commandDocument }: SendCommandToTargetsInput
  ) => {
    const data = await callSsmApi({
      ctx,
      operation: 'SendCommand',
      body: {
        Targets: tags.map(({ key, values }) => ({ Key: `tag:${key}`, Values: values })),
        MaxConcurrency: toRateControl(maxConcurrency),
        MaxErrors: toRateControl(maxErrors),
        ...toCommandDocumentBody(commandDocument),
      },
    });
    const { Command = {} } = SendCommandToTargetsResponseSchema.parse(data);
    const { CommandId, DocumentName, MaxConcurrency, MaxErrors, Status, RequestedDateTime } =
      Command;
    return {
      commandId: CommandId,
      documentName: DocumentName,
      maxConcurrency: MaxConcurrency,
      maxErrors: MaxErrors,
      status: Status,
      requestedDateTime: toIsoDate(RequestedDateTime),
    };
  },
};
