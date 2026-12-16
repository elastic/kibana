/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const isNotBlank = (value: string) => value.trim().length > 0;

/** A MAC address of 12 hex digits: plain, or with one kind of separator (colons, dashes or dots). */
const MAC_FORMS =
  /^(?:[0-9a-f]{2}([:-]?)(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})$/i;

/** Forescout matches endpoints by lower-case hex, and DEX accepted the colon form. */
const toColonMac = (mac: string): string =>
  (mac.replace(/[:.-]/g, '').toLowerCase().match(/.{2}/g) ?? []).join(':');

/** A name or value sent as is (no trimming, no case change); blank values are refused. */
const text = (max: number) =>
  z.string().min(1).max(max).refine(isNotBlank, { message: 'Must not be blank' });

const PropertySchema = lazySchema(() =>
  z
    .object({
      name: text(128).describe(
        'DEX property name as defined in Forescout, for example dex_risk_level'
      ),
      values: z
        .array(text(1024))
        .min(1)
        .max(100)
        .describe('Values to set; one value for a single-value property'),
    })
    .strict()
);

const CompositeFieldSchema = lazySchema(() =>
  z
    .object({
      name: text(128).describe('Name of the field in the composite property'),
      value: text(1024).describe('Value of the field'),
    })
    .strict()
);

const CompositeRowSchema = lazySchema(() =>
  z
    .object({
      fields: z.array(CompositeFieldSchema).min(1).max(50).describe('Fields of one row'),
    })
    .strict()
);

const CompositePropertySchema = lazySchema(() =>
  z
    .object({
      name: text(128).describe('DEX composite property name as defined in Forescout'),
      rows: z.array(CompositeRowSchema).min(1).max(50).describe('Rows to set'),
    })
    .strict()
);

export const UpdateHostFieldsInputSchema = lazySchema(() =>
  z
    .object({
      hostKeyType: z
        .enum(['ip', 'mac'])
        .default('ip')
        .describe('How the endpoint is identified: ip (default) or mac'),
      hostKey: z
        .string()
        .max(17)
        .describe(
          'IPv4 address of the endpoint, for example 10.0.0.5, or its MAC address when hostKeyType is mac, for example 00:50:56:a1:b2:c3 or 005056a1b2c3 as listHosts returns it'
        ),
      properties: z
        .array(PropertySchema)
        .max(50)
        .optional()
        .describe('Host properties to set, each with a name and its values'),
      compositeProperties: z
        .array(CompositePropertySchema)
        .max(20)
        .optional()
        .describe('Composite (table) host properties to set, each with a name and its rows'),
    })
    .strict()
    .overwrite((input) =>
      input.hostKeyType === 'mac' && MAC_FORMS.test(input.hostKey)
        ? { ...input, hostKey: toColonMac(input.hostKey) }
        : input
    )
    .refine(
      ({ hostKeyType, hostKey }) =>
        (hostKeyType === 'mac' ? z.mac() : z.ipv4()).safeParse(hostKey).success,
      {
        message: 'hostKey must be an IPv4 address, or a MAC address when hostKeyType is mac',
        path: ['hostKey'],
      }
    )
    .refine(
      ({ properties, compositeProperties }) =>
        (properties?.length ?? 0) + (compositeProperties?.length ?? 0) > 0,
      {
        message: 'updateHostFields needs at least one entry in properties or compositeProperties',
        path: ['properties'],
      }
    )
);
export type UpdateHostFieldsInput = z.infer<typeof UpdateHostFieldsInputSchema>;

export const AddHostsToListInputSchema = lazySchema(() =>
  z
    .object({
      lists: z
        .array(text(128))
        .min(1)
        .max(20)
        .describe('Names of existing Forescout lists, for example Blocked Hosts'),
      values: z
        .array(text(256))
        .min(1)
        .max(500)
        .describe(
          'Values to add to every named list: IP addresses, MAC addresses, user names or other list items'
        ),
    })
    .strict()
);
export type AddHostsToListInput = z.infer<typeof AddHostsToListInputSchema>;

export const RemoveHostsFromListInputSchema = lazySchema(() =>
  z
    .object({
      lists: z
        .array(text(128))
        .min(1)
        .max(20)
        .describe('Names of existing Forescout lists, for example Blocked Hosts'),
      values: z
        .array(text(256))
        .min(1)
        .max(500)
        .describe('Values to remove from every named list; at least one is required'),
    })
    .strict()
);
export type RemoveHostsFromListInput = z.infer<typeof RemoveHostsFromListInputSchema>;
