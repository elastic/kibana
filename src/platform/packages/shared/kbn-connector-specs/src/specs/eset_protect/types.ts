/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const FUNCTIONALITY_STATUSES = [
  'DEVICE_FUNCTIONALITY_STATUS_OK',
  'DEVICE_FUNCTIONALITY_STATUS_ATTENTION_RECOMMENDED',
  'DEVICE_FUNCTIONALITY_STATUS_ATTENTION_REQUIRED',
] as const;

const MAX_PAGE_SIZE = 1000;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_TOKEN_LENGTH = 128;
const MAX_EXPRESSION_LENGTH = 100;

// These bounds are ours: ESET documents none. They keep the address of a search to a reasonable
// size, and are above a realistic use for a task.
const MAX_FILTER_VALUES = 50;
const MAX_FILTER_VALUE_LENGTH = 255;
const MAX_DEVICES_PER_TASK = 100;
const MAX_TASK_DESCRIPTION_LENGTH = 1000;

// guid and not uuid: ESET does not promise the version digits of RFC 9562.
const uuid = (description: string) =>
  z
    .guid({ message: 'Use a UUID, for example 123e4567-e89b-12d3-a456-426614174000.' })
    .max(36)
    .describe(description);

// A YAML block ends with a line break. ESET compares the whole value, so the text is trimmed. It
// reads an empty text as no filter, so a blank one is refused.
const text = (max: number) => z.string().trim().min(1, { message: 'Give some text.' }).max(max);

const pending = () => ({
  responseId: uuid(
    'Only to read a result that was pending: responseId of the earlier answer, within 10 minutes. Keep every other input the same.'
  ).optional(),
});

const page = () => ({
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe(
      `Number of items to return, 1 to ${MAX_PAGE_SIZE} (default ${DEFAULT_PAGE_SIZE}). Use a lower pageSize when the response is too large.`
    ),
  pageToken: text(MAX_PAGE_TOKEN_LENGTH)
    .describe('nextPageToken of the previous page, to read the next one. Keep the same filters.')
    .optional(),
  ...pending(),
});

const deviceUuid = () =>
  uuid(
    'UUID of the device, not its name: uuid in searchDevices, deviceUuid in affectedAssets of getIncident, or host.id in an ESET PROTECT detection in Elastic.'
  );
const incidentUuid = () => uuid('UUID of the incident: uuid in listIncidents.');

const nameFilter = (description: string) =>
  z
    .array(text(MAX_FILTER_VALUE_LENGTH).describe('Exact value.'))
    .min(1)
    .max(MAX_FILTER_VALUES)
    .describe(`${description}, 1 to ${MAX_FILTER_VALUES} exact values. No wildcard.`)
    .optional();

export const SearchDevicesInputSchema = lazySchema(() =>
  z
    .object({
      displayNames: nameFilter('Names of the devices in ESET PROTECT'),
      systemHostnames: nameFilter('Host names that the operating systems report'),
      primaryLocalIpAddresses: nameFilter('Primary local IPv4 or IPv6 addresses'),
      // Agent Builder shows an agent the description of an input, not the values it accepts.
      functionalityStatus: z
        .enum(FUNCTIONALITY_STATUSES)
        .describe(`Keep the devices with this status: ${FUNCTIONALITY_STATUSES.join(', ')}.`)
        .optional(),
      ...page(),
    })
    .strict()
);
export type SearchDevicesInput = z.infer<typeof SearchDevicesInputSchema>;

export const DeviceInputSchema = lazySchema(() =>
  z.object({ deviceUuid: deviceUuid(), ...pending() }).strict()
);
export type DeviceInput = z.infer<typeof DeviceInputSchema>;

/** The input of a list without a filter. */
export const PageInputSchema = lazySchema(() => z.object(page()).strict());
export type PageInput = z.infer<typeof PageInputSchema>;

const expireTime = (description: string) =>
  z.iso
    .datetime({
      offset: true,
      message: 'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.',
    })
    .max(40)
    .describe(
      `${description} In the future, in ISO 8601 with a time zone, for example 2026-01-31T09:00:00Z.`
    );

const taskDevices = () =>
  z
    .array(deviceUuid())
    .min(1)
    .max(MAX_DEVICES_PER_TASK)
    .describe(
      `UUIDs of 1 to ${MAX_DEVICES_PER_TASK} devices, not their names: uuid in searchDevices, or host.id in an ESET PROTECT detection in Elastic.`
    );

// ESET keeps one task template for each different description, so the default is always the same.
const taskDescription = () =>
  z
    .string()
    .max(MAX_TASK_DESCRIPTION_LENGTH)
    .default('')
    .describe(
      'Description of the task in ESET PROTECT. Empty by default. Each different text adds a task template in ESET PROTECT.'
    );

