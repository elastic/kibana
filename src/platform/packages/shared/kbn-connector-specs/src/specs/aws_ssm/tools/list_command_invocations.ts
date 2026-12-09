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
import {
  commandIdSchema,
  instanceIdSchema,
  isInvocationFinished,
  nextTokenSchema,
  timestampSchema,
  toIsoDate,
  toNextToken,
} from './shared';

const MAX_RESULTS_MAX = 50;

// The statuses SSM's model accepts in a ListCommandInvocations Status filter.
const INVOCATION_STATUSES = [
  'Pending',
  'InProgress',
  'Delayed',
  'Success',
  'Cancelled',
  'Failed',
  'TimedOut',
] as const;

const ListCommandInvocationsInputSchema = lazySchema(() =>
  z.object({
    commandId: commandIdSchema()
      .optional()
      .describe(
        'Only return the nodes this command was sent to, by the commandId sendCommand or sendCommandToTargets returned.'
      ),
    instanceId: instanceIdSchema()
      .optional()
      .describe('Only return invocations on this node, e.g. i-0123456789abcdef0.'),
    status: z
      .enum(INVOCATION_STATUSES)
      .optional()
      .describe('Only return invocations in this status.'),
    invokedAfter: timestampSchema()
      .optional()
      .describe(
        'Only return invocations sent after this ISO 8601 time, e.g. 2026-11-01T00:00:00Z.'
      ),
    invokedBefore: timestampSchema()
      .optional()
      .describe('Only return invocations sent before this ISO 8601 time.'),
    maxResults: z
      .number()
      .int()
      .min(1)
      .max(MAX_RESULTS_MAX)
      .optional()
      .describe(`Maximum number of invocations to return (1-${MAX_RESULTS_MAX}).`),
    nextToken: nextTokenSchema(),
  })
);
type ListCommandInvocationsInput = z.infer<typeof ListCommandInvocationsInputSchema>;

const ListCommandInvocationsResponseSchema = lazySchema(() =>
  z.object({
    CommandInvocations: z
      .array(
        z.object({
          CommandId: z.string().optional(),
          InstanceId: z.string().optional(),
          InstanceName: z.string().optional(),
          DocumentName: z.string().optional(),
          RequestedDateTime: z.number().optional(),
          Status: z.string().optional(),
          StatusDetails: z.string().optional(),
        })
      )
      .optional(),
    NextToken: z.string().optional(),
  })
);

// Like ListCommands, ListCommandInvocations takes lowercase `key`/`value` filters with a single
// value each.
const toInvocationFilters = ({
  status,
  invokedAfter,
  invokedBefore,
}: ListCommandInvocationsInput): Array<{ key: string; value: string }> => [
  ...(status ? [{ key: 'Status', value: status }] : []),
  ...(invokedAfter ? [{ key: 'InvokedAfter', value: invokedAfter }] : []),
  ...(invokedBefore ? [{ key: 'InvokedBefore', value: invokedBefore }] : []),
];

export const listCommandInvocations: ActionDefinition<ListCommandInvocationsInput> = {
  isTool: true,
  scope: 'read',
  description:
    'List command invocations, one per node a command was sent to, with the node ID and host name, the document, the status (Pending, InProgress, Delayed, Success, Failed, TimedOut, Cancelled, Cancelling), whether it is finished, and when it was sent. Pass the commandId from sendCommand to see which nodes ran it and how each one ended, or an instanceId for the commands sent to a node. For a while after a command is sent by tag, listing it by commandId alone can return nothing, even once listCommands reports nodes for it. In that case, no node matched only when listCommands reports status Success and targetCount 0; otherwise wait and list again. Filter by status, invokedAfter or invokedBefore. Pass nextToken from the response as nextToken to fetch the next page; a page can hold fewer invocations than maxResults while more follow, so keep paging until nextToken is null. Use getCommandInvocation for the output and exit code on a node.',
  input: ListCommandInvocationsInputSchema,
  handler: async (ctx, input: ListCommandInvocationsInput) => {
    const { commandId, instanceId, maxResults, nextToken } = input;
    const filters = toInvocationFilters(input);
    const data = await callSsmApi({
      ctx,
      operation: 'ListCommandInvocations',
      body: {
        CommandId: commandId,
        InstanceId: instanceId,
        Filters: filters.length > 0 ? filters : undefined,
        MaxResults: maxResults,
        NextToken: nextToken || undefined,
      },
    });
    const { CommandInvocations = [], NextToken } = ListCommandInvocationsResponseSchema.parse(data);
    return {
      invocations: CommandInvocations.map(
        ({
          CommandId,
          InstanceId,
          InstanceName,
          DocumentName,
          RequestedDateTime,
          Status,
          StatusDetails,
        }) => ({
          commandId: CommandId,
          instanceId: InstanceId,
          instanceName: InstanceName,
          documentName: DocumentName,
          status: Status,
          isFinished: isInvocationFinished(Status),
          statusDetails: StatusDetails,
          requestedDateTime: toIsoDate(RequestedDateTime),
        })
      ),
      nextToken: toNextToken(NextToken),
    };
  },
};
