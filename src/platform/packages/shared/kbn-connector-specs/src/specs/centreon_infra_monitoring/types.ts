/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import { UISchemas } from '../../connector_spec';

// The limits of the columns where Centreon stores names, addresses, and acknowledgements.
const MAX_NAME_LENGTH = 255;
const MAX_ACKNOWLEDGEMENT_LENGTH = 255;
const MAX_ID = 2_147_483_647;
// These limits are ours. Centreon cuts longer texts at about 8,100 characters, names included.
const MAX_TEXT_LENGTH = 4_000;
const MAX_PERFORMANCE_DATA_LENGTH = 2_000;
const MAX_HOST_GROUPS = 20;
const MAX_LIMIT = 100;
const MAX_PAGE = 10_000;
const DEFAULT_LIMIT = 20;

const HTTPS_PATTERN = /^https:\/\//i;
// Read in the value itself: `search` and `hash` are empty for a lone `?` or `#`.
const QUERY_OR_FRAGMENT_PATTERN = /[?#]/;

const isCentreonAddress = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  const hasCredentials = username !== '' || password !== '';
  return HTTPS_PATTERN.test(value) && !hasCredentials && !QUERY_OR_FRAGMENT_PATTERN.test(value);
};

export const CentreonConfigSchema = lazySchema(() =>
  z
    .object({
      url: UISchemas.url('https://centreon.example.com/centreon')
        .max(2048)
        .refine(isCentreonAddress, {
          message: i18n.translate(
            'connectorSpecs.centreonInfraMonitoring.config.url.invalidErrorMessage',
            {
              defaultMessage:
                'Enter the https address of Centreon, without credentials, a query string, or a fragment.',
            }
          ),
        })
        .describe('The https address of Centreon, with its folder')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.centreonInfraMonitoring.config.url.label', {
            defaultMessage: 'Centreon URL',
          }),
          helpText: i18n.translate('connectorSpecs.centreonInfraMonitoring.config.url.helpText', {
            defaultMessage:
              'The https address of Centreon, with its folder, for example https://centreon.example.com/centreon. On Centreon Cloud, include the instance name. The connector adds the API path. The host must be in the Kibana allowed hosts list.',
          }),
          placeholder: 'https://centreon.example.com/centreon',
          validate: { allowedHosts: true },
        }),
    })
    .strict()
);
export type CentreonConfig = z.infer<typeof CentreonConfigSchema>;

const id = (description: string) => z.number().int().min(1).max(MAX_ID).describe(description);

const hostId = () => id('ID of the host, from host_id in listResources.');

/** The host or the service that an action is about. */
const target = () => ({
  hostId: hostId(),
  // Required, so that an empty template value can't turn an action on a service into one on its host.
  serviceId: id('ID of the service.')
    .nullable()
    .describe('ID of the service, from service_id in listResources, or null for the host itself.'),
});

const page = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .describe(`Number of results per page, up to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`),
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .default(1)
    .describe('Page number, from 1 (default 1).'),
});

// Trimmed, because a YAML block ends with a line break. Nothing else is removed, so that the text
// never names another host.
const searchText = (description: string) =>
  z
    .string()
    .trim()
    .min(1, { message: 'Must contain more than spaces or line breaks.' })
    .max(MAX_NAME_LENGTH)
    .describe(description);

// Centreon doesn't store characters above U+FFFF. JavaScript writes them as two surrogates.
const SURROGATE_PATTERN = /[\uD800-\uDFFF]/g;
const writtenText = (description: string, max = MAX_TEXT_LENGTH) =>
  z
    .string()
    .overwrite((value) => value.replace(SURROGATE_PATTERN, ''))
    .trim()
    .min(1, { message: 'Must contain more than spaces, line breaks, or emojis.' })
    .max(max)
    .describe(description);

// The output and the metrics of a result are one line each.
const LINE_BREAK_PATTERN = /[\r\n]/;
const writtenLine = (description: string, max = MAX_TEXT_LENGTH) =>
  writtenText(description, max).refine((value) => !LINE_BREAK_PATTERN.test(value), {
    message: 'Must be a single line.',
  });

