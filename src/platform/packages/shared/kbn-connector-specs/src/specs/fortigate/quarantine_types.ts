/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_IP_BATCH, MAX_START } from './constants';
import { vdomField } from './types';

/** A single IPv4 or IPv6 host address; prefixes and ranges are refused. */
export const SingleIpSchema = lazySchema(() =>
  z
    .union([z.ipv4().max(45), z.ipv6().max(45)])
    .refine((value) => value !== '0.0.0.0' && value !== '255.255.255.255' && value !== '::', {
      message: 'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::',
    })
);

const addressListField = (what: string) =>
  z.array(SingleIpSchema).min(1).max(MAX_IP_BATCH).describe(what);

export const BanIpInputSchema = lazySchema(() =>
  z
    .object({
      ipAddresses: addressListField(
        `Addresses to quarantine, at most ${MAX_IP_BATCH}. Each item is a single IPv4 or IPv6 address, for example 203.0.113.10; prefixes, ranges, 0.0.0.0 and 255.255.255.255 are refused before anything is sent. All addresses go in one request.`
      ),
      expiry: z
        .int()
        .min(0)
        .max(MAX_START)
        .optional()
        .describe(
          'How long the ban lasts, in seconds, for example 3600 for one hour. 0 or no value means the ban stays until it is cleared.'
        ),
      vdom: vdomField(),
    })
    .strict()
);
export type BanIpInput = z.infer<typeof BanIpInputSchema>;

export const UnbanIpInputSchema = lazySchema(() =>
  z
    .object({
      ipAddresses: addressListField(
        `Addresses to clear from the quarantine ban list, at most ${MAX_IP_BATCH}. At least one address is required: the whole ban list can never be cleared through this action.`
      ),
      vdom: vdomField(),
    })
    .strict()
);
export type UnbanIpInput = z.infer<typeof UnbanIpInputSchema>;
