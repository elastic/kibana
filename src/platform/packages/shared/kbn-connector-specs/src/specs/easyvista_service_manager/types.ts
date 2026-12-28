/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// The GUID EasyVista documents for its Closed meta-status.
export const CLOSED_STATUS_GUID = 'C3D9DFA7-7A21-46C2-B3A3-8BC50C9FF4F3';

const TITLE_LANGUAGES = [
  'en',
  'fr',
  'ge',
  'it',
  'po',
  'sp',
  'l1',
  'l2',
  'l3',
  'l4',
  'l5',
  'l6',
] as const;

// EasyVista documents no maximum length, so the maximum lengths below are ours.
// A blank value is of no use, and as a description it could erase the one of the ticket.
const text = (max: number) =>
  z.string().regex(/\S/, { message: 'Give some text, or leave this field out.' }).max(max);

// Also keeps out the "." and ".." path segments, which URL encoding lets through.
const TICKET_NUMBER_PATTERN = /^[\w-]+$/;

const ticketNumber = () =>
  z
    .string()
    .max(50)
    .regex(TICKET_NUMBER_PATTERN, { message: 'Use letters, digits, underscores and hyphens only.' })
    .describe('Number of the ticket, for example I161019_000003: RFC_NUMBER in searchTickets.');

// Spells out both cases: the JSON Schema of a pattern drops its flags.
const GUID_DIGITS = '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';

const guid = () =>
  z
    .string()
    .max(38)
    // Responses wrap GUIDs in braces and the request examples do not.
    .regex(new RegExp(`^(${GUID_DIGITS}|\\{${GUID_DIGITS}\\})$`), {
      message: 'Use a GUID, with or without braces.',
    });

// EasyVista documents no maximum for the number of rows, and its own example asks for 400.
const page = () => ({
  maxRows: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(25)
    .describe('Maximum number of results to return, 1 to 1000 (default 25).'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Number of results to skip, keeping the other parameters the same. Needs EasyVista 2024.3 or later.'
    ),
});

const urgencyId = () =>
  z
    .number()
    .int()
    .optional()
    .describe(
      'ID of the urgency. IDs differ on each site: an EasyVista administrator can give them.'
    );

const impactId = () =>
  z
    .number()
    .int()
    .optional()
    .describe(
      'ID of the impact. IDs differ on each site: an EasyVista administrator can give them.'
    );

const externalReference = () =>
  text(255)
    .optional()
    .describe('Reference of the ticket in another system, for example an alert ID.');

const email = (role: string) =>
  text(254)
    .optional()
    .describe(
      `Email address of the ${role}. EasyVista refuses a person it does not know, and a person outside the domains of the user of the token.`
    );

// A "+" would be encoded, and would no longer stand for the space.
const SORT_PATTERN = /^[\w.]+( (asc|desc))?(,[\w.]+( (asc|desc))?)*$/;

export const SearchTicketsInputSchema = lazySchema(() =>
  z
    .object({
      search: text(2000)
        .optional()
        .describe(
          'Filter in the EasyVista search syntax. By external reference: external_reference:"alert-123". Open tickets: end_date_ut:"is_null". Catalog entry title containing VPN: catalog_request.title_en~"*VPN*". Two conditions, as EasyVista shows them: status.status_en:"In Progress",submit_date_ut:this_week.'
        ),
      fields: text(1000)
        .optional()
        .describe(
          'Field names separated by commas: name the fields you need, for example rfc_number,title,status.status_en,end_date_ut,external_reference. Without it, EasyVista returns only the fields that it selects.'
        ),
      sort: z
        .string()
        .max(500)
        .regex(SORT_PATTERN, {
          message:
            'Use field names separated by commas, each optionally followed by a space and asc or desc, for example submit_date_ut desc.',
        })
        .optional()
        .describe('Sort order, for example submit_date_ut desc, with a space before asc or desc.'),
      ...page(),
    })
    .strict()
);
export type SearchTicketsInput = z.infer<typeof SearchTicketsInputSchema>;

