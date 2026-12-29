/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { sendCommand, targetPath } from './client';
import {
  AcknowledgeInputSchema,
  AddCommentInputSchema,
  CancelDowntimeInputSchema,
  ScheduleDowntimeInputSchema,
  SubmitResultInputSchema,
  TargetInputSchema,
} from './types';
import type {
  AcknowledgeInput,
  AddCommentInput,
  CancelDowntimeInput,
  ScheduleDowntimeInput,
  SubmitResultInput,
  TargetInput,
} from './types';

const STATUS_CODES: Record<SubmitResultInput['status'], number> = {
  UP: 0,
  DOWN: 1,
  OK: 0,
  WARNING: 1,
  CRITICAL: 2,
  UNKNOWN: 3,
};

/** Centreon takes this key for a host, and refuses it for a service. */
const servicesOption = ({ serviceId, withServices }: TargetInput & { withServices: boolean }) =>
  serviceId === null ? { with_services: withServices } : {};

export const writeActions: ConnectorSpec['actions'] = {
  acknowledge: {
    isTool: true,
    scope: 'destroy',
    description:
      'Acknowledge the problem of one Centreon host or service, which stops its notifications until it recovers, or until its status changes when sticky is false. Replaces an earlier acknowledgement. Call it only when the user or your instructions ask for it. Centreon ignores it without an error when the host is UP or the service is OK. With withServices, services in trouble are acknowledged even when the host is UP. The response only means that Centreon received the command: check acknowledged with getResource about 20 seconds later.',
    input: AcknowledgeInputSchema,
    handler: async (ctx, input: AcknowledgeInput) =>
      sendCommand(ctx, {
        method: 'POST',
        path: `/monitoring${targetPath(input)}/acknowledgements`,
        // Centreon requires every key.
        data: {
          comment: input.comment,
          is_notify_contacts: input.notifyContacts,
          // Kept when the monitoring engine restarts.
          is_persistent_comment: true,
          is_sticky: input.sticky,
          ...servicesOption(input),
        },
      }),
  },

  removeAcknowledgement: {
    isTool: true,
    scope: 'destroy',
    description:
      'Remove the acknowledgement of one Centreon host or service, so that its notifications start again. For a host, the acknowledgements of its services stay. Call it only when the user or your instructions ask for it, and when getResource shows the acknowledgement: a call made too early fails and leaves it in place. The response only means that Centreon received the command: check acknowledged with getResource about 20 seconds later.',
    input: TargetInputSchema,
    handler: async (ctx, input: TargetInput) =>
      sendCommand(ctx, {
        method: 'DELETE',
        path: `/monitoring${targetPath(input)}/acknowledgements`,
      }),
  },

  scheduleDowntime: {
    isTool: true,
    scope: 'write',
    description:
      'Schedule a downtime on one Centreon host or service, which stops its notifications between two dates. Each call adds a downtime, and withServices adds one for each service. The response has no ID and only means that Centreon received the command: check with listDowntimes about 20 seconds later. After a timeout or an error, do this check before you try again, even if the error message says to retry or not to use another sub-action: the downtime may have been added.',
    input: ScheduleDowntimeInputSchema,
    handler: async (ctx, input: ScheduleDowntimeInput) =>
      sendCommand(ctx, {
        method: 'POST',
        path: `/monitoring${targetPath(input)}/downtimes`,
        data: {
          start_time: input.startTime,
          end_time: input.endTime,
          is_fixed: true,
          // In seconds. Centreon requires it, even for a downtime that its two dates define.
          duration: (Date.parse(input.endTime) - Date.parse(input.startTime)) / 1000,
          comment: input.comment,
          ...servicesOption(input),
        },
      }),
  },

  cancelDowntime: {
    isTool: true,
    scope: 'destroy',
    description:
      'Cancel one planned or running Centreon downtime. The downtimes of a host and of its services are separate: cancel each one by its own ID. Call it only when the user or your instructions ask for it. The response only means that Centreon received the command: check with listDowntimes about 20 seconds later that it is gone.',
    input: CancelDowntimeInputSchema,
    handler: async (ctx, { downtimeId }: CancelDowntimeInput) =>
      sendCommand(ctx, { method: 'DELETE', path: `/monitoring/downtimes/${downtimeId}` }),
  },

  runCheck: {
    isTool: true,
    scope: 'write',
    description:
      'Ask Centreon to run the regular check of one host or service now. Centreon ignores it without an error when active checks are off, see active_checks in getResource, and runs it only during the check period. The response only means that Centreon received the command: if last_check has not changed in getResource about 20 seconds later, the check has not finished yet, or Centreon ignored it.',
    input: TargetInputSchema,
    handler: async (ctx, input: TargetInput) =>
      sendCommand(ctx, {
        method: 'POST',
        path: `/monitoring${targetPath(input)}/check`,
        // A forced check would also run where active checks are off, and replace the result that
        // another tool submitted.
        data: { is_forced: false },
      }),
  },

  addComment: {
    isTool: true,
    scope: 'write',
    description:
      'Add a comment to one Centreon host or service, visible to everyone who can see it. Each call adds a comment. The response does not mean that the comment is stored: Centreon gives no error for an unknown ID and drops the comment. Check with getTimeline about 20 seconds later. After a timeout or an error, do this check before you try again, even if the error message says to retry or not to use another sub-action: the comment may have been added.',
    input: AddCommentInputSchema,
    handler: async (ctx, { hostId, serviceId, comment }: AddCommentInput) =>
      sendCommand(ctx, {
        method: 'POST',
        path: '/monitoring/resources/comments',
        data: {
          resources: [
            {
              ...(serviceId === null
                ? { type: 'host', id: hostId, parent: null }
                : { type: 'service', id: serviceId, parent: { id: hostId } }),
              comment,
              // The date of the call.
              date: null,
            },
          ],
        },
      }),
  },

  submitResult: {
    // It replaces the state of a host or a service, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Set the status and output of one Centreon host or service that accepts passive checks, until its next result. Centreon ignores it without an error when passive checks are off, see passive_checks in getResource. Leave a few seconds between two results for the same resource, because Centreon can apply them in the wrong order. The response only means that Centreon received the command: check with getResource about 20 seconds later.',
    input: SubmitResultInputSchema,
    handler: async (ctx, input: SubmitResultInput) =>
      sendCommand(ctx, {
        method: 'POST',
        path: `/monitoring${targetPath(input)}/submit`,
        data: {
          status: STATUS_CODES[input.status],
          output: input.output,
          // Centreon 24.10 and 25.10 need the key even without a value.
          performance_data: input.performanceData ?? null,
        },
      }),
  },
};
