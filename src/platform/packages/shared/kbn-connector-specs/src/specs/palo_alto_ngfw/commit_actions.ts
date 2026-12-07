/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  getPanosConfig,
  jobIdOf,
  membersXml,
  panosRequest,
  showJob,
  writeResult,
  xmlEscape,
} from './client';
import { CommitInputSchema, JobStatusInputSchema, PushToDeviceGroupInputSchema } from './job_types';
import type { CommitInput, JobStatusInput, PushToDeviceGroupInput } from './job_types';

const descriptionXml = (description?: string): string =>
  description ? `<description>${xmlEscape(description)}</description>` : '';

/** The answer of a job start: the job id, or none when the device had nothing to do. */
const jobStart = (response: Awaited<ReturnType<typeof panosRequest>>) => ({
  ...writeResult(response),
  jobId: jobIdOf(response) ?? null,
});

export const commitActions: ConnectorSpec['actions'] = {
  commit: {
    isTool: false,
    scope: 'destroy',
    description:
      "Commit the candidate configuration (asynchronous: returns jobId; poll commitStatus). Commits ALL pending changes unless admins limits it to those administrators' changes. On a firewall this enforces; on Panorama pushToDeviceGroup then enforces. No pending changes: jobId null and the device message.",
    input: CommitInputSchema,
    handler: async (ctx, input: CommitInput) => {
      const partial = input.admins?.length
        ? `<partial>${membersXml('admin', input.admins)}</partial>`
        : '';
      const response = await panosRequest(ctx, {
        action: 'commit',
        query: partial ? { type: 'commit', action: 'partial' } : { type: 'commit' },
        form: {
          cmd: `<commit>${
            input.force ? '<force/>' : ''
          }${partial}${descriptionXml(input.description)}</commit>`,
        },
      });
      return jobStart(response);
    },
  },

  commitStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Get the status of a commit job by jobId (one read per call). job.status is ACT or PEND while running and FIN when done; job.result is OK or FAIL; job.details.line[] holds the messages.',
    input: JobStatusInputSchema,
    handler: async (ctx, input: JobStatusInput) => showJob(ctx, 'commitStatus', input.jobId),
  },

  pushToDeviceGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Panorama only: push the committed configuration of a device group to its managed firewalls (asynchronous: returns jobId; poll pushStatus). Enforces on every firewall of the group unless serials limits it.',
    input: PushToDeviceGroupInputSchema,
    handler: async (ctx, input: PushToDeviceGroupInput) => {
      const config = getPanosConfig(ctx);
      if (config.connectionMode !== 'panorama') {
        throw new Error(
          'pushToDeviceGroup is available on Panorama connections only; no request was sent.'
        );
      }
      const deviceGroup = input.deviceGroup ?? config.deviceGroup;
      if (!deviceGroup) {
        throw new Error(
          'pushToDeviceGroup needs deviceGroup: the connection has no device group; no request was sent.'
        );
      }
      const devices = input.serials?.length
        ? `<devices>${input.serials
            .map((serial) => `<entry name="${xmlEscape(serial)}"/>`)
            .join('')}</devices>`
        : '';
      const includeTemplate = input.includeTemplate ?? config.template !== undefined;
      const cmd =
        '<commit-all><shared-policy><device-group>' +
        `<entry name="${xmlEscape(deviceGroup)}">${devices}</entry></device-group>` +
        `<include-template>${includeTemplate ? 'yes' : 'no'}</include-template>` +
        (input.validateOnly ? '<validate-only>yes</validate-only>' : '') +
        descriptionXml(input.description) +
        '</shared-policy></commit-all>';
      const response = await panosRequest(ctx, {
        action: 'pushToDeviceGroup',
        query: { type: 'commit', action: 'all' },
        form: { cmd },
      });
      return jobStart(response);
    },
  },

  pushStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Panorama only: get the status of a push (pushToDeviceGroup) job by jobId (one read per call). job.status ACT or PEND while running, FIN when done; job.result OK or FAIL; job.devices and job.details hold per-firewall results.',
    input: JobStatusInputSchema,
    handler: async (ctx, input: JobStatusInput) => {
      if (getPanosConfig(ctx).connectionMode !== 'panorama') {
        throw new Error(
          'pushStatus is available on Panorama connections only; no request was sent. Use commitStatus for a firewall job.'
        );
      }
      return showJob(ctx, 'pushStatus', input.jobId);
    },
  },
};
