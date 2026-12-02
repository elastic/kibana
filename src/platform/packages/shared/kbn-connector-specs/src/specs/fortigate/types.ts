/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEFAULT_LIST_COUNT,
  MAX_FILTER,
  MAX_OBJECT_NAME,
  MAX_PAGE_SIZE,
  MAX_POLICY_ID,
  MAX_START,
  MAX_VDOM_NAME,
} from './constants';

/** A string that must carry a real value: a blank or whitespace-only value is refused. */
export const nonBlankString = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value.trim() !== '', { message: 'must not be blank or whitespace only' });

export const VDOM_DESCRIPTION =
  'Virtual domain the call runs in, for example root. Case-sensitive and sent exactly as given: a wrong-case name is refused in the same way as an unknown one. Leave it out to use the default virtual domain of the API administrator.';

export const vdomField = () => nonBlankString(MAX_VDOM_NAME).optional().describe(VDOM_DESCRIPTION);

export const startField = () =>
  z
    .int()
    .min(0)
    .max(MAX_START)
    .optional()
    .describe(
      'Index of the first entry to return. For the next page send this start plus the number of entries the previous call returned (the result reports it as nextStart). Do not send the returned nextIdx: it is a table index, not a cursor.'
    );

export const countField = () =>
  z
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe(
      `Largest number of entries this call may return (1 to ${MAX_PAGE_SIZE}). Defaults to ${DEFAULT_LIST_COUNT} when it is not given, so one result stays small enough to hand to an agent. One page is read per call; the connector never pages by itself.`
    );

export const filterField = () =>
  z
    .string()
    .max(MAX_FILTER)
    .optional()
    .describe(
      'FortiOS filter expression applied by the unit, for example name=@block to match names containing "block".'
    );

export const formatField = () =>
  z
    .string()
    .max(MAX_FILTER)
    .optional()
    .describe(
      'Pipe-separated list of fields to return, for example name|comment, to keep the response small.'
    );

export const objectNameField = (what: string) =>
  nonBlankString(MAX_OBJECT_NAME).describe(
    `${what} Up to ${MAX_OBJECT_NAME} characters. Names may contain spaces or a slash and are percent-encoded by the connector.`
  );

export const TestConnectivityInputSchema = lazySchema(() =>
  z.object({ vdom: vdomField() }).strict()
);
export type TestConnectivityInput = z.infer<typeof TestConnectivityInputSchema>;

export const ListVdomsInputSchema = lazySchema(() =>
  z
    .object({
      scope: z
        .enum(['global'])
        .optional()
        .describe(
          'Send global to read the list from the global scope on a unit with several virtual domains. Leave it out to read it in the domain of the API administrator.'
        ),
      start: startField(),
      count: countField(),
    })
    .strict()
);
export type ListVdomsInput = z.infer<typeof ListVdomsInputSchema>;

export const ListFirewallAddressesInputSchema = lazySchema(() =>
  z
    .object({
      name: z
        .string()
        .min(1)
        .max(MAX_OBJECT_NAME)
        .optional()
        .describe(
          'Address object name. Given, the call reads that one object; left out, it lists the table.'
        ),
      vdom: vdomField(),
      filter: filterField(),
      format: formatField(),
      start: startField(),
      count: countField(),
    })
    .strict()
);
export type ListFirewallAddressesInput = z.infer<typeof ListFirewallAddressesInputSchema>;

export const ListAddressGroupsInputSchema = lazySchema(() =>
  z
    .object({
      name: z
        .string()
        .min(1)
        .max(MAX_OBJECT_NAME)
        .optional()
        .describe(
          'Address group name. Given, the call reads that one group with its members; left out, it lists every group.'
        ),
      vdom: vdomField(),
      filter: filterField(),
      format: formatField(),
      start: startField(),
      count: countField(),
    })
    .strict()
);
export type ListAddressGroupsInput = z.infer<typeof ListAddressGroupsInputSchema>;

export const ListFirewallPoliciesInputSchema = lazySchema(() =>
  z
    .object({
      policyid: z
        .int()
        .min(0)
        .max(MAX_POLICY_ID)
        .optional()
        .describe(
          'Policy id. Given, the call reads that one policy; left out, it lists them in evaluation order.'
        ),
      vdom: vdomField(),
      filter: filterField(),
      format: formatField(),
      start: startField(),
      count: countField(),
    })
    .strict()
);
export type ListFirewallPoliciesInput = z.infer<typeof ListFirewallPoliciesInputSchema>;

export const ListBannedIpsInputSchema = lazySchema(() =>
  z
    .object({
      vdom: vdomField(),
      start: startField(),
      count: z
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .optional()
        .describe(
          `Largest number of ban entries to return (1 to ${MAX_PAGE_SIZE}). Defaults to ${DEFAULT_LIST_COUNT}. The unit sends its whole ban list; when more entries remain, limitReached is true and nextStart gives the start of the next page.`
        ),
    })
    .strict()
);
export type ListBannedIpsInput = z.infer<typeof ListBannedIpsInputSchema>;

export const ListUrlFilterEntriesInputSchema = lazySchema(() =>
  z
    .object({
      urlFilterId: z
        .int()
        .min(1)
        .max(MAX_POLICY_ID)
        .optional()
        .describe(
          'URL filter table id, the same input name the blockUrl action uses. Given, the call reads that one table with its entries; left out, it lists every table.'
        ),
      vdom: vdomField(),
      filter: filterField(),
      start: startField(),
      count: countField(),
    })
    .strict()
);
export type ListUrlFilterEntriesInput = z.infer<typeof ListUrlFilterEntriesInputSchema>;
