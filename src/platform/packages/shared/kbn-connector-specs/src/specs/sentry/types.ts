/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const MAX_SLUG_LENGTH = 200;
const MAX_QUERY_LENGTH = 2000;
const MAX_ID_LENGTH = 64;
const MAX_CURSOR_LENGTH = 1024;
const MAX_RULE_ITEMS = 100;
export const SentryListIssuesInputSchema = lazySchema(() =>
  z.object({
    project: z
      .string()
      .max(MAX_SLUG_LENGTH)
      .optional()
      .describe(
        'Project slug to scope the search to. Omit to search across all projects in the organization.'
      ),
    query: z
      .string()
      .max(MAX_QUERY_LENGTH)
      .optional()
      .describe(
        'Sentry search query, e.g. "is:unresolved" or "is:unresolved level:error". Defaults to "is:unresolved" when omitted.'
      ),
    statsPeriod: z
      .string()
      .max(16)
      .optional()
      .describe(
        'Time window for issue stats, e.g. "24h", "14d". Defaults to Sentry\'s default (14d).'
      ),
    environment: z
      .string()
      .max(MAX_SLUG_LENGTH)
      .optional()
      .describe('Filter to a single environment, e.g. "production".'),
    sort: z
      .enum(['date', 'new', 'trends', 'freq', 'user', 'recommended'])
      .optional()
      .describe(
        'Sort order: date (last seen), new (first seen), trends, freq (event count), user (user count), recommended.'
      ),
    cursor: z
      .string()
      .min(1)
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe(
        'Pagination cursor from a previous listIssues response (nextCursor). Omit for the first page.'
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('Maximum number of issues to return per page (1-100). Defaults to 25.'),
  })
);
export type SentryListIssuesInput = z.infer<typeof SentryListIssuesInputSchema>;

export const SentryGetIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The Sentry issue ID, returned by listIssues.'),
  })
);
export type SentryGetIssueInput = z.infer<typeof SentryGetIssueInputSchema>;

export const SentryResolveIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z.string().min(1).max(MAX_ID_LENGTH).describe('The Sentry issue ID to resolve.'),
    inNextRelease: z
      .boolean()
      .optional()
      .describe(
        'Resolve "in the next release" instead of immediately. Defaults to false (resolve now).'
      ),
  })
);
export type SentryResolveIssueInput = z.infer<typeof SentryResolveIssueInputSchema>;

export const SentryIgnoreIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The Sentry issue ID to ignore (archive).'),
    ignoreDuration: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        'Minutes to ignore the issue for before it resurfaces. Omit to ignore indefinitely.'
      ),
  })
);
export type SentryIgnoreIssueInput = z.infer<typeof SentryIgnoreIssueInputSchema>;

export const SentryUnresolveIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The Sentry issue ID to move back to unresolved.'),
  })
);
export type SentryUnresolveIssueInput = z.infer<typeof SentryUnresolveIssueInputSchema>;

export const SentryAssignIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z.string().min(1).max(MAX_ID_LENGTH).describe('The Sentry issue ID to assign.'),
    assignedTo: z
      .string()
      .min(1)
      .max(320)
      .describe(
        'Who to assign the issue to. Accepts a user\'s primary email, "user:<user-id>", or "team:<team-slug>" to assign to a team. Sentry rejects other formats (e.g. "me" or a bare username) with a 400.'
      ),
  })
);
export type SentryAssignIssueInput = z.infer<typeof SentryAssignIssueInputSchema>;

export const SentryDeleteIssueInputSchema = lazySchema(() =>
  z.object({
    issueId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The Sentry issue ID to permanently delete.'),
  })
);
export type SentryDeleteIssueInput = z.infer<typeof SentryDeleteIssueInputSchema>;

export const SentryListIssueEventsInputSchema = lazySchema(() =>
  z.object({
    issueId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The Sentry issue ID to list events for.'),
    cursor: z
      .string()
      .min(1)
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe(
        'Pagination cursor from a previous listIssueEvents response. Omit for the first page.'
      ),
    full: z
      .boolean()
      .optional()
      .describe(
        'Include full event payloads (stack traces, tags, context) instead of summaries. Defaults to false.'
      ),
  })
);
export type SentryListIssueEventsInput = z.infer<typeof SentryListIssueEventsInputSchema>;

export const SentryGetEventInputSchema = lazySchema(() =>
  z.object({
    project: z
      .string()
      .min(1)
      .max(MAX_SLUG_LENGTH)
      .describe('The project slug the event belongs to.'),
    eventId: z
      .string()
      .max(32)
      .regex(/^[0-9a-f]{32}$/)
      .describe('The 32-character hexadecimal Sentry event ID, returned by listIssueEvents.'),
  })
);
export type SentryGetEventInput = z.infer<typeof SentryGetEventInputSchema>;

