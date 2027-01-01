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
  DATETIME_MAX_LENGTH,
  DEFAULT_VAP_PAGE_SIZE,
  ID_MAX_LENGTH,
  INTERVAL_MAX_LENGTH,
  MAX_DECODE_URL_LENGTH,
  MAX_DECODE_URLS,
  MAX_PAGE,
  MAX_PAGE_SIZE,
  MAX_SINCE_SECONDS,
  MAX_VAP_PAGE_SIZE,
  PEOPLE_WINDOWS,
  THREAT_STATUSES,
  THREAT_TYPES,
} from './constants';

/** A trimmed, non-empty identifier that is placed in a URL path as one encoded segment. */
const pathId = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(ID_MAX_LENGTH)
    .refine((value) => value !== '.' && value !== '..', {
      message: 'The id must not be a dot segment',
    })
    .describe(description);

const queryId = (description: string) =>
  z.string().trim().min(1).max(ID_MAX_LENGTH).describe(description);

const WINDOW_KEYS = ['interval', 'sinceSeconds', 'sinceTime'] as const;

export const SiemInputSchema = lazySchema(() =>
  z
    .object({
      interval: z
        .string()
        .trim()
        .min(1)
        .max(INTERVAL_MAX_LENGTH)
        .optional()
        .describe(
          'ISO 8601 interval of when TAP recorded the events, 30 seconds to 1 hour, at most 7 days back: start/end, duration/end or start/duration, e.g. 2026-12-01T10:00:00Z/2026-12-01T11:00:00Z or PT30M/2026-12-01T11:00:00Z.'
        ),
      sinceSeconds: z
        .number()
        .int()
        .min(1)
        .max(MAX_SINCE_SECONDS)
        .optional()
        .describe(
          `Window of the last N seconds, 1 to ${MAX_SINCE_SECONDS}, e.g. 3600 for the last hour.`
        ),
      sinceTime: z.iso
        .datetime({ offset: true })
        .max(DATETIME_MAX_LENGTH)
        .optional()
        .describe(
          'Start of a window that ends now, within the last hour, e.g. 2026-12-01T10:00:00Z; TAP answers 400 for an older time.'
        ),
      threatType: z
        .enum(THREAT_TYPES)
        .optional()
        .describe('Only events of this threat type: url, attachment or messageText. Omit for all.'),
      threatStatus: z
        .array(z.enum(THREAT_STATUSES))
        .min(1)
        .max(THREAT_STATUSES.length)
        .optional()
        .describe(
          'Only events whose threat has one of these statuses: active, cleared, falsePositive. Omit for active and cleared.'
        ),
    })
    .refine((input) => WINDOW_KEYS.filter((key) => input[key] !== undefined).length === 1, {
      message: 'Give exactly one of interval, sinceSeconds or sinceTime',
    })
);
export type SiemInput = z.infer<typeof SiemInputSchema>;

export const ThreatSummaryInputSchema = lazySchema(() =>
  z.object({
    threatId: pathId('Threat id from an event, e.g. a 64-character hex string.'),
  })
);
export type ThreatSummaryInput = z.infer<typeof ThreatSummaryInputSchema>;

export const ForensicsInputSchema = lazySchema(() =>
  z
    .object({
      threatId: queryId('Threat id to get forensics for. Give threatId or campaignId.').optional(),
      campaignId: queryId(
        'Campaign id to get forensics for. Give threatId or campaignId.'
      ).optional(),
      includeCampaignForensics: z
        .boolean()
        .optional()
        .describe(
          'With threatId only: also return the forensics of the campaign the threat belongs to.'
        ),
    })
    .refine((input) => (input.threatId === undefined) !== (input.campaignId === undefined), {
      message: 'Give exactly one of threatId or campaignId',
    })
    .refine((input) => input.includeCampaignForensics === undefined || !input.campaignId, {
      message: 'includeCampaignForensics can only be used with threatId',
    })
);
export type ForensicsInput = z.infer<typeof ForensicsInputSchema>;

export const ListCampaignIdsInputSchema = lazySchema(() =>
  z.object({
    interval: z
      .string()
      .trim()
      .min(1)
      .max(INTERVAL_MAX_LENGTH)
      .describe(
        'ISO 8601 interval in which the campaigns were active, 30 seconds to 1 day, e.g. P1D/2026-12-01T00:00:00Z.'
      ),
    size: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .optional()
      .describe(`Campaigns per page, 1 to ${MAX_PAGE_SIZE} (default 100).`),
    page: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE)
      .optional()
      .describe(`1-based page number, 1 to ${MAX_PAGE} (default 1).`),
  })
);
export type ListCampaignIdsInput = z.infer<typeof ListCampaignIdsInputSchema>;

export const GetCampaignInputSchema = lazySchema(() =>
  z.object({
    campaignId: pathId('Campaign id from listCampaignIds or an event.'),
  })
);
export type GetCampaignInput = z.infer<typeof GetCampaignInputSchema>;

const peopleWindow = () =>
  z
    .number()
    .int()
    .refine((v) => (PEOPLE_WINDOWS as readonly number[]).includes(v), {
      message: 'window must be 14, 30 or 90',
    })
    .describe('Look-back window in days: 14, 30 or 90.');

export const VeryAttackedPeopleInputSchema = lazySchema(() =>
  z.object({
    window: peopleWindow(),
    size: z
      .number()
      .int()
      .min(1)
      .max(MAX_VAP_PAGE_SIZE)
      .default(DEFAULT_VAP_PAGE_SIZE)
      .describe(`Users per page, 1 to ${MAX_VAP_PAGE_SIZE} (default ${DEFAULT_VAP_PAGE_SIZE}).`),
    page: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE)
      .optional()
      .describe(`1-based page number, 1 to ${MAX_PAGE} (default 1).`),
  })
);
export type VeryAttackedPeopleInput = z.infer<typeof VeryAttackedPeopleInputSchema>;

export const TopClickersInputSchema = lazySchema(() =>
  z.object({
    window: peopleWindow(),
    size: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .optional()
      .describe(`Users per page, 1 to ${MAX_PAGE_SIZE} (default 100).`),
    page: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE)
      .optional()
      .describe(`1-based page number, 1 to ${MAX_PAGE} (default 1).`),
  })
);
export type TopClickersInput = z.infer<typeof TopClickersInputSchema>;

export const DecodeUrlInputSchema = lazySchema(() =>
  z.object({
    urls: z
      .array(z.string().trim().min(1).max(MAX_DECODE_URL_LENGTH))
      .min(1)
      .max(MAX_DECODE_URLS)
      .describe(
        `Rewritten URL Defense links to decode, 1 to ${MAX_DECODE_URLS}, each up to ${MAX_DECODE_URL_LENGTH} characters.`
      ),
  })
);
export type DecodeUrlInput = z.infer<typeof DecodeUrlInputSchema>;