/** Centreon reads an empty list as no filter, so a list needs at least one value. */
const oneOrMore = <const Value extends string>(values: readonly Value[], description: string) =>
  z.array(z.enum(values)).min(1).max(values.length).describe(description).optional();

export const ListResourcesInputSchema = lazySchema(() =>
  z
    .object({
      hostName: searchText(
        'Exact name of a host in Centreon. Returns the host and its services.'
      ).optional(),
      hostNameContains: searchText(
        'Part of a host name. Returns the hosts and their services.'
      ).optional(),
      hostAddress: searchText(
        'Address of a host exactly as entered in Centreon, an IP address or a DNS name. Returns the host and its services.'
      ).optional(),
      serviceName: searchText('Exact name of a service.').optional(),
      // Agent Builder shows an agent the description of an input, not the values it accepts.
      types: oneOrMore(['host', 'service'], 'Types to return: host, service. Default: both.'),
      states: oneOrMore(
        ['unhandled_problems', 'resources_problems', 'acknowledged', 'in_downtime', 'in_flapping'],
        'Keep resources in at least one of these states: unhandled_problems, resources_problems, acknowledged, in_downtime, in_flapping. resources_problems is every status other than UP, OK, and PENDING. unhandled_problems leaves out what is acknowledged, in downtime, or not confirmed yet.'
      ),
      statuses: oneOrMore(
        ['UP', 'DOWN', 'UNREACHABLE', 'OK', 'WARNING', 'CRITICAL', 'UNKNOWN', 'PENDING'],
        'Keep resources with one of these statuses: UP, DOWN, UNREACHABLE for a host, OK, WARNING, CRITICAL, UNKNOWN for a service, PENDING for both.'
      ),
      hostGroupNames: z
        .array(searchText('Exact name of a host group.'))
        .min(1)
        .max(MAX_HOST_GROUPS)
        .describe(
          'Exact names of host groups, from listHostGroups. An unknown name gives an empty list, without an error.'
        )
        .optional(),
      ...page(),
    })
    .strict()
);
export type ListResourcesInput = z.infer<typeof ListResourcesInputSchema>;

/** The input of an action that needs a host or a service only. */
export const TargetInputSchema = lazySchema(() => z.object(target()).strict());
export type TargetInput = z.infer<typeof TargetInputSchema>;

export const GetTimelineInputSchema = lazySchema(() =>
  z
    .object({
      ...target(),
      type: z
        .enum(['event', 'notification', 'downtime', 'acknowledgement', 'comment'])
        .describe(
          'Keep one type of entry: event, notification, downtime, acknowledgement, or comment. event is a status change.'
        )
        .optional(),
      ...page(),
    })
    .strict()
);
export type GetTimelineInput = z.infer<typeof GetTimelineInputSchema>;

export const ListDowntimesInputSchema = lazySchema(() =>
  z
    .object({
      hostId: id(
        'ID of a host, from host_id in listResources. Returns its downtimes and those of its services.'
      ).optional(),
      ...page(),
    })
    .strict()
);
export type ListDowntimesInput = z.infer<typeof ListDowntimesInputSchema>;

export const ListHostGroupsInputSchema = lazySchema(() =>
  z.object({ nameContains: searchText('Part of a group name.').optional(), ...page() }).strict()
);
export type ListHostGroupsInput = z.infer<typeof ListHostGroupsInputSchema>;

/** The input of a list without a filter. */
export const PageInputSchema = lazySchema(() => z.object(page()).strict());
export type PageInput = z.infer<typeof PageInputSchema>;

const withServices = (description: string) =>
  z.boolean().default(false).describe(`${description} Not allowed with a service. Default: false.`);

const servicesOfHostOnly = (input: TargetInput & { withServices: boolean }) =>
  input.serviceId === null || !input.withServices;
const SERVICES_OF_HOST_ONLY = { message: 'Use withServices only when serviceId is null.' };