export const SentryBulkUpdateIssuesInputSchema = lazySchema(() =>
  z
    .object({
      project: z
        .string()
        .min(1)
        .max(MAX_SLUG_LENGTH)
        .describe('The project slug the issues belong to.'),
      issueIds: z
        .array(z.string().max(MAX_ID_LENGTH).regex(/^\d+$/))
        .min(1)
        .max(100)
        .describe('Numeric issue IDs to update in one call (1-100).'),
      status: z
        .enum(['resolved', 'resolvedInNextRelease', 'unresolved', 'ignored'])
        .optional()
        .describe('New status to apply to all named issues.'),
      assignedTo: z
        .string()
        .max(320)
        .optional()
        .describe(
          'Reassign all named issues to this user\'s primary email, "user:<user-id>", or "team:<team-slug>".'
        ),
    })
    .refine((v) => v.status !== undefined || v.assignedTo !== undefined, {
      message: 'At least one of status or assignedTo must be provided.',
    })
);
export type SentryBulkUpdateIssuesInput = z.infer<typeof SentryBulkUpdateIssuesInputSchema>;

export const SentryListProjectsInputSchema = lazySchema(() =>
  z.object({
    cursor: z
      .string()
      .min(1)
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe(
        'Pagination cursor from a previous listProjects response. Omit for the first page.'
      ),
  })
);
export type SentryListProjectsInput = z.infer<typeof SentryListProjectsInputSchema>;

// The issue events an alert can fire on, from the workflows API's trigger conditions.
export const SENTRY_ALERT_TRIGGERS = [
  'first_seen_event',
  'regression_event',
  'reappeared_event',
  'issue_resolved_trigger',
  'every_event',
] as const;

// Where an alert can notify, from the workflows API's action types.
export const SENTRY_ALERT_ACTION_TYPES = [
  'email',
  'slack',
  'msteams',
  'discord',
  'pagerduty',
  'opsgenie',
  'webhook',
  'sentry_app',
  'jira',
  'jira_server',
  'github',
  'github_enterprise',
] as const;

// Minutes an alert waits before firing again for the same issue, as the workflows API accepts.
export const SENTRY_ALERT_FREQUENCIES = [0, 5, 10, 30, 60, 180, 720, 1440, 10080, 43200] as const;

const alertProjectSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(MAX_SLUG_LENGTH)
    .describe(
      "The project slug. The alert watches the project's issue stream, as a project's issue alert rule did."
    )
);

const monitorIdsSchema = lazySchema(() =>
  z
    .array(z.string().max(MAX_ID_LENGTH).regex(/^\d+$/))
    .min(1)
    .max(MAX_RULE_ITEMS)
    .describe(
      'IDs of the monitors (detectors) the alert watches, for alerts on monitors other than a project issue stream.'
    )
);

const alertTriggersSchema = lazySchema(() =>
  z
    .array(z.enum(SENTRY_ALERT_TRIGGERS))
    .min(1)
    .max(SENTRY_ALERT_TRIGGERS.length)
    .describe(
      'The issue events the alert fires on, any of them: first_seen_event (a new issue), regression_event (a resolved issue comes back), reappeared_event (an archived issue comes back), issue_resolved_trigger, or every_event.'
    )
);

const alertFrequencySchema = lazySchema(() =>
  z
    .union(SENTRY_ALERT_FREQUENCIES.map((minutes) => z.literal(minutes)))
    .describe(
      'Minutes to wait before the alert fires again for the same issue: 0, 5, 10, 30, 60, 180, 720, 1440, 10080 or 43200.'
    )
);

const alertFilterMatchSchema = lazySchema(() =>
  z
    .enum(['all', 'any', 'none'])
    .describe('Whether all, any, or none of the filters must match for the actions to run.')
);

const alertFiltersSchema = lazySchema(() =>
  z
    .array(
      z.looseObject({
        type: z
          .string()
          .min(1)
          .max(200)
          .describe('The filter type, e.g. "issue_priority_greater_or_equal" or "tagged_event".'),
        comparison: z
          .unknown()
          .describe('What the filter compares against; its shape depends on the type.'),
      })
    )
    .max(MAX_RULE_ITEMS)
    .describe(
      "Conditions an issue must meet for the actions to run, in the workflows API's condition format. See Sentry's alerts API docs for the filter types."
    )
);

