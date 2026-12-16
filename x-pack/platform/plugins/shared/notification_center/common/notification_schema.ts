/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, isoDateTime, lazySchema } from '@kbn/zod';
import { isInternalURL } from '@kbn/std';
import {
  NOTIFICATION_NAMESPACES,
  isRegisteredNotificationRef,
} from './notification_registry_utils';
import type { Severity } from './types';
import { TITLE_SEGMENT_STYLES } from './rich_title';

/**
 * Visibility window per severity tier, in days.
 * The longest TTL must stay within the data stream's 180d retention ceiling.
 */
export const SEVERITY_TTL_DAYS: Record<Severity, number> = {
  info: 30,
  warning: 60,
  error: 180,
  critical: 180,
};

/** Severity members, exported so producers reference `SEVERITY.warning` rather than a raw string. */
export const SEVERITY = {
  info: 'info',
  warning: 'warning',
  error: 'error',
  critical: 'critical',
} as const;

/** Severity tiers, low→high; array order is load-bearing for retention. */
export const SEVERITIES = [
  SEVERITY.info,
  SEVERITY.warning,
  SEVERITY.error,
  SEVERITY.critical,
] as const;

/**
 * Severities grouped by TTL window (days). Used for queries against the notifications
 * data stream and the cleanup task. Query will build one clause per time window.
 * e.g. 'error' and 'critical' both have a TTL of 180 days
 */
export const SEVERITY_TTL_GROUPS: ReadonlyMap<number, Severity[]> = SEVERITIES.reduce(
  (groups, severity) => {
    const days = SEVERITY_TTL_DAYS[severity];
    groups.set(days, [...(groups.get(days) ?? []), severity]);
    return groups;
  },
  new Map<number, Severity[]>()
);

/** Longest severity TTL. Unknown/future tiers fall back to it so they are never hidden early. */
export const MAX_SEVERITY_TTL_DAYS = Math.max(...Object.values(SEVERITY_TTL_DAYS));

/** Who produced the notification. Distinct from the target `profile_uid`. */
export const notificationSenderSchema = lazySchema(() =>
  z
    .object({
      /** Stable id of the producing principal: a profile uid or a component id. */
      id: z.string().min(1).max(256),
      /** Display name captured at send time. */
      name: z.string().min(1).max(256).optional(),
    })
    .strict()
);

/** A run of title text; `style` is optional so unstyled runs stay compact. */
export const titleSegmentSchema = lazySchema(() =>
  z
    .object({
      text: z.string().min(1).max(256),
      style: z.enum(TITLE_SEGMENT_STYLES).optional(),
    })
    .strict()
);

const profileUidSchema = lazySchema(() => z.string().min(1).max(256));

/** Upper bound on recipients of one notification. Larger audiences need space-level targeting. */
export const MAX_PROFILE_UIDS = 100;

/** Sentinel in `space_ids` meaning the notification is visible in every space. */
export const ALL_SPACES = '*' as const;

const internalLinkSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(200)
    .refine((value) => value.startsWith('/') && isInternalURL(value), {
      message: 'link must be an internal path starting with a single "/"',
    })
);

const locatorParamValueSchema = lazySchema(() =>
  z.union([z.string().max(500), z.number(), z.boolean()])
);

/** Locator the UI navigates through. `id` is a registered share locator, such as `SEARCH_INFERENCE_ENDPOINTS`. */
export const ctaLocatorSchema = lazySchema(() =>
  z
    .object({
      id: z.string().min(1).max(200),
      params: z.record(z.string().min(1).max(64), locatorParamValueSchema).optional(),
    })
    .strict()
    .superRefine((locator, ctx) => {
      const count = locator.params ? Object.keys(locator.params).length : 0;
      if (count > 20) {
        ctx.addIssue({
          code: 'custom',
          path: ['params'],
          message: 'locator params cannot exceed 20 entries',
        });
      }
    })
);

/**
 * Call-to-action. `link` is an internal path (open-redirect guard). `locator` is
 * preferred by the UI when both are set. At least one of them is required.
 */
export const ctaSchema = lazySchema(() =>
  z
    .object({
      link: internalLinkSchema.optional(),
      linkText: z.string().min(1).max(200),
      locator: ctaLocatorSchema.optional(),
    })
    .strict()
    .superRefine((cta, ctx) => {
      if (!cta.link && !cta.locator) {
        ctx.addIssue({
          code: 'custom',
          message: 'cta requires an internal link or a locator',
        });
      }
    })
);

/** Upper bound on addresses per recipient list of one email channel. */
export const MAX_EMAIL_RECIPIENTS = 100;

const emailAddressSchema = lazySchema(() => z.string().min(3).max(512));

