/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_ITEMS, MAX_NAME, MAX_REGISTRATIONS, MAX_TAG_TIMEOUT } from './constants';
import { ipField, listWindowFields } from './types';

const tagsField = (what: string) =>
  z.array(z.string().min(1).max(MAX_NAME)).min(1).max(MAX_ITEMS).describe(what);

const timeoutField = () =>
  z
    .int()
    .min(0)
    .max(MAX_TAG_TIMEOUT)
    .optional()
    .describe(
      'Seconds until the registration expires, 0 to 2592000 (30 days). 0 or no value: it never expires.'
    );

const userField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(MAX_NAME)
    .describe('User name as User-ID knows it, for example example\\jdoe');

export const RegisterIpTagInputSchema = lazySchema(() =>
  z
    .object({
      ip: ipField('One IPv4 or IPv6 address, for example 192.0.2.10'),
      tags: tagsField('Tags to register the address to, for example ["bad-ip"]'),
      timeoutSeconds: timeoutField(),
    })
    .strict()
);
export type RegisterIpTagInput = z.infer<typeof RegisterIpTagInputSchema>;

export const UnregisterIpTagInputSchema = lazySchema(() =>
  z
    .object({
      ip: ipField('The registered IPv4 or IPv6 address'),
      tags: tagsField('Tags to remove from the address (at least one)'),
    })
    .strict()
);
export type UnregisterIpTagInput = z.infer<typeof UnregisterIpTagInputSchema>;

export const RegisterUserTagInputSchema = lazySchema(() =>
  z
    .object({
      user: userField(),
      tags: tagsField('Tags to register the user to, for example ["risky-user"]'),
      timeoutSeconds: timeoutField(),
    })
    .strict()
);
export type RegisterUserTagInput = z.infer<typeof RegisterUserTagInputSchema>;

export const UnregisterUserTagInputSchema = lazySchema(() =>
  z
    .object({
      user: userField(),
      tags: tagsField('Tags to remove from the user (at least one)'),
    })
    .strict()
);
export type UnregisterUserTagInput = z.infer<typeof UnregisterUserTagInputSchema>;

export const ListRegisteredIpsInputSchema = lazySchema(() =>
  z
    .object({
      ip: ipField('Only this IPv4 or IPv6 address').optional(),
      tag: z
        .string()
        .trim()
        .min(1)
        .max(MAX_NAME)
        .optional()
        .describe('Only registrations that carry this tag, for example bad-ip'),
      ...listWindowFields(MAX_REGISTRATIONS),
    })
    .strict()
);
export type ListRegisteredIpsInput = z.infer<typeof ListRegisteredIpsInputSchema>;

export const ListRegisteredUsersInputSchema = lazySchema(() =>
  z
    .object({
      user: userField().optional(),
      ...listWindowFields(MAX_REGISTRATIONS),
    })
    .strict()
);
export type ListRegisteredUsersInput = z.infer<typeof ListRegisteredUsersInputSchema>;