const alertActionsSchema = lazySchema(() =>
  z
    .array(
      z.object({
        type: z.enum(SENTRY_ALERT_ACTION_TYPES).describe('Where to send the notification.'),
        integrationId: z
          .string()
          .max(MAX_ID_LENGTH)
          .regex(/^\d+$/)
          .optional()
          .describe('The ID of the Sentry integration to notify through. Not needed for email.'),
        config: z
          .record(z.string().max(200), z.unknown())
          .describe(
            'The action target, e.g. {"targetType": "issue_owners"} for email to issue owners, or {"targetType": "specific", "targetIdentifier": "C0123", "targetDisplay": "#alerts"} for a Slack channel.'
          ),
        data: z
          .record(z.string().max(200), z.unknown())
          .default({})
          .describe(
            'Extra settings of the action type, e.g. {"fallthroughType": "ActiveMembers"} for email.'
          ),
      })
    )
    .min(1)
    .max(MAX_RULE_ITEMS)
    .describe(
      "The notifications to send when the alert fires, in the workflows API's action format."
    )
);

export const SentryListAlertsInputSchema = lazySchema(() =>
  z.object({
    project: z
      .string()
      .min(1)
      .max(MAX_SLUG_LENGTH)
      .optional()
      .describe('Only list the alerts of this project slug. Omit to list every alert.'),
    query: z
      .string()
      .min(1)
      .max(MAX_QUERY_LENGTH)
      .optional()
      .describe('Search the alerts, e.g. by name.'),
    cursor: z
      .string()
      .min(1)
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe('Pagination cursor from a previous listAlerts response. Omit for the first page.'),
  })
);
export type SentryListAlertsInput = z.infer<typeof SentryListAlertsInputSchema>;

export const SentryCreateAlertInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().min(1).max(256).describe('Display name for the alert.'),
      project: alertProjectSchema.optional(),
      monitorIds: monitorIdsSchema.optional(),
      triggers: alertTriggersSchema,
      actions: alertActionsSchema,
      filterMatch: alertFilterMatchSchema.default('all'),
      filters: alertFiltersSchema.default([]),
      frequency: alertFrequencySchema.default(30),
      environment: z
        .string()
        .min(1)
        .max(MAX_SLUG_LENGTH)
        .optional()
        .describe('Only fire for events in this environment. Omit for every environment.'),
      enabled: z.boolean().default(true).describe('Whether the alert is enabled.'),
    })
    .refine(({ project, monitorIds }) => (project === undefined) !== (monitorIds === undefined), {
      message: 'Give either project or monitorIds',
    })
);
export type SentryCreateAlertInput = z.infer<typeof SentryCreateAlertInputSchema>;

export const SentryUpdateAlertInputSchema = lazySchema(() =>
  z.object({
    alertId: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .regex(/^\d+$/)
      .describe('The alert ID, returned by listAlerts or createAlert.'),
    name: z.string().min(1).max(256).optional().describe('New display name.'),
    triggers: alertTriggersSchema.optional(),
    actions: alertActionsSchema
      .optional()
      .describe(
        "New notifications. Replaces the alert's actions and filters with one group of these actions and the given filters."
      ),
    filterMatch: alertFilterMatchSchema.optional(),
    filters: alertFiltersSchema.optional(),
    frequency: alertFrequencySchema.optional(),
    environment: z
      .string()
      .min(1)
      .max(MAX_SLUG_LENGTH)
      .nullable()
      .optional()
      .describe('Only fire for events in this environment, or null for every environment.'),
    enabled: z.boolean().optional().describe('Enable or disable the alert.'),
  })
);
export type SentryUpdateAlertInput = z.infer<typeof SentryUpdateAlertInputSchema>;

export interface SentryIssue {
  id: string;
  shortId?: string;
  title?: string;
  culprit?: string;
  status?: string;
  level?: string;
  count?: string;
  userCount?: number;
  firstSeen?: string;
  lastSeen?: string;
  permalink?: string;
  assignedTo?: { name?: string; email?: string; type?: string } | null;
  project?: { id?: string; name?: string; slug?: string };
  metadata?: Record<string, unknown>;
}

export interface SentryEvent {
  id: string;
  eventID?: string;
  message?: string;
  title?: string;
  dateCreated?: string;
  tags?: Array<{ key: string; value: string }>;
  entries?: unknown[];
  contexts?: Record<string, unknown>;
}

export interface SentryProject {
  id: string;
  slug: string;
  name: string;
  platform?: string;
  status?: string;
}

export interface SentryAlertRule {
  id: string;
  name: string;
  actionMatch?: string;
  conditions?: unknown[];
  actions?: unknown[];
  frequency?: number;
}
