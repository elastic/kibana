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

// The largest int32: the type of the ticket ID in the path, in GLPI's OpenAPI document.
const MAX_INT = 2_147_483_647;
const MAX_TITLE_LENGTH = 255;
export const DEFAULT_PAGE_SIZE = 20;
// GLPI documents no limit for a description or a timeline text: this one is ours.
const MAX_TEXT_LENGTH = 100_000;

const HTTPS_PATTERN = /^https:\/\//i;
// Read in the value itself: `search` and `hash` are empty for a lone `?` or `#`.
const QUERY_OR_FRAGMENT_PATTERN = /[?#]/;
const API_PATH_PATTERN = /\/api\.php(\/|$)/i;

const isGlpiAddress = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { username, password, pathname } = new URL(value);
  const hasCredentials = username !== '' || password !== '';
  return (
    HTTPS_PATTERN.test(value) &&
    !hasCredentials &&
    !QUERY_OR_FRAGMENT_PATTERN.test(value) &&
    !API_PATH_PATTERN.test(pathname)
  );
};

export const GlpiConfigSchema = lazySchema(() =>
  z
    .object({
      url: UISchemas.url('https://glpi.example.com')
        .max(2048)
        // Credentials are refused because axios then drops the Authorization header with the token.
        .refine(isGlpiAddress, {
          message: i18n.translate('connectorSpecs.glpi.config.url.invalidErrorMessage', {
            defaultMessage:
              'Enter the https address of GLPI, without credentials, /api.php, a query string, or a fragment.',
          }),
        })
        .describe('The https address of GLPI, without /api.php')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.glpi.config.url.label', {
            defaultMessage: 'GLPI URL',
          }),
          helpText: i18n.translate('connectorSpecs.glpi.config.url.helpText', {
            defaultMessage:
              'The https address of GLPI, with its folder when it has one, for example https://example.com/glpi. Leave out /api.php.',
          }),
          placeholder: 'https://glpi.example.com',
          validate: { allowedHosts: true },
        }),
    })
    .strict()
);
export type GlpiConfig = z.infer<typeof GlpiConfigSchema>;