export const IsolateDevicesInputSchema = lazySchema(() =>
  z
    .object({
      deviceUuids: taskDevices(),
      expireTime: expireTime(
        'Last moment when the isolation can start: a device that has not received the task by then is not isolated. It does not end an isolation. Choose a time close to now, for example in a few hours.'
      ),
      description: taskDescription(),
      ...pending(),
    })
    .strict()
);
export type IsolateDevicesInput = z.infer<typeof IsolateDevicesInputSchema>;

/** The input of a task that can wait for an offline device: the end of an isolation, or a scan. */
export const DeviceTaskInputSchema = lazySchema(() =>
  z
    .object({
      deviceUuids: taskDevices(),
      expireTime: expireTime(
        'After this time, a device that has not received the task no longer runs it. Without it, the task waits for the device.'
      ).optional(),
      description: taskDescription(),
      ...pending(),
    })
    .strict()
);
export type DeviceTaskInput = z.infer<typeof DeviceTaskInputSchema>;

export const ListTaskRunsInputSchema = lazySchema(() =>
  z
    .object({
      taskUuid: uuid(
        'UUID of the task: task.uuid in the result of isolateDevices, endDeviceIsolation or scanDevices.'
      ),
      deviceUuid: deviceUuid().optional(),
      listOnlyLastRuns: z
        .boolean()
        .describe('Whether to return only the latest run of each device.')
        .optional(),
      ...page(),
    })
    .strict()
);
export type ListTaskRunsInput = z.infer<typeof ListTaskRunsInputSchema>;

export const BlockHashInputSchema = lazySchema(() =>
  z
    .object({
      hash: z
        .string()
        .max(64)
        .regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/i, {
          message: 'Use a SHA-1 (40 characters) or SHA-256 (64 characters) hash in hexadecimal.',
        })
        .describe('SHA-1 or SHA-256 hash of the executable file, in hexadecimal.'),
      deviceUuid: uuid(
        'UUID of the only device where the file is blocked: uuid in searchDevices. Give exactly one of deviceUuid and deviceGroupUuid.'
      ).optional(),
      deviceGroupUuid: uuid(
        'UUID of the device group where the file is blocked: uuid in listDeviceGroups. The group All holds every device. Give exactly one of deviceUuid and deviceGroupUuid.'
      ).optional(),
      ...pending(),
    })
    .strict()
    .refine((input) => !input.deviceUuid !== !input.deviceGroupUuid, {
      message: 'Give exactly one of deviceUuid and deviceGroupUuid.',
    })
);
export type BlockHashInput = z.infer<typeof BlockHashInputSchema>;

export const UnblockHashInputSchema = lazySchema(() =>
  z
    .object({
      executableUuid: uuid(
        'UUID of the blocked file, not its hash: executable.uuid in the result of blockHash, or uuid in listBlockedHashes.'
      ),
      ...pending(),
    })
    .strict()
);
export type UnblockHashInput = z.infer<typeof UnblockHashInputSchema>;

export const ListIncidentsInputSchema = lazySchema(() =>
  z
    .object({
      filter: text(MAX_EXPRESSION_LENGTH)
        .describe(
          'Filter expression of at most 100 characters, on create_time, update_time, display_name, assignee_uuid, device_uuids, severity, status or tags. Examples: incident.create_time >= timestamp("2024-10-01T12:41:39+00:00"), displayName.contains("abc"), incident.status == INCIDENT_STATUS_OPEN. For status and severity, use only == or in. Statuses: INCIDENT_STATUS_OPEN, INCIDENT_STATUS_IN_PROGRESS, INCIDENT_STATUS_WAITING_FOR_INPUT, INCIDENT_STATUS_CLOSED. Severities: INCIDENT_SEVERITY_LEVEL_LOW, INCIDENT_SEVERITY_LEVEL_MEDIUM, INCIDENT_SEVERITY_LEVEL_HIGH.'
        )
        .optional(),
      orderBy: text(MAX_EXPRESSION_LENGTH)
        .describe(
          'Fields to sort by, separated by commas, such as create_time, update_time, display_name, severity or status. Add desc for a descending order, for example create_time desc.'
        )
        .optional(),
      ...page(),
    })
    .strict()
);
export type ListIncidentsInput = z.infer<typeof ListIncidentsInputSchema>;

export const IncidentInputSchema = lazySchema(() =>
  z.object({ incidentUuid: incidentUuid(), ...pending() }).strict()
);
export type IncidentInput = z.infer<typeof IncidentInputSchema>;

export const ListIncidentIndicatorsInputSchema = lazySchema(() =>
  z.object({ incidentUuid: incidentUuid(), ...page() }).strict()
);
export type ListIncidentIndicatorsInput = z.infer<typeof ListIncidentIndicatorsInputSchema>;
