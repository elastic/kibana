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
  ALERT_REVIEW_STATUSES,
  ALERT_SEARCH_DEFAULT_LIMIT,
  ALERT_SEARCH_WINDOW,
  PLAYBOOK_ALERT_CATEGORIES,
  PLAYBOOK_ALERT_ORDER_BY,
  PLAYBOOK_ALERT_PANEL_NAMES,
  PLAYBOOK_ALERT_PANELS,
  PLAYBOOK_ALERT_PRIORITIES,
  PLAYBOOK_ALERT_REOPEN,
  PLAYBOOK_ALERT_STATUSES,
  SORT_DIRECTIONS,
} from './constants';
import { DateTimeSchema, nextOffsetInput, pathIdInput } from './types';

// ---- Classic alerts -------------------------------------------------------------------------

const AlertFieldsSchema = (max: number, whenOmitted: string) =>
  z
    .string()
    .max(max)
    .optional()
    .describe(
      'Comma-separated response fields, for example "id,title,review". Allowed: ai_insights, enriched_entities, hits, id, log, owner_organisation_details, review, rule, title, triggered_by, type, url. ' +
        `${whenOmitted} hits and triggered_by can be very large (the hits of one alert can fail the request), so ask for them with getAlert for one alert only.`
    );

export const SearchAlertsInputSchema = lazySchema(() =>
  z
    .object({
      alertRule: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Alert rule id to filter on. Find the id by name with searchAlertRules.'),
      statusInPortal: z
        .enum(ALERT_REVIEW_STATUSES)
        .optional()
        .describe('Review status: New, Resolved, Pending, Dismissed or Flag for Tuning.'),
      triggered: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe(
          'When the alert was triggered: a relative time such as -24h or -7d, a range such as [2026-01-01, 2026-01-31], or an open-ended range such as [-24h,].'
        ),
      assignee: z
        .string()
        .trim()
        .min(1)
        .max(320)
        .optional()
        .describe('Assignee email address, or NONE for unassigned alerts.'),
      freetext: z
        .string()
        .trim()
        .min(1)
        .max(1000)
        .optional()
        .describe('Free-text filter on the alert content, for example a domain or a malware name.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(ALERT_SEARCH_WINDOW)
        .optional()
        .describe('Alerts per page, 1 to 1000. Defaults to 10.'),
      from: z
        .number()
        .int()
        .min(1)
        // limit is at least 1, so the highest offset from plus limit allows is 999
        .max(ALERT_SEARCH_WINDOW - 1)
        .optional()
        .describe(
          'Offset of the first alert to return. Omit it for the first page; for the next page pass the previous from (or 0) plus limit. The search reaches the first 1000 alerts only: from plus limit cannot exceed 1000.'
        ),
      fields: AlertFieldsSchema(
        500,
        'Omit it for the summary fields id, title, type, review, rule, url and log.'
      ),
      direction: z
        .enum(SORT_DIRECTIONS)
        .optional()
        .describe('Sort by triggered time: desc (newest first, the default) or asc.'),
    })
    .refine(
      ({ from, limit }) =>
        (from ?? 0) + (limit ?? ALERT_SEARCH_DEFAULT_LIMIT) <= ALERT_SEARCH_WINDOW,
      { message: 'from plus limit cannot exceed 1000', path: ['from'] }
    )
);
export type SearchAlertsInput = z.infer<typeof SearchAlertsInputSchema>;

export const GetAlertInputSchema = lazySchema(() =>
  z.object({
    alertId: pathIdInput(64).describe(
      'Classic alert id, for example 5PqsAw, as returned by searchAlerts.'
    ),
    fields: AlertFieldsSchema(300, 'Omit it for every field except hits and triggered_by.'),
  })
);
export type GetAlertInput = z.infer<typeof GetAlertInputSchema>;

export const SearchAlertRulesInputSchema = lazySchema(() =>
  z.object({
    freetext: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .optional()
      .describe('Text in the alert rule name, for example "Leaked Credentials".'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe('Maximum rules to return, 1 to 1000. Defaults to 10.'),
  })
);
export type SearchAlertRulesInput = z.infer<typeof SearchAlertRulesInputSchema>;

const AlertUpdateSchema = lazySchema(() =>
  z
    .object({
      id: z.string().trim().min(1).max(64).describe('Classic alert id, for example 5PqsAw.'),
      statusInPortal: z
        .enum(ALERT_REVIEW_STATUSES)
        .optional()
        .describe('New review status: New, Resolved, Pending, Dismissed or Flag for Tuning.'),
      assignee: z
        .string()
        .trim()
        .min(1)
        .max(320)
        .optional()
        .describe('New assignee: a user id, uhash, username or email address.'),
      note: z
        .string()
        .trim()
        .min(1)
        .max(5000)
        .optional()
        .describe('Note text to set on the alert, for example the triage outcome.'),
    })
    .refine(
      ({ statusInPortal, assignee, note }) =>
        statusInPortal !== undefined || assignee !== undefined || note !== undefined,
      { message: 'Set at least one of statusInPortal, assignee or note' }
    )
);

export const UpdateAlertStatusInputSchema = lazySchema(() =>
  z.object({
    alerts: z
      .array(AlertUpdateSchema)
      .min(1)
      .max(100)
      .describe(
        'Alerts to update, each {id, statusInPortal?, assignee?, note?} with at least one change. Example: [{"id": "5PqsAw", "statusInPortal": "Resolved", "note": "False positive"}].'
      ),
  })
);
export type UpdateAlertStatusInput = z.infer<typeof UpdateAlertStatusInputSchema>;

// ---- Playbook Alerts ------------------------------------------------------------------------

const PlaybookRangeSchema = lazySchema(() =>
  z
    .object({
      from: DateTimeSchema.optional().describe(
        'Start of the range (inclusive), ISO 8601 with offset, for example 2026-01-01T00:00:00Z.'
      ),
      until: DateTimeSchema.optional().describe(
        'End of the range (inclusive), ISO 8601 with offset, for example 2026-01-31T23:59:59Z.'
      ),
    })
    .optional()
);

const PlaybookCategorySchema = lazySchema(() => z.enum(PLAYBOOK_ALERT_CATEGORIES));

export const SearchPlaybookAlertsInputSchema = lazySchema(() =>
  z.object({
    category: z
      .array(PlaybookCategorySchema)
      .min(1)
      .max(PLAYBOOK_ALERT_CATEGORIES.length)
      .optional()
      .describe(
        'Categories to include, any of: domain_abuse, malicious_sites, cyber_vulnerability, code_repo_leakage, third_party_risk, identity_novel_exposures, geopolitics_facility, dark_web, socmed_impersonation, malware_report.'
      ),
    statuses: z
      .array(z.enum(PLAYBOOK_ALERT_STATUSES))
      .min(1)
      .max(PLAYBOOK_ALERT_STATUSES.length)
      .optional()
      .describe('Statuses to include, any of: New, InProgress, Dismissed, Resolved.'),
    priority: z
      .array(z.enum(PLAYBOOK_ALERT_PRIORITIES))
      .min(1)
      .max(PLAYBOOK_ALERT_PRIORITIES.length)
      .optional()
      .describe('Priorities to include, any of: High, Moderate, Informational.'),
    updated_range: PlaybookRangeSchema.describe(
      'Only alerts updated in this range: {from, until}, either bound optional.'
    ),
    created_range: PlaybookRangeSchema.describe(
      'Only alerts created in this range: {from, until}, either bound optional.'
    ),
    entity: z
      .array(z.string().trim().min(1).max(500))
      .min(1)
      .max(100)
      .optional()
      .describe('Recorded Future entity ids the alerts refer to, for example ["idn:example.com"].'),
    assignee: z
      .array(z.string().trim().min(1).max(64))
      .min(1)
      .max(100)
      .optional()
      .describe('Assignee ids in uhash form, for example ["uhash:3yVnTCSQWU"].'),
    order_by: z
      .enum(PLAYBOOK_ALERT_ORDER_BY)
      .optional()
      .describe('Sort field: created or modified.'),
    direction: z.enum(SORT_DIRECTIONS).optional().describe('Sort direction: asc or desc.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe(
        'Alerts per page, 1 to 500 (Recorded Future returns 100 when omitted). Recorded Future allows up to 10000, but the connector caps it at 500 because a larger page can exceed the 1 MB Kibana response limit; pass next_offset as offset for more.'
      ),
    offset: nextOffsetInput(500),
  })
);
export type SearchPlaybookAlertsInput = z.infer<typeof SearchPlaybookAlertsInputSchema>;

export const GetPlaybookAlertInputSchema = lazySchema(() =>
  z
    .object({
      playbookAlertId: pathIdInput(128).describe(
        'Playbook Alert id, for example task:a1b2c3d4, as returned by searchPlaybookAlerts.'
      ),
      category: PlaybookCategorySchema.optional().describe(
        'Category of the alert as shown by searchPlaybookAlerts or the preview, for example domain_abuse. When given, the category detail with its evidence panels is returned; when omitted, the common preview (status, priority, assignee, title, category).'
      ),
      panels: z
        .array(z.enum(PLAYBOOK_ALERT_PANEL_NAMES))
        .min(1)
        .max(20)
        .optional()
        .describe(
          'Detail panels to return, for example ["status", "summary", "dns", "whois"]; names depend on the category. All panels when omitted. Only with category.'
        ),
    })
    .refine(({ category, panels }) => panels === undefined || category !== undefined, {
      message: 'panels can only be used together with category',
      path: ['panels'],
    })
    .refine(
      ({ category, panels }) =>
        category === undefined ||
        panels === undefined ||
        panels.every((panel) => PLAYBOOK_ALERT_PANELS[category].includes(panel)),
      {
        message:
          'panels must be panels of the category: ' +
          Object.entries(PLAYBOOK_ALERT_PANELS)
            .map(([category, names]) => `${category}: ${names.join(', ')}`)
            .join('; '),
        path: ['panels'],
      }
    )
);
export type GetPlaybookAlertInput = z.infer<typeof GetPlaybookAlertInputSchema>;

export const UpdatePlaybookAlertInputSchema = lazySchema(() =>
  z
    .object({
      playbookAlertId: pathIdInput(128).describe('Playbook Alert id, for example task:a1b2c3d4.'),
      status: z
        .enum(PLAYBOOK_ALERT_STATUSES)
        .optional()
        .describe(
          'New status: InProgress to acknowledge, Resolved to resolve, Dismissed to dismiss, New to reopen.'
        ),
      priority: z
        .enum(PLAYBOOK_ALERT_PRIORITIES)
        .optional()
        .describe('New priority: High, Moderate or Informational.'),
      assignee: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('New assignee id in uhash form, for example uhash:3yVnTCSQWU.'),
      log_entry: z
        .string()
        .trim()
        .min(1)
        .max(5000)
        .optional()
        .describe('Comment added to the alert log, up to 5000 characters.'),
      reopen: z
        .enum(PLAYBOOK_ALERT_REOPEN)
        .optional()
        .describe(
          'Whether the alert reopens on new evidence: Never, or SignificantUpdates. Only with status Dismissed (Never) or Resolved (Never or SignificantUpdates).'
        ),
    })
    .refine(
      ({ status, priority, assignee, log_entry: logEntry, reopen }) =>
        [status, priority, assignee, logEntry, reopen].some((value) => value !== undefined),
      { message: 'Set at least one of status, priority, assignee, log_entry or reopen' }
    )
    .refine(
      ({ status, reopen }) =>
        reopen === undefined ||
        status === 'Resolved' ||
        (status === 'Dismissed' && reopen === 'Never'),
      {
        message:
          'reopen needs status Dismissed (with reopen Never) or status Resolved (with Never or SignificantUpdates)',
        path: ['reopen'],
      }
    )
);
export type UpdatePlaybookAlertInput = z.infer<typeof UpdatePlaybookAlertInputSchema>;
