/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_ID } from './constants';

/** Largest number of user emails in one listVpnSessions query string (about 255 bytes each, kept under 8 KB). */
export const MAX_QUERY_USERNAMES = 30;

const pathSegment = (description: string, max = 255) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => value !== '.' && value !== '..', 'Must not be . or ..')
    .describe(description);

const destinationListId = () =>
  z.number().int().min(1).max(MAX_ID).describe('Destination list ID (from listDestinationLists).');

const page = () => z.number().int().min(1).max(10000).default(1).describe('Page number, from 1.');
const pageLimit = () =>
  z.number().int().min(1).max(100).default(100).describe('Entries per page, 1 to 100.');
const offset = () =>
  z
    .number()
    .int()
    .min(0)
    .max(1000000)
    .default(0)
    .describe('Index of the first record (default 0).');
const reportLimit = () =>
  z
    .number()
    .int()
    .min(1)
    .max(5000)
    .default(100)
    .describe('Records to return, 1 to 5000 (default 100).');
const timeBound = (description: string) => z.string().trim().min(1).max(64).describe(description);
const filter = (max: number, description: string) =>
  z.string().trim().min(1).max(max).optional().describe(description);

const reportWindow = () => ({
  from: timeBound(
    'Start of the time range: a timestamp in milliseconds or a relative time such as -1days.'
  ),
  to: timeBound(
    'End of the time range: a timestamp in milliseconds or a relative time such as now.'
  ),
});

const reportFilters = () => ({
  domains: filter(1024, 'Destination domain or comma-delimited domains.'),
  ip: filter(45, 'An IP address.'),
  identityIds: filter(1024, 'Identity ID or comma-delimited identity IDs (from listUsers).'),
  verdict: filter(64, 'Verdict or comma-delimited verdicts, for example blocked or allowed.'),
  categories: filter(1024, 'Category ID or comma-delimited category IDs.'),
  threats: filter(1024, 'Threat name or comma-delimited threat names.'),
});

const destinationValues = (description: string) =>
  z.array(z.string().trim().min(1).max(2048)).min(1).max(500).describe(description);

// Destination lists and destinations

export const ListDestinationListsInputSchema = lazySchema(() =>
  z
    .object({
      page: page(),
      limit: pageLimit(),
      name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe(
          'Return only the lists whose name equals this value (case-insensitive); the connector reads the pages.'
        ),
      destinationListId: destinationListId().optional().describe('Read only this list (by ID).'),
    })
    .refine((input) => !(input.name !== undefined && input.destinationListId !== undefined), {
      message: 'listDestinationLists takes name or destinationListId, not both',
    })
);
export type ListDestinationListsInput = z.infer<typeof ListDestinationListsInputSchema>;

export const ListDestinationsInputSchema = lazySchema(() =>
  z.object({ destinationListId: destinationListId(), page: page(), limit: pageLimit() })
);
export type ListDestinationsInput = z.infer<typeof ListDestinationsInputSchema>;

export const AddDestinationInputSchema = lazySchema(() =>
  z
    .object({
      destinationListId: destinationListId(),
      destinations: destinationValues(
        'Domains (up to 253 characters), URLs or IPv4 addresses to add, 1 to 500.'
      ),
      comment: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .optional()
        .describe('Comment stored with every added entry, for example the alert or case ID.'),
    })
    .strict()
);
export type AddDestinationInput = z.infer<typeof AddDestinationInputSchema>;

export const RemoveDestinationInputSchema = lazySchema(() =>
  z
    .object({
      destinationListId: destinationListId(),
      destinations: destinationValues(
        'Values to remove (domain, URL or IP address), 1 to 500.'
      ).optional(),
      destinationIds: z
        .array(
          z
            .string()
            .trim()
            .regex(/^[0-9]+$/)
            .max(20)
        )
        .min(1)
        .max(500)
        .optional()
        .describe('Entry IDs from listDestinations, 1 to 500; alternative to destinations.'),
    })
    .strict()
    .refine(
      (input) => (input.destinations === undefined) !== (input.destinationIds === undefined),
      {
        message: 'removeDestination takes exactly one of destinations or destinationIds',
      }
    )
);
export type RemoveDestinationInput = z.infer<typeof RemoveDestinationInputSchema>;

export const CreateDestinationListInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().trim().min(1).max(255).describe('Name of the new list.'),
      access: z
        .enum(['block', 'allow', 'url_proxy', 'no_decrypt', 'warn', 'none'])
        .describe(
          'List type: block or allow for containment; the other values are Secure Access web settings.'
        ),
    })
    .strict()
);
export type CreateDestinationListInput = z.infer<typeof CreateDestinationListInputSchema>;

