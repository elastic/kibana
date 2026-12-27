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

// The limits of iTop. It counts a description or a solution in bytes, after its conversion to HTML,
// so it can still refuse a much shorter text.
const MAX_TITLE_LENGTH = 255;
const MAX_TEXT_LENGTH = 65_535;
// These limits are ours.
const MAX_LOG_LENGTH = 65_535;
const MAX_SEARCH_LENGTH = 255;
const MAX_RESOLUTION_CODE_LENGTH = 255;
const MAX_ITEMS = 100;
const MAX_LIMIT = 100;
const MAX_PAGE = 10_000;
export const DEFAULT_LIMIT = 20;

const HTTPS_PATTERN = /^https:\/\//i;
// Read in the value itself: `search` and `hash` are empty for a lone `?` or `#`.
const QUERY_OR_FRAGMENT_PATTERN = /[?#]/;
const PHP_PAGE_PATTERN = /\.php\/*$/i;

const isItopAddress = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { username, password, pathname } = new URL(value);
  const hasCredentials = username !== '' || password !== '';
  return (
    HTTPS_PATTERN.test(value) &&
    !hasCredentials &&
    !QUERY_OR_FRAGMENT_PATTERN.test(value) &&
    !PHP_PAGE_PATTERN.test(pathname)
  );
};

export const ItopConfigSchema = lazySchema(() =>
  z
    .object({
      url: UISchemas.url('https://itop.example.com')
        .max(2048)
        .refine(isItopAddress, {
          message: i18n.translate('connectorSpecs.itop.config.url.invalidErrorMessage', {
            defaultMessage:
              'Enter the https address of iTop, without credentials, a .php page, a query string, or a fragment.',
          }),
        })
        .describe('The https address of iTop, with its folder when it has one')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.itop.config.url.label', {
            defaultMessage: 'iTop URL',
          }),
          helpText: i18n.translate('connectorSpecs.itop.config.url.helpText', {
            defaultMessage:
              'The https address of iTop, with its folder when it has one, for example https://example.com/itop. The connector adds the API path. The host must be in the Kibana allowed hosts list.',
          }),
          placeholder: 'https://itop.example.com',
          validate: { allowedHosts: true },
        }),
    })
    .strict()
);
export type ItopConfig = z.infer<typeof ItopConfigSchema>;

const MAX_ID_LENGTH = 19;
// iTop runs a text that is not a number as an OQL query, wherever it expects an ID.
const ID_PATTERN = /^[1-9]\d{0,18}$/;
const itopId = (description: string) =>
  z
    .string()
    .max(MAX_ID_LENGTH)
    .regex(ID_PATTERN, { message: 'Must be an iTop ID: digits only, without a leading zero.' })
    .describe(description);

// iTop accepts a blank text, which would replace a description or add an empty log entry.
const NOT_BLANK_PATTERN = /\S/;
const NOT_BLANK = { message: 'Must contain more than spaces or line breaks.' };
const text = (description: string, max = MAX_TEXT_LENGTH) =>
  z.string().regex(NOT_BLANK_PATTERN, NOT_BLANK).max(max).describe(description);

// Trimmed, so that a line break at the end does not hide what is searched for.
const searchText = (description: string) =>
  z
    .string()
    .trim()
    .regex(NOT_BLANK_PATTERN, NOT_BLANK)
    .max(MAX_SEARCH_LENGTH)
    .describe(description)
    .optional();

const level = (name: string, lowest: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(lowest)
    .describe(`${name}, from 1 (the highest) to ${lowest} (the lowest).`)
    .optional();

const pageFields = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .describe(`Items per page, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`)
    .optional(),
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .describe('Page number, from 1 (default 1).')
    .optional(),
});

const ticketClass = () =>
  z
    .enum(['Incident', 'UserRequest'])
    .describe(
      'Class of the ticket: Incident or UserRequest. An iTop server installed with Simple Ticket Management has UserRequest only.'
    );

/** The class and the ID that name one ticket. */
const ticketKey = () => ({
  class: ticketClass(),
  ticketId: itopId(
    'ID of the ticket, such as 12, returned as id by searchTickets or createTicket.'
  ),
});

const configurationItemId = () =>
  itopId('ID of the configuration item, returned as id by searchConfigurationItems.');

const teamId = () => itopId('ID of the team, from searchReferenceData with type Team.');
const agentId = () =>
  itopId(
    'ID of the agent, a person of the team: person_id in persons_list, from searchReferenceData with type Team.'
  );

/** The fields that a ticket can be created with, and that an update can change. */
const ticketFields = () => ({
  title: text('Title of the ticket, up to 255 characters.', MAX_TITLE_LENGTH),
  description: text(
    'Description of the ticket, as plain text. HTML tags are shown as text, and line breaks are kept.'
  ),
  urgency: level('Urgency', 4),
  impact: level('Impact', 3),
  requestType: z
    .enum(['incident', 'service_request'])
    .describe(
      'Request type, for a UserRequest only. A server that also has the Incident class accepts service_request only.'
    )
    .optional(),
  callerId: itopId(
    'ID of the person who asks for the ticket, from searchReferenceData with type Person.'
  ).optional(),
  serviceId: itopId('ID of the service, from searchReferenceData with type Service.').optional(),
  serviceSubcategoryId: itopId(
    'ID of the service subcategory, from searchReferenceData with type ServiceSubcategory.'
  ).optional(),
});

export const SearchTicketsInputSchema = lazySchema(() =>
  z
    .object({
      class: ticketClass(),
      text: searchText(
        'Text to find in the reference, the title, or the description, such as an alert ID. Up to 255 characters, without wildcards.'
      ),
      status: z
        .array(z.enum(['ongoing', 'resolved', 'closed']))
        .min(1)
        .max(3)
        .describe('States to keep: ongoing, resolved, or closed. All of them by default.')
        .optional(),
      configurationItemId: itopId(
        'ID of a configuration item linked to the ticket, returned as id by searchConfigurationItems.'
      ).optional(),
      ...pageFields(),
    })
    .strict()
);
export type SearchTicketsInput = z.infer<typeof SearchTicketsInputSchema>;

export const TicketInputSchema = lazySchema(() => z.object(ticketKey()).strict());
export type TicketInput = z.infer<typeof TicketInputSchema>;

export const CreateTicketInputSchema = lazySchema(() =>
  z
    .object({
      class: ticketClass(),
      organizationId: itopId(
        'ID of the organization of the ticket, from searchReferenceData with type Organization.'
      ),
      ...ticketFields(),
      origin: z
        .enum(['monitoring', 'phone', 'mail', 'portal', 'chat', 'in_person'])
        .describe(
          'Origin of the ticket. A server that also has the Incident class refuses monitoring for a UserRequest.'
        )
        .optional(),
      configurationItemIds: z
        .array(configurationItemId())
        .max(MAX_ITEMS)
        .describe(
          'IDs of the configuration items that the ticket is about, returned as id by searchConfigurationItems.'
        )
        .optional(),
    })
    .strict()
);
export type CreateTicketInput = z.infer<typeof CreateTicketInputSchema>;

export const UpdateTicketInputSchema = lazySchema(() =>
  z
    .object({ ...ticketFields(), teamId: teamId(), agentId: agentId() })
    .partial()
    .extend(ticketKey())
    .strict()
    .refine(
      (input) =>
        Object.entries(input).some(
          ([key, value]) => key !== 'class' && key !== 'ticketId' && value !== undefined
        ),
      { message: 'Provide at least one field to change.' }
    )
);
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;

export const AddLogEntryInputSchema = lazySchema(() =>
  z
    .object({
      ...ticketKey(),
      message: text('Text of the entry, as plain text. Line breaks are kept.', MAX_LOG_LENGTH),
      visibility: z
        .enum(['private', 'public'])
        .describe(
          'Who can read the entry: private for the support teams only, public for the person who asked for the ticket too.'
        ),
    })
    .strict()
);
export type AddLogEntryInput = z.infer<typeof AddLogEntryInputSchema>;

export const AssignTicketInputSchema = lazySchema(() =>
  z.object({ ...ticketKey(), teamId: teamId(), agentId: agentId() }).strict()
);
export type AssignTicketInput = z.infer<typeof AssignTicketInputSchema>;

export const ResolveTicketInputSchema = lazySchema(() =>
  z
    .object({
      ...ticketKey(),
      solution: text(
        'What solved the ticket, as plain text. HTML tags are shown as text, and line breaks are kept.'
      ),
      resolutionCode: text(
        'Resolution code. iTop comes with assistance, bug fixed, hardware repair, other, software patch, system update, and training. A server can have its own list.',
        MAX_RESOLUTION_CODE_LENGTH
      ).optional(),
    })
    .strict()
);
export type ResolveTicketInput = z.infer<typeof ResolveTicketInputSchema>;

export const SearchConfigurationItemsInputSchema = lazySchema(() =>
  z
    .object({
      nameContains: searchText(
        'Part of the name, up to 255 characters, without wildcards. Case is ignored.'
      ),
      ipAddress: z
        .ipv4()
        .max(15)
        .describe('The whole IPv4 address, such as 10.0.0.5. IPv6 is not supported.')
        .optional(),
      ...pageFields(),
    })
    .strict()
    .refine(
      ({ nameContains, ipAddress }) => (nameContains === undefined) !== (ipAddress === undefined),
      { message: 'Provide either nameContains or ipAddress.' }
    )
);
export type SearchConfigurationItemsInput = z.infer<typeof SearchConfigurationItemsInputSchema>;

export const ConfigurationItemInputSchema = lazySchema(() =>
  z.object({ configurationItemId: configurationItemId() }).strict()
);
export type ConfigurationItemInput = z.infer<typeof ConfigurationItemInputSchema>;

export const SearchReferenceDataInputSchema = lazySchema(() =>
  z
    .object({
      type: z
        .enum(['Organization', 'Person', 'Team', 'Service', 'ServiceSubcategory'])
        .describe('What to look for.'),
      nameContains: searchText(
        'Part of the name, or of the email for a person, up to 255 characters, without wildcards. Case is ignored. Leave it out to list everything of this type.'
      ),
      ...pageFields(),
    })
    .strict()
);
export type SearchReferenceDataInput = z.infer<typeof SearchReferenceDataInputSchema>;
