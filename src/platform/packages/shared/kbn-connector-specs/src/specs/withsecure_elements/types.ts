/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const INCIDENT_STATUSES = [
  'new',
  'acknowledged',
  'inProgress',
  'monitoring',
  'closed',
  'waitingForCustomer',
] as const;

const RISK_LEVELS = ['info', 'low', 'medium', 'high', 'severe'] as const;

const SETTABLE_RESOLUTIONS = [
  'unconfirmed',
  'incident',
  'falsePositive',
  'securityTest',
  'acceptedRisk',
  'acceptedBehavior',
  'inconclusive',
] as const;

// merged, autoUnconfirmed and autoFalsePositive are set by a merge or by an automatic rule, and
// WithSecure advises incident in place of confirmed. An incident can also come back with
// autoAcceptedBehavior, but WithSecure does not list it among the values of the filter.
const RESOLUTIONS = [
  ...SETTABLE_RESOLUTIONS,
  'merged',
  'autoUnconfirmed',
  'autoFalsePositive',
  'confirmed',
] as const;

const UPDATE_TYPES = [
  'capabilityNeeds',
  'categories',
  'closeElevationMessage',
  'comment',
  'detection',
  'elevateIncidentMessage',
  'elevationMessage',
  'merge',
  'patch',
  'responseAction',
  'risk',
  'threatInvestigationResult',
  'threatValidationResult',
] as const;

const DEVICE_TYPES = ['computer', 'connector', 'mobile'] as const;
const DEVICE_STATES = ['active', 'blocked', 'inactive'] as const;
const PROTECTION_STATUSES = ['isolated', 'inactive', 'critical', 'warning', 'allOk'] as const;
const OPERATING_SYSTEMS = ['windows', 'mac', 'linux', 'mac_or_linux'] as const;

const RESPONSE_ACTION_STATES = [
  'created',
  'initializing',
  'sending',
  'running',
  'canceling',
  'finished',
] as const;
const RESPONSE_ACTION_RESULTS = ['succeeded', 'failed', 'timeout', 'cancelled'] as const;

// The limit of WithSecure. It documents none for listIncidentUpdates.
const MAX_ANCHOR_LENGTH = 512;
const MAX_PROCESSES = 6;

// These bounds are ours: WithSecure documents none. They are above a realistic value.
const MAX_INCIDENT_COMMENT_LENGTH = 10_000;
const MAX_PROCESS_NAME_LENGTH = 255;
const MAX_PROCESS_PATH_LENGTH = 4096;

const uuid = (description: string) =>
  z
    .guid({ message: 'Use a UUID, for example 2c902c73-e2a6-40fd-9532-257ee102e1c1.' })
    .max(36)
    .describe(description);

const incidentId = () => uuid('ID of the incident: incidentId in listIncidents.');
const deviceId = () =>
  uuid('ID of the device, not its name: id in listDevices, or deviceId in listDetections.');
const organizationFilter = () =>
  uuid(
    'ID of the organization: organizationId of an incident, or company.id of a device. Without it, WithSecure uses the organization of the API client. Give it when the API client belongs to a partner.'
  ).optional();
const companyId = () =>
  uuid(
    'ID of the company of the device: company.id in listDevices, or organizationId of its incident.'
  );

// A YAML block ends with a line break. WithSecure looks for the exact name, so the text is trimmed,
// and a text that is empty after that is refused.
const text = (max: number) => z.string().trim().min(1, { message: 'Give some text.' }).max(max);

const date = (description: string) =>
  z.iso
    .datetime({
      offset: true,
      message: 'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.',
    })
    .max(40)
    .describe(`${description} ISO 8601 with a time zone, for example 2026-01-31T09:00:00Z.`)
    .optional();

// Agent Builder shows an agent the description of each top-level input, not the values it accepts,
// so the first sentence of the descriptions lists them.
const oneOf = <const T extends readonly [string, ...string[]]>(
  description: string,
  values: T,
  hint = ''
) => z.enum(values).describe(`${description}: ${values.join(', ')}.${hint}`);
const anyOf = <const T extends readonly [string, ...string[]]>(description: string, values: T) =>
  z
    .array(z.enum(values))
    .min(1)
    .max(values.length)
    .describe(`${description}: ${values.join(', ')}.`)
    .optional();

