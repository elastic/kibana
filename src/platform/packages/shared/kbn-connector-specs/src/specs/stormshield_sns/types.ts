/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** One year. Our own guard against a mistyped duration: Stormshield documents no upper bound. */
export const MAX_BAN_SECONDS = 31_536_000;

/** A single IPv4 or IPv6 host address. Prefixes and ranges are refused. */
export const SingleIpSchema = lazySchema(() =>
  z
    .union([z.ipv4().max(15), z.ipv6().max(45)], {
      error: 'Use one IPv4 or IPv6 address, without a prefix or a range.',
    })
    .refine((value) => value !== '0.0.0.0' && value !== '255.255.255.255' && value !== '::', {
      message: 'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::',
    })
);

const IPV4_RANGE_PATTERN = /^\d+\.\d+\.\d+\.\d+-\d+\.\d+\.\d+\.\d+$/;
const IPV6_RANGE_PATTERN = /^[0-9a-fA-F:]+-[0-9a-fA-F:]+$/;

/** A `start-end` range: the vendor pattern of one family, with both bounds validated. */
const ipRange = (ip: z.ZodType, pattern: RegExp, maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .regex(pattern)
    .refine((value) => value.split('-').every((bound) => ip.safeParse(bound).success));

/** A single address or a `start-end` range, as the ban list stores them. */
export const IpOrRangeSchema = lazySchema(() =>
  z.union(
    [
      z.ipv4().max(15),
      z.ipv6().max(45),
      ipRange(z.ipv4(), IPV4_RANGE_PATTERN, 31),
      ipRange(z.ipv6(), IPV6_RANGE_PATTERN, 79),
    ],
    {
      error:
        'Use one IPv4 or IPv6 address, or a start-end range of one family, for example 203.0.113.20-203.0.113.30.',
    }
  )
);

export const ListBannedIpsInputSchema = lazySchema(() => z.object({}).strict());

export const GetIpBanStatusInputSchema = lazySchema(() =>
  z
    .object({
      address: SingleIpSchema.describe(
        'Address to look up: a single IPv4 or IPv6 address, for example 203.0.113.10 or 2001:db8::10. Write an IPv4 address in its IPv4 form, not as ::ffff:203.0.113.10. Ranges and prefixes are refused.'
      ),
    })
    .strict()
);
export type GetIpBanStatusInput = z.infer<typeof GetIpBanStatusInputSchema>;

export const BanIpInputSchema = lazySchema(() =>
  z
    .object({
      address: SingleIpSchema.describe(
        'Address to ban: a single IPv4 or IPv6 address, for example 203.0.113.10 or 2001:db8::10. Write an IPv4 address in its IPv4 form, not as ::ffff:203.0.113.10. Ranges, prefixes, 0.0.0.0, 255.255.255.255 and :: are refused.'
      ),
      durationSeconds: z
        .int()
        .min(1)
        .max(MAX_BAN_SECONDS)
        .describe('How long the ban lasts, in seconds, for example 3600 for one hour.'),
    })
    .strict()
);
export type BanIpInput = z.infer<typeof BanIpInputSchema>;

export const UnbanIpInputSchema = lazySchema(() =>
  z
    .object({
      address: IpOrRangeSchema.describe(
        'Entry to remove from the ban list: a single IPv4 or IPv6 address, or a start-end range of one family, for example 203.0.113.20-203.0.113.30. Write an IPv4 address in its IPv4 form, not as ::ffff:203.0.113.10.'
      ),
    })
    .strict()
);
export type UnbanIpInput = z.infer<typeof UnbanIpInputSchema>;