// These values are sent between double quotes in a search filter. GLPI offers no safe escape for a
// quote or a backslash, and does not find a value that contains a line break.
const FILTER_TEXT_PATTERN = /^[^"\\\r\n]+$/;
const filterText = (pattern: RegExp, message: string) =>
  z.string().trim().min(1).max(MAX_TITLE_LENGTH).regex(pattern, { message });

// In a filter, GLPI reads `null` as "has no external ID".
const EXTERNAL_ID_PATTERN = /^(?!null$)[^"\\\r\n]+$/i;
const externalIdText = () =>
  filterText(
    EXTERNAL_ID_PATTERN,
    'Must be text without double quotes, backslashes, or line breaks, and not the word null.'
  );

const STATUS_CODES =
  '1 New, 2 Processing (assigned), 3 Processing (planned), 4 Pending, 5 Solved, 6 Closed, 10 Approval';
const STATUS_DESCRIPTION = `Ticket status: ${STATUS_CODES}.`;

// A closed list, so 7, 8 and 9 are not offered, though the visual workflow editor writes a string.
const ticketStatus = () =>
  z.union(
    [
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(10),
    ],
    { message: `Must be one of these numbers: ${STATUS_CODES}.` }
  );

const ticketId = () =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_INT)
    .describe('ID of the GLPI ticket, returned by searchTickets or createTicket.');

// A YAML block such as `description: |` whose template finds nothing gives a line break, which would
// replace the text of a ticket.
const text = (description: string, max = MAX_TEXT_LENGTH) =>
  z
    .string()
    .regex(/\S/, { message: 'Must contain more than spaces or line breaks.' })
    .max(max)
    .describe(description);

const level = (name: string) =>
  z.number().int().min(1).max(5).describe(`${name}, from 1 (very low) to 5 (very high).`);

/** The fields a ticket is created with. An update takes any of them. */
const ticketFields = () => ({
  title: text('Title of the ticket.', MAX_TITLE_LENGTH),
  description: text('Description of the ticket, as text or HTML.'),
  // Not a union of literals: the visual workflow editor writes one back as a string.
  type: z.number().int().min(1).max(2).describe('Ticket type: 1 Incident, 2 Request.').optional(),
  categoryId: z
    .number()
    .int()
    .min(1)
    .max(MAX_INT)
    .describe(
      'ID of a GLPI ticket category. GLPI leaves the ticket without a category when no category has this ID.'
    )
    .optional(),
  urgency: level('Urgency').optional(),
  impact: level('Impact').optional(),
  externalId: externalIdText()
    .describe(
      'Your own ID for the ticket, such as an alert ID. Up to 255 characters, without double quotes, backslashes, or line breaks. It cannot be the word null.'
    )
    .optional(),
});

export const SearchTicketsInputSchema = lazySchema(() =>
  z
    .object({
      status: z.array(ticketStatus()).min(1).max(7).describe(STATUS_DESCRIPTION).optional(),
      externalId: externalIdText()
        .describe(
          'The whole external ID of the ticket, up to 255 characters, without double quotes, backslashes, or line breaks. It cannot be the word null. Case is ignored.'
        )
        .optional(),
      titleContains: filterText(
        FILTER_TEXT_PATTERN,
        'Must be text without double quotes, backslashes, or line breaks.'
      )
        .describe(
          'Text the title contains, up to 255 characters, without double quotes, backslashes, or line breaks. Case is ignored, and * matches any text.'
        )
        .optional(),
      start: z
        .number()
        .int()
        .min(0)
        .max(MAX_INT)
        .describe('Index of the first ticket, 0-based (default 0)')
        .optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .describe(
          `Tickets per page, 1 to 100 (default ${DEFAULT_PAGE_SIZE}). Use a lower limit when the response is too large.`
        )
        .optional(),
    })
    .strict()
);
export type SearchTicketsInput = z.infer<typeof SearchTicketsInputSchema>;

export const GetTicketInputSchema = lazySchema(() => z.object({ ticketId: ticketId() }).strict());
export type GetTicketInput = z.infer<typeof GetTicketInputSchema>;

export const CreateTicketInputSchema = lazySchema(() => z.object(ticketFields()).strict());
export type CreateTicketInput = z.infer<typeof CreateTicketInputSchema>;

export const UpdateTicketInputSchema = lazySchema(() =>
  z
    .object(ticketFields())
    .partial()
    .extend({
      ticketId: ticketId(),
      status: ticketStatus().describe(STATUS_DESCRIPTION).optional(),
    })
    .strict()
    .refine(
      (input) =>
        Object.entries(input).some(([key, value]) => key !== 'ticketId' && value !== undefined),
      { message: 'Provide at least one field to change.' }
    )
);
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;

export const AddFollowupInputSchema = lazySchema(() =>
  z
    .object({
      ticketId: ticketId(),
      content: text('Text of the follow-up, as text or HTML.'),
      isPrivate: z
        .boolean()
        .describe('Whether the follow-up is private. It is public by default.')
        .optional(),
    })
    .strict()
);
export type AddFollowupInput = z.infer<typeof AddFollowupInputSchema>;

export const AddSolutionInputSchema = lazySchema(() =>
  z
    .object({
      ticketId: ticketId(),
      content: text('Text of the solution, as text or HTML.'),
    })
    .strict()
);
export type AddSolutionInput = z.infer<typeof AddSolutionInputSchema>;

export const GetTicketTimelineInputSchema = lazySchema(() =>
  z.object({ ticketId: ticketId() }).strict()
);
export type GetTicketTimelineInput = z.infer<typeof GetTicketTimelineInputSchema>;
