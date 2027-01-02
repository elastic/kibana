/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** A bouncer reads the blocks at an interval, so a shorter block could end before it is applied. */
const MIN_BLOCK_SECONDS = 60;
/** One year. Our own guard against a mistyped duration: CrowdSec has no upper bound. */
const MAX_BLOCK_SECONDS = 31_536_000;
/** Our own limit: CrowdSec takes longer texts. */
const MAX_TEXT_LENGTH = 255;

export const DEFAULT_ALERT_LIMIT = 20;
/** The default page of CrowdSec. */
const MAX_ALERT_LIMIT = 100;

/** Minutes, hours or days. CrowdSec answers 500 to a date. */
const DURATION_PATTERN = /^\d{1,5}[mhd]$/;

// The longest valid texts: IPv4 15, IPv4 CIDR 18, IPv4-mapped IPv6 45 and IPv6 CIDR 49 characters.
const ipOrCidrField = () =>
  z.union([z.ipv4().max(15), z.ipv6().max(45), z.cidrv4().max(18), z.cidrv6().max(49)]);

/** CrowdSec takes 0.0.0.0/0, which would block everything, so a block has a widest range. */
const blockIpField = () =>
  ipOrCidrField()
    .refine(
      (value) => {
        const [, prefix] = value.split('/');
        return prefix === undefined || Number(prefix) >= (value.includes(':') ? 16 : 8);
      },
      { message: 'A CIDR must be /8 or longer for IPv4 and /16 or longer for IPv6' }
    )
    .refine((value) => value !== '0.0.0.0' && value !== '255.255.255.255' && value !== '::', {
      message: 'Use a routable address, not 0.0.0.0, 255.255.255.255 or ::',
    });

const durationField = () =>
  z.string().max(6).regex(DURATION_PATTERN, 'Use minutes, hours or days, for example 24h');

export const IpInputSchema = lazySchema(() =>
  z.strictObject({
    ip: ipOrCidrField().describe('IPv4 or IPv6 address or CIDR range, for example 192.0.2.10.'),
  })
);
export type IpInput = z.infer<typeof IpInputSchema>;

export const SearchAlertsInputSchema = lazySchema(() =>
  z.strictObject({
    source: ipOrCidrField()
      .optional()
      .describe('Exact address or CIDR range that caused the alert.'),
    scenario: z
      .string()
      .min(1)
      .max(MAX_TEXT_LENGTH)
      .optional()
      .describe('Exact name of the scenario, for example crowdsecurity/ssh-bf.'),
    since: durationField()
      .optional()
      .describe(
        'Only the alerts that started within this duration, for example 24h or 7d. Not a date.'
      ),
    until: durationField()
      .optional()
      .describe(
        'Only the alerts that started more than this duration ago, for example 24h. Not a date.'
      ),
    activeOnly: z
      .boolean()
      .optional()
      .describe('Set to true to keep only the alerts with an active decision.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_ALERT_LIMIT)
      .default(DEFAULT_ALERT_LIMIT)
      .describe('Maximum number of alerts, 1 to 100. Defaults to 20.'),
  })
);
export type SearchAlertsInput = z.infer<typeof SearchAlertsInputSchema>;

export const AlertIdInputSchema = lazySchema(() =>
  z.strictObject({
    // A workflow can pass the ID as text.
    alertId: z.coerce
      .number()
      .int()
      .min(1)
      .describe('Alert ID, from blockIp, searchAlerts or getIpBlockStatus.'),
  })
);
export type AlertIdInput = z.infer<typeof AlertIdInputSchema>;

export const BlockIpInputSchema = lazySchema(() =>
  z.strictObject({
    ip: blockIpField().describe(
      'IPv4 or IPv6 address or CIDR range, for example 192.0.2.10 or 198.51.100.0/24. A range needs /8 or longer (IPv4) or /16 or longer (IPv6). Write an IPv4 address or range in its IPv4 form, not as ::ffff:192.0.2.10 or ::ffff:198.51.100.0/120, otherwise the block may not stop IPv4 traffic, and CrowdSec reads such a range as a single address. 0.0.0.0, 255.255.255.255 and :: are refused.'
    ),
    durationSeconds: z
      .int()
      .min(MIN_BLOCK_SECONDS)
      .max(MAX_BLOCK_SECONDS)
      .describe('Duration of the block in seconds, from 60 (one minute) to 31536000 (one year).'),
    reason: z
      .string()
      .min(1)
      .max(MAX_TEXT_LENGTH)
      .describe('Reason of the block, shown in CrowdSec as the scenario and the message.'),
  })
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const UnblockIpInputSchema = lazySchema(() =>
  z.strictObject({
    ip: ipOrCidrField().describe(
      'IPv4 or IPv6 address, or CIDR range written exactly as it was blocked.'
    ),
  })
);
