/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const MAX_HOSTS = 1000;
export const DEFAULT_HOSTS = 100;
export const MAX_HOST_FIELD_FILTERS = 20;
export const MAX_HOST_FIELDS = 400;
export const DEFAULT_HOST_FIELDS = 200;

/** Query parameters listHosts sets from its own inputs; a host-field filter must not repeat them. */
const RESERVED_FILTER_NAMES = ['online', 'matchRuleId'];

export const ListHostsInputSchema = lazySchema(() =>
  z.object({
    online: z
      .boolean()
      .optional()
      .describe(
        'true returns only online hosts, false only offline hosts. Omit it to list hosts in any state.'
      ),
    matchRuleId: z
      .string()
      .trim()
      .max(20)
      .regex(/^-?[0-9]+$/, 'matchRuleId must be a policy or rule id made of digits')
      .optional()
      .describe(
        'One policy id or sub-rule id (ruleId from listPolicies, for example "1888088576231977382"). Returns the hosts that match it.'
      ),
    hostFieldFilters: z
      .record(z.string().trim().min(1).max(128), z.string().trim().min(1).max(256))
      .optional()
      .refine((filters) => !filters || Object.keys(filters).length <= MAX_HOST_FIELD_FILTERS, {
        message: `listHosts accepts at most ${MAX_HOST_FIELD_FILTERS} host-field filters`,
      })
      .refine(
        (filters) =>
          !filters || !Object.keys(filters).some((name) => RESERVED_FILTER_NAMES.includes(name)),
        {
          message:
            'listHosts: use the online and matchRuleId inputs instead of filters with those names',
        }
      )
      .describe(
        'Host-field filters as name/value pairs, for example {"va_netfunc": "Windows"}. Names are internal host-field names (name from listHostFields, not the label); an unknown name makes Forescout fail the request.'
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_HOSTS)
      .default(DEFAULT_HOSTS)
      .describe(
        `Maximum number of hosts returned (default ${DEFAULT_HOSTS}, at most ${MAX_HOSTS}). total gives the count before the cut.`
      ),
  })
);
export type ListHostsInput = z.infer<typeof ListHostsInputSchema>;

export const GetHostInputSchema = lazySchema(() =>
  z
    .object({
      ip: z
        .string()
        .trim()
        .max(15)
        .pipe(z.ipv4())
        .optional()
        .describe(
          'IPv4 address of the endpoint, for example 10.0.1.20. Give exactly one of ip, mac or id.'
        ),
      mac: z
        .string()
        .trim()
        .max(17)
        .regex(
          /^(?:[0-9A-Fa-f]{12}|[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{4}(?:\.[0-9A-Fa-f]{4}){2})$/,
          'mac must be a MAC address of 12 hex digits, plain or separated by colons, dashes or dots'
        )
        // Forescout finds an endpoint only by lower-case hex digits and refuses dotted addresses.
        .overwrite((mac) => mac.replace(/[:.-]/g, '').toLowerCase())
        .optional()
        .describe(
          'MAC address of the endpoint, for example 005056a13c20 (as listHosts returns it), 00:50:56:A1:3C:20 or 0050.56a1.3c20. Give exactly one of ip, mac or id.'
        ),
      id: z
        .string()
        .trim()
        .max(20)
        .regex(/^[0-9]+$/, 'id must be a Forescout object id made of digits')
        .optional()
        .describe(
          'Forescout object id (hostId from listHosts). Give exactly one of ip, mac or id.'
        ),
    })
    .refine(
      (input) =>
        [input.ip, input.mac, input.id].filter((value) => value !== undefined).length === 1,
      {
        message: 'getHost needs exactly one of ip, mac or id',
      }
    )
);
export type GetHostInput = z.infer<typeof GetHostInputSchema>;

export const ListPoliciesInputSchema = lazySchema(() => z.object({}));
export type ListPoliciesInput = z.infer<typeof ListPoliciesInputSchema>;

export const ListHostFieldsInputSchema = lazySchema(() =>
  z.object({
    search: z
      .string()
      .trim()
      .max(256)
      .optional()
      .describe(
        'Optional case-insensitive term matched against each field name, label, description and type, for example "logged" or "netfunc".'
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_HOST_FIELDS)
      .default(DEFAULT_HOST_FIELDS)
      .describe(
        `Maximum number of host fields returned (default ${DEFAULT_HOST_FIELDS}, at most ${MAX_HOST_FIELDS}). Forescout can define more than a thousand; use search to narrow them.`
      ),
  })
);
export type ListHostFieldsInput = z.infer<typeof ListHostFieldsInputSchema>;