export const DestinationListIdInputSchema = lazySchema(() =>
  z.object({ destinationListId: destinationListId() }).strict()
);
export type DestinationListIdInput = z.infer<typeof DestinationListIdInputSchema>;

export const ListAccessPoliciesInputSchema = lazySchema(() =>
  z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(10)
      .describe('Records to return, 1 to 1000 (default 10).'),
    offset: offset(),
    ruleName: filter(255, 'Rule name or part of it.'),
  })
);
export type ListAccessPoliciesInput = z.infer<typeof ListAccessPoliciesInputSchema>;

// VPN and zero trust

const email = () => z.email().max(254);

export const DisconnectVpnUserInputSchema = lazySchema(() =>
  z
    .object({
      usernames: z
        .array(email())
        .min(1)
        .max(500)
        .describe('Email addresses of the users to disconnect, 1 to 500.'),
      profileName: filter(255, 'Only sessions of this VPN profile.'),
      vpnRegion: filter(255, 'Only sessions in this VPN region.'),
    })
    .strict()
);
export type DisconnectVpnUserInput = z.infer<typeof DisconnectVpnUserInputSchema>;

export const ListVpnSessionsInputSchema = lazySchema(() =>
  z.object({
    usernames: z
      .array(email())
      .min(1)
      .max(MAX_QUERY_USERNAMES)
      .optional()
      .describe(`Only sessions of these user emails, 1 to ${MAX_QUERY_USERNAMES}.`),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(100)
      .describe('Records to return, 1 to 1000 (default 100).'),
    offset: offset(),
  })
);
export type ListVpnSessionsInput = z.infer<typeof ListVpnSessionsInputSchema>;

export const RevokeDeviceTrustInputSchema = lazySchema(() =>
  z
    .object({
      userId: pathSegment('Zero trust user ID.'),
      deviceId: pathSegment('Device ID (from listDeviceCertificates).'),
    })
    .strict()
);
export type RevokeDeviceTrustInput = z.infer<typeof RevokeDeviceTrustInputSchema>;

export const ListDeviceCertificatesInputSchema = lazySchema(() =>
  z.object({ userId: pathSegment('Zero trust user ID.') })
);
export type ListDeviceCertificatesInput = z.infer<typeof ListDeviceCertificatesInputSchema>;

// Reports

export const ListActivityInputSchema = lazySchema(() =>
  z.object({
    type: z
      .enum(['dns', 'proxy', 'firewall'])
      .describe('Activity type: dns, proxy (web) or firewall.'),
    ...reportWindow(),
    limit: reportLimit(),
    offset: offset(),
    ...reportFilters(),
    urls: filter(2048, 'URL or comma-delimited URLs (proxy only).'),
  })
);
export type ListActivityInput = z.infer<typeof ListActivityInputSchema>;

export const TopReportInputSchema = lazySchema(() =>
  z.object({ ...reportWindow(), limit: reportLimit(), offset: offset(), ...reportFilters() })
);
export type TopReportInput = z.infer<typeof TopReportInputSchema>;

export const TopCategoriesInputSchema = lazySchema(() =>
  z.object({ ...reportWindow(), offset: offset(), ...reportFilters() })
);
export type TopCategoriesInput = z.infer<typeof TopCategoriesInputSchema>;

export const SummaryInputSchema = lazySchema(() =>
  z.object({ ...reportWindow(), ...reportFilters() })
);
export type SummaryInput = z.infer<typeof SummaryInputSchema>;

export const ListUsersInputSchema = lazySchema(() =>
  z.object({
    limit: reportLimit(),
    offset: offset(),
    search: filter(255, 'Text the identity label contains.'),
    identityTypes: filter(
      255,
      'Identity type or comma-delimited types, for example directory_user.'
    ),
  })
);
export type ListUsersInput = z.infer<typeof ListUsersInputSchema>;

// Investigate

export const DomainIntelInputSchema = lazySchema(() =>
  z.object({ domain: pathSegment('Domain name, for example example.com.', 253) })
);
export type DomainIntelInput = z.infer<typeof DomainIntelInputSchema>;

export const IpIntelInputSchema = lazySchema(() =>
  z.object({
    ip: z.union([z.ipv4().max(15), z.ipv6().max(45)]).describe('IPv4 or IPv6 address.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(10000)
      .default(50)
      .describe('Passive DNS records to return, 1 to 10000 (default 50, about 270 bytes each).'),
    offset: offset(),
  })
);
export type IpIntelInput = z.infer<typeof IpIntelInputSchema>;

export const UrlIntelInputSchema = lazySchema(() =>
  z.object({
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .describe('The http or https URL, for example https://www.cisco.com/path.'),
  })
);
export type UrlIntelInput = z.infer<typeof UrlIntelInputSchema>;