const page = (max: number, defaultLimit: number, hint = '') => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(defaultLimit)
    .describe(`Number of items to return, 1 to ${max} (default ${defaultLimit}).${hint}`),
  anchor: text(MAX_ANCHOR_LENGTH)
    .describe('nextAnchor of the previous page, to read the next one. Keep the same filters.')
    .optional(),
});

export const ListIncidentsInputSchema = lazySchema(() =>
  z
    .object({
      incidentId: incidentId().optional(),
      organizationId: organizationFilter(),
      status: anyOf('Keep any of these statuses', INCIDENT_STATUSES),
      riskLevel: anyOf('Keep any of these risk levels', RISK_LEVELS),
      resolution: anyOf('Keep any of these resolutions', RESOLUTIONS),
      createdAfter: date(
        'Keep incidents created at or after this time. Do not combine it with updatedAfter or updatedBefore.'
      ),
      createdBefore: date(
        'Keep incidents created before this time. Do not combine it with updatedAfter or updatedBefore.'
      ),
      updatedAfter: date(
        'Keep incidents updated at or after this time. Do not combine it with createdAfter or createdBefore.'
      ),
      updatedBefore: date(
        'Keep incidents updated before this time. Do not combine it with createdAfter or createdBefore.'
      ),
      archived: z
        .boolean()
        .describe(
          'Whether to include archived incidents. Default false when incidentId is not given.'
        )
        .optional(),
      order: oneOf('Sort order (WithSecure uses desc by default)', ['asc', 'desc']).optional(),
      ...page(50, 20),
    })
    .strict()
    .refine(
      ({ createdAfter, createdBefore, updatedAfter, updatedBefore }) =>
        !(createdAfter || createdBefore) || !(updatedAfter || updatedBefore),
      { message: 'Search by creation date or by update date, not both.' }
    )
);
export type ListIncidentsInput = z.infer<typeof ListIncidentsInputSchema>;

export const ListDetectionsInputSchema = lazySchema(() =>
  z
    .object({
      incidentId: incidentId(),
      organizationId: organizationFilter(),
      ...page(100, 20),
    })
    .strict()
);
export type ListDetectionsInput = z.infer<typeof ListDetectionsInputSchema>;

export const ListIncidentUpdatesInputSchema = lazySchema(() =>
  z
    .object({
      incidentId: incidentId(),
      organizationId: organizationFilter(),
      type: oneOf('Keep the updates of this type', UPDATE_TYPES).optional(),
      ...page(100, 50),
    })
    .strict()
);
export type ListIncidentUpdatesInput = z.infer<typeof ListIncidentUpdatesInputSchema>;

export const UpdateIncidentStatusInputSchema = lazySchema(() =>
  z
    .object({
      incidentId: incidentId(),
      status: oneOf('New status of the incident', INCIDENT_STATUSES),
      resolution: oneOf(
        'Resolution of the incident',
        SETTABLE_RESOLUTIONS,
        ' Required with the status closed, refused with any other status.'
      ).optional(),
    })
    .strict()
    .refine(({ status, resolution }) => status !== 'closed' || resolution !== undefined, {
      message: 'Give a resolution to close the incident.',
      path: ['resolution'],
    })
    .refine(({ status, resolution }) => status === 'closed' || resolution === undefined, {
      message: 'Give a resolution only with the status closed.',
      path: ['resolution'],
    })
);
export type UpdateIncidentStatusInput = z.infer<typeof UpdateIncidentStatusInputSchema>;

export const AddIncidentCommentInputSchema = lazySchema(() =>
  z
    .object({
      incidentId: incidentId(),
      comment: text(MAX_INCIDENT_COMMENT_LENGTH).describe('Text of the comment.'),
    })
    .strict()
);
export type AddIncidentCommentInput = z.infer<typeof AddIncidentCommentInputSchema>;