/**
 * Email delivery channel, shaped after the `.email` connector params (`to`,
 * `subject`, `message`, `messageHTML`). The connector itself is chosen by the `notifications`
 * plugin, so producers never name one. `profile_uid` is resolved to addresses through user
 * profiles. When no recipient is given the notification's own `profile_uid` is used.
 * `subject` and `message` default to the notification title and call to action.
 */
export const emailChannelSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('email'),
      to: z.array(emailAddressSchema).min(1).max(MAX_EMAIL_RECIPIENTS).optional(),
      profile_uid: z.array(profileUidSchema).min(1).max(MAX_PROFILE_UIDS).optional(),
      subject: z.string().min(1).max(998).optional(),
      message: z.string().min(1).max(20000).optional(),
      messageHTML: z.string().min(1).max(100000).nullable().optional(),
    })
    .strict()
);

/** Delivery channels a producer can request besides the in-app bell. Extend the union per channel. */
export const notificationChannelSchema = lazySchema(() => emailChannelSchema);

/** Channels per submission; one entry per channel type is enough. */
export const MAX_CHANNELS = 4;

/** Idempotency key; see notification_id.ts for the ID conventions. */
export const notificationIdSchema = z.string().min(1).max(512);

/**
 * Field shape shared by the write and read schemas. `namespace` and `type` are
 * both drawn from the notification registry
 */
const notificationObject = lazySchema(() =>
  z
    .object({
      notification_id: notificationIdSchema,
      /** Occurrence time, set by NC for `timeseries` notification kind */
      event_timestamp: isoDateTime().optional(),
      /** Registry namespace that owns this notification, e.g. `inference`. */
      namespace: z.enum(NOTIFICATION_NAMESPACES),
      /** Registry type within `namespace`, e.g. `modelStatus` */
      type: z.string().min(1).max(64),
      /** Plain-text title. Always complete; search, email and accessible labels read this. */
      title: z.string().min(1).max(256),
      /** Optional styled runs of `title`. Their text must join to exactly `title`. */
      title_segments: z.array(titleSegmentSchema).min(1).max(32).optional(),
      severity: z.enum(SEVERITIES).default('info'),
      cta: ctaSchema.optional(),
      /** Who produced this notification. */
      sender: notificationSenderSchema.optional(),
      /**
       * Recipients. Stored as a keyword array, so a `term` filter matches any element.
       * Absent means the notification is system-level and not addressed to anyone.
       */
      profile_uid: z.array(profileUidSchema).min(1).max(MAX_PROFILE_UIDS).optional(),
      /**
       * Target spaces. `['*']` (`ALL_SPACES`) means every space; submit writes it when the producer
       * omits the field. `*` cannot be combined with named spaces.
       */
      space_ids: z
        .array(z.string().min(1).max(1024))
        .min(1)
        .max(100)
        .refine((ids) => !ids.includes(ALL_SPACES) || ids.length === 1, {
          message: `"${ALL_SPACES}" cannot be combined with other space ids`,
        })
        .optional(),
    })
    .strict()
);

/**
 * The assembled write payload, validated before append.
 * The `(namespace, type)` pair must be registered in the NOTIFICATION_REGISTRY.
 */
export const notificationWriteSchema = lazySchema(() =>
  notificationObject.superRefine((value, ctx) => {
    if (value.title_segments && value.title_segments.map((s) => s.text).join('') !== value.title) {
      ctx.addIssue({
        code: 'custom',
        path: ['title_segments'],
        message: 'title_segments must join to exactly the title',
      });
    }
    if (!isRegisteredNotificationRef(value.namespace, value.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        message: `type "${value.type}" is not registered under namespace "${value.namespace}"`,
      });
    }
  })
);

/**
 * Shape of a notification stored in the NC data stream.
 * `loose()` ensures reads don't fail for outdated documents.
 */
export const notificationReadSchema = lazySchema(() =>
  notificationObject
    .extend({
      /** Ingest time, stamped on write by NC — never producer-supplied. */
      '@timestamp': isoDateTime(),
      namespace: z.string().min(1).max(64),
      type: z.string().min(1).max(64),
      // Catch unknown severity tiers that may be added in the future
      severity: z.enum(SEVERITIES).default('info').catch('info'),
      // Styles added in the future degrade to plain text instead of failing the read
      title_segments: z
        .array(
          z.object({
            text: z.string(),
            style: z.enum(TITLE_SEGMENT_STYLES).optional().catch(undefined),
          })
        )
        .optional(),
    })
    .loose()
);

/**
 * Read-path query params. Used primarily at the HTTP GET route boundary.
 *`queryNotifications` re-parses it for extra validation.
 */
export const notificationQueryParamsSchema = z
  .object({
    namespace: z.string().min(1).max(64).optional(),
    type: z.string().min(1).max(64).optional(),
    from: isoDateTime().optional(),
    to: isoDateTime().optional(),
  })
  .strict();