export const GetTicketInputSchema = lazySchema(() =>
  z
    .object({
      ticketNumber: ticketNumber(),
      fields: text(1000)
        .optional()
        .describe(
          'Field names separated by commas: name the fields you need, for example end_date_ut,urgency_id,impact_id,external_reference. Without it, the answer is long and includes the contact details of the requester and the recipient.'
        ),
    })
    .strict()
);
export type GetTicketInput = z.infer<typeof GetTicketInputSchema>;

// A double quote would close the value of the search filter.
const NO_DOUBLE_QUOTE_PATTERN = /^[^"]+$/;

export const ListCatalogEntriesInputSchema = lazySchema(() =>
  z
    .object({
      text: z
        .string()
        .max(200)
        .regex(NO_DOUBLE_QUOTE_PATTERN, { message: 'Give some text, without double quotes.' })
        .describe('Text to look for in the titles of the catalog entries, without double quotes.'),
      language: z
        .enum(TITLE_LANGUAGES)
        .default('en')
        .describe(
          `Language of the titles: ${TITLE_LANGUAGES.join(', ')} (default en). ge is German, po Portuguese, sp Spanish, and l1 to l6 are languages added by the site. The search reads the titles of this language only.`
        ),
      ...page(),
    })
    .strict()
);
export type ListCatalogEntriesInput = z.infer<typeof ListCatalogEntriesInputSchema>;

export const CreateTicketInputSchema = lazySchema(() =>
  z
    .object({
      catalogGuid: guid()
        .optional()
        .describe(
          'GUID of the catalog entry: CATALOG_GUID in listCatalogEntries. Give catalogGuid or catalogCode.'
        ),
      catalogCode: text(255)
        .optional()
        .describe(
          'Code of the catalog entry: CODE in listCatalogEntries. Give catalogGuid or catalogCode.'
        ),
      title: text(500).optional().describe('Title of the ticket.'),
      description: text(10000).optional().describe('Description of the ticket.'),
      urgencyId: urgencyId(),
      impactId: impactId(),
      requestorEmail: email('requester'),
      recipientEmail: email('recipient'),
      externalReference: externalReference(),
    })
    .strict()
    .refine(({ catalogGuid, catalogCode }) => Boolean(catalogGuid || catalogCode), {
      message: 'Provide catalogGuid or catalogCode',
    })
);
export type CreateTicketInput = z.infer<typeof CreateTicketInputSchema>;

export const UpdateTicketInputSchema = lazySchema(() =>
  z
    .object({
      ticketNumber: ticketNumber(),
      description: text(10000)
        .optional()
        .describe(
          'New description. It replaces the existing text, unless appendDescription is true.'
        ),
      appendDescription: z
        .boolean()
        .default(false)
        .describe(
          'Whether to add the description after the existing text instead of replacing it (default false). Needs EasyVista 2025.3 or later: an older version may replace the text, so ask the user for the version if you do not know it.'
        ),
      urgencyId: urgencyId(),
      impactId: impactId(),
      externalReference: externalReference(),
    })
    .strict()
    .refine(
      ({ description, urgencyId: urgency, impactId: impact, externalReference: reference }) =>
        [description, urgency, impact, reference].some((value) => value !== undefined),
      {
        message:
          'Provide at least one field to update: description, urgencyId, impactId or externalReference',
      }
    )
    .refine(
      ({ description, appendDescription }) => !appendDescription || description !== undefined,
      { message: 'appendDescription needs a description' }
    )
);
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;

export const CloseTicketInputSchema = lazySchema(() =>
  z
    .object({
      ticketNumber: ticketNumber(),
      comment: text(10000).optional().describe('Comment on the closure.'),
      statusGuid: guid()
        .default(CLOSED_STATUS_GUID)
        .describe(
          'GUID of the final status. Default: Closed. Solved is DC97DD1D-0F35-4153-B0E1-0F2E0155365D.'
        ),
    })
    .strict()
);
export type CloseTicketInput = z.infer<typeof CloseTicketInputSchema>;