export const ListDevicesInputSchema = lazySchema(() =>
  z
    .object({
      deviceId: uuid(
        'ID of the device: deviceId in listDetections. WithSecure then ignores every other filter.'
      ).optional(),
      organizationId: organizationFilter(),
      name: text(255).describe('Exact name of the device.').optional(),
      type: oneOf('Keep the devices of this type', DEVICE_TYPES).optional(),
      state: oneOf(
        'Keep the devices in this state',
        DEVICE_STATES,
        ' Without it, WithSecure returns active devices only.'
      ).optional(),
      online: z
        .boolean()
        .describe('Keep the devices that are online (true) or offline (false).')
        .optional(),
      protectionStatusOverview: oneOf(
        'Keep the devices with this protection status',
        PROTECTION_STATUSES
      ).optional(),
      publicIpAddress: text(45).describe('Public IP address of the device.').optional(),
      serialNumber: text(128).describe('Exact serial number of the device.').optional(),
      label: text(255).describe('Keep the devices that have this label.').optional(),
      ...page(200, 20, ' Use a lower limit when the response is too large.'),
    })
    .strict()
);
export type ListDevicesInput = z.infer<typeof ListDevicesInputSchema>;

export const DeviceInputSchema = lazySchema(() => z.object({ deviceId: deviceId() }).strict());
export type DeviceInput = z.infer<typeof DeviceInputSchema>;

export const IsolateDeviceInputSchema = lazySchema(() =>
  z
    .object({
      deviceId: deviceId(),
      message: text(512).describe('Message to show to the user of the device.').optional(),
    })
    .strict()
);
export type IsolateDeviceInput = z.infer<typeof IsolateDeviceInputSchema>;

export const PROCESS_LISTS = ['processPaths', 'processIds', 'processNames'] as const;

const processList = <T extends z.ZodType>(item: T, description: string) =>
  z
    .array(item)
    .min(1)
    .max(MAX_PROCESSES)
    .describe(`${description} Give exactly one of processPaths, processIds and processNames.`)
    .optional();

const endsWithExe = (name: string) => /\.exe$/i.test(name);

export const TerminateProcessInputSchema = lazySchema(() =>
  z
    .object({
      organizationId: companyId(),
      deviceId: deviceId(),
      os: oneOf('Operating system of the device', OPERATING_SYSTEMS),
      processPaths: processList(
        text(MAX_PROCESS_PATH_LENGTH).describe('Full path of the executable.'),
        'Full paths of 1 to 6 executables, as exePath in listDetections gives them. On macOS and Linux, the case counts.'
      ),
      processIds: processList(
        z.number().int().min(0).describe('Process ID (PID).'),
        '1 to 6 process IDs (PID). The device can have given the ID to another process since the detection.'
      ),
      processNames: processList(
        text(MAX_PROCESS_NAME_LENGTH).describe('Name of the process.'),
        '1 to 6 process names. On Windows, leave out .exe, for example notepad. On macOS and Linux, the case counts and the extension is part of the name.'
      ),
      comment: text(1000).describe('Comment to keep with the response action.').optional(),
    })
    .strict()
    .refine((input) => PROCESS_LISTS.filter((name) => input[name]).length === 1, {
      message: 'Give exactly one of processPaths, processIds and processNames.',
    })
    .refine(({ os, processNames }) => os !== 'windows' || !processNames?.some(endsWithExe), {
      message: 'On Windows, leave .exe out of the process name.',
      path: ['processNames'],
    })
);
export type TerminateProcessInput = z.infer<typeof TerminateProcessInputSchema>;

export const ListResponseActionsInputSchema = lazySchema(() =>
  z
    .object({
      organizationId: companyId(),
      actionId: uuid('ID of the response action: id in the result of terminateProcess.').optional(),
      deviceId: deviceId().optional(),
      state: oneOf('Keep the response actions in this state', RESPONSE_ACTION_STATES).optional(),
      result: oneOf(
        'Keep the response actions with this result',
        RESPONSE_ACTION_RESULTS
      ).optional(),
      ...page(100, 10),
    })
    .strict()
);
export type ListResponseActionsInput = z.infer<typeof ListResponseActionsInputSchema>;