export const AcknowledgeInputSchema = lazySchema(() =>
  z
    .object({
      ...target(),
      comment: writtenText(
        "Reason, visible in Centreon. Up to 255 characters. Emojis are removed because Centreon can't store them.",
        MAX_ACKNOWLEDGEMENT_LENGTH
      ),
      sticky: z
        .boolean()
        .default(true)
        .describe(
          'Keep the acknowledgement until recovery. When false, it ends as soon as the status changes, for example from WARNING to CRITICAL. Default: true.'
        ),
      notifyContacts: z
        .boolean()
        .default(false)
        .describe('Send a notification to the contacts of the resource. Default: false.'),
      withServices: withServices('For a host, also acknowledge its services.'),
    })
    .strict()
    .refine(servicesOfHostOnly, SERVICES_OF_HOST_ONLY)
);
export type AcknowledgeInput = z.infer<typeof AcknowledgeInputSchema>;

const DATE_TIME_LENGTH = '2027-01-15T22:00:00+00:00'.length;
const dateTime = (description: string) =>
  z.iso
    .datetime({
      offset: true,
      precision: 0,
      message:
        'Use an ISO 8601 date and time with a time zone and without milliseconds, for example 2027-01-15T22:00:00Z.',
    })
    .max(DATE_TIME_LENGTH)
    .describe(description);

export const ScheduleDowntimeInputSchema = lazySchema(() =>
  z
    .object({
      ...target(),
      startTime: dateTime(
        'Start, in ISO 8601 with a time zone and without milliseconds, for example 2027-01-15T22:00:00Z.'
      ),
      endTime: dateTime(
        'End, in the same format. It must be in the future: Centreon ignores a past end without an error.'
      ),
      comment: writtenText(
        "Reason, visible in Centreon. Centreon cuts it at the first semicolon. Emojis are removed because Centreon can't store them."
      ),
      withServices: withServices('For a host, also schedule a downtime on each of its services.'),
    })
    .strict()
    .refine(servicesOfHostOnly, SERVICES_OF_HOST_ONLY)
    // Written so that a template, which isn't a date yet, passes in a workflow.
    .refine(({ startTime, endTime }) => !(Date.parse(endTime) <= Date.parse(startTime)), {
      message: 'endTime must be after startTime.',
    })
);
export type ScheduleDowntimeInput = z.infer<typeof ScheduleDowntimeInputSchema>;

export const CancelDowntimeInputSchema = lazySchema(() =>
  z.object({ downtimeId: id('ID of the downtime, from id in listDowntimes.') }).strict()
);
export type CancelDowntimeInput = z.infer<typeof CancelDowntimeInputSchema>;

export const AddCommentInputSchema = lazySchema(() =>
  z
    .object({
      ...target(),
      comment: writtenText(
        "Text of the comment. Emojis are removed because Centreon can't store them."
      ),
    })
    .strict()
);
export type AddCommentInput = z.infer<typeof AddCommentInputSchema>;

const HOST_STATUSES = ['UP', 'DOWN'];

export const SubmitResultInputSchema = lazySchema(() =>
  z
    .object({
      ...target(),
      status: z
        .enum(['UP', 'DOWN', 'OK', 'WARNING', 'CRITICAL', 'UNKNOWN'])
        .describe(
          'New status: UP or DOWN for a host. OK, WARNING, CRITICAL, or UNKNOWN for a service.'
        ),
      output: writtenLine(
        "Text shown with the status, on one line. Centreon replaces semicolons with colons. Emojis are removed because Centreon can't store them."
      ),
      performanceData: writtenLine(
        'Metrics in the Nagios format, on one line, for example failed=14;5;10.',
        MAX_PERFORMANCE_DATA_LENGTH
      ).optional(),
    })
    .strict()
    .refine(({ serviceId, status }) => HOST_STATUSES.includes(status) === (serviceId === null), {
      message: 'Use UP or DOWN for a host, and OK, WARNING, CRITICAL, or UNKNOWN for a service.',
    })
);
export type SubmitResultInput = z.infer<typeof SubmitResultInputSchema>;
