/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { AxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';
import {
  SentryListIssuesInputSchema,
  SentryGetIssueInputSchema,
  SentryResolveIssueInputSchema,
  SentryIgnoreIssueInputSchema,
  SentryUnresolveIssueInputSchema,
  SentryAssignIssueInputSchema,
  SentryDeleteIssueInputSchema,
  SentryListIssueEventsInputSchema,
  SentryGetEventInputSchema,
  SentryBulkUpdateIssuesInputSchema,
  SentryListProjectsInputSchema,
  SentryListAlertsInputSchema,
  SentryCreateAlertInputSchema,
  SentryUpdateAlertInputSchema,
  type SentryIssue,
  type SentryProject,
  type SentryListIssuesInput,
  type SentryGetIssueInput,
  type SentryResolveIssueInput,
  type SentryIgnoreIssueInput,
  type SentryUnresolveIssueInput,
  type SentryAssignIssueInput,
  type SentryDeleteIssueInput,
  type SentryListIssueEventsInput,
  type SentryGetEventInput,
  type SentryBulkUpdateIssuesInput,
  type SentryListProjectsInput,
  type SentryListAlertsInput,
  type SentryCreateAlertInput,
  type SentryUpdateAlertInput,
} from './types';

const ENDPOINTS = defineEndpoints(endpointsJson);
const SENTRY_DEFAULT_BASE_URL = serverUrl(ENDPOINTS, 'saas');

const buildBaseUrl = (ctx: ActionContext): string => {
  const configured = (ctx.config?.baseUrl as string | undefined)?.trim();
  const baseUrl = configured && configured.length > 0 ? configured : SENTRY_DEFAULT_BASE_URL;
  return baseUrl.replace(/\/+$/, '');
};

const getOrgSlug = (ctx: ActionContext): string => {
  const orgSlug = (ctx.config?.organizationSlug as string | undefined)?.trim();
  if (!orgSlug) {
    throw new Error(
      'Sentry connector is missing the required organizationSlug configuration field.'
    );
  }
  // Encode once here so every call site gets a URL-safe org slug without
  // having to remember to do it themselves.
  return encodeURIComponent(orgSlug);
};

const buildIssueUrl = (ctx: ActionContext, issueId: string): string =>
  `${buildBaseUrl(ctx)}/organizations/${getOrgSlug(ctx)}/issues/${encodeURIComponent(issueId)}/`;

const buildWorkflowsUrl = (ctx: ActionContext): string =>
  `${buildBaseUrl(ctx)}/organizations/${getOrgSlug(ctx)}/workflows/`;

interface SentryAlertCondition {
  id?: string | number;
  type: string;
  comparison: unknown;
  conditionResult?: unknown;
}

interface SentryConditionGroup {
  id?: string | number;
  logicType: string;
  conditions: SentryAlertCondition[];
}

interface SentryAlertActionFilter extends SentryConditionGroup {
  actions: unknown[];
}

interface SentryAlert {
  name: string;
  enabled: boolean;
  detectorIds?: string[] | null;
  config?: Record<string, unknown>;
  environment?: string | null;
  triggers?: SentryConditionGroup | null;
  actionFilters?: SentryAlertActionFilter[] | null;
  owner?: string | null;
}

// A project's issue alert rule became an alert on the project's issue stream monitor.
const findIssueStreamMonitor = async (ctx: ActionContext, project: string): Promise<string> => {
  const response = await ctx.client.get<Array<{ id: string }>>(
    `${buildBaseUrl(ctx)}/organizations/${getOrgSlug(ctx)}/detectors/`,
    { params: { project, query: 'type:issue_stream' } }
  );
  const [monitor] = response.data;
  if (!monitor) {
    throw new Error(`Sentry project ${project} has no issue stream monitor`);
  }
  return String(monitor.id);
};

const withNumericId = <T extends { id?: string | number }>(value: T): T =>
  typeof value.id === 'string' && /^\d+$/.test(value.id)
    ? { ...value, id: Number(value.id) }
    : value;

// Alerts return the IDs of their condition groups and conditions as strings, but take them
// back as integers. Keeping them updates the groups in place rather than recreating them.
// Action IDs stay strings, and action data is passed back untouched.
const withNumericIds = <T extends SentryConditionGroup>(group: T): T => ({
  ...withNumericId(group),
  conditions: group.conditions.map(withNumericId),
});

const toTriggers = (triggers: readonly string[]) => ({
  logicType: 'any-short',
  conditions: triggers.map((type) => ({ type, comparison: true, conditionResult: true })),
});

const toActionFilter = ({
  filterMatch,
  filters,
  actions,
}: {
  filterMatch: string;
  filters: readonly SentryAlertCondition[];
  actions: readonly unknown[];
}): SentryAlertActionFilter => ({
  logicType: filterMatch,
  conditions: filters.map((filter) => ({ conditionResult: true, ...filter })),
  actions: [...actions],
});

function formatSentryError(action: string, error: unknown): Error {
  const err = error as AxiosError<{ detail?: string; error?: string }>;
  const detail = err.response?.data?.detail ?? err.response?.data?.error ?? err.message;
  return new Error(
    `Sentry ${action} failed (status ${err.response?.status ?? 'unknown'}): ${detail}`
  );
}

// Issues and projects carry a lot of Sentry-internal noise (feature flags,
// avatar metadata, sharing settings, ...), so their list/get actions trim to
// a curated shape. Alerts and events are already compact and purpose-
// built for their action, so those return `response.data` as-is.
const projectIssue = (issue: SentryIssue) => ({
  id: issue.id,
  shortId: issue.shortId,
  title: issue.title,
  culprit: issue.culprit,
  status: issue.status,
  level: issue.level,
  count: issue.count,
  userCount: issue.userCount,
  firstSeen: issue.firstSeen,
  lastSeen: issue.lastSeen,
  permalink: issue.permalink,
  assignedTo: issue.assignedTo,
  project: issue.project,
});

export const Sentry: ConnectorSpec = {
  metadata: {
    id: '.sentry',
    displayName: 'Sentry',
    description: i18n.translate('connectorSpecs.sentry.metadata.description', {
      defaultMessage:
        'Triage Sentry issues: list, read, resolve, ignore, reopen, assign, and bulk-update error groups, provision alerts, and correlate incidents to releases.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'bearer',
        isRecommended: true,
        defaults: {},
        overrides: {
          meta: {
            token: {
              label: i18n.translate('connectorSpecs.sentry.auth.bearer.token.label', {
                defaultMessage: 'Auth Token',
              }),
              helpText: i18n.translate('connectorSpecs.sentry.auth.bearer.token.helpText', {
                defaultMessage:
                  'A Sentry auth token with org:read, project:read, event:read, and event:write scopes (add alerts:write if you plan to create or update alerts, and event:admin if you plan to use deleteIssue). Create one as an internal integration (Settings > Developer Settings) or a personal auth token.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      organizationSlug: z
        .string()
        .min(1)
        .max(200)
        .describe('Your Sentry organization slug')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.sentry.config.organizationSlug.label', {
            defaultMessage: 'Organization slug',
          }),
          placeholder: 'my-org',
          helpText: i18n.translate('connectorSpecs.sentry.config.organizationSlug.helpText', {
            defaultMessage:
              'The slug of your Sentry organization, found in the URL: sentry.io/organizations/your-slug/',
          }),
        }),
      baseUrl: UISchemas.url(SENTRY_DEFAULT_BASE_URL)
        .optional()
        .describe('Sentry API base URL')
        .meta({
          label: i18n.translate('connectorSpecs.sentry.config.baseUrl.label', {
            defaultMessage: 'API base URL',
          }),
          helpText: i18n.translate('connectorSpecs.sentry.config.baseUrl.helpText', {
            defaultMessage:
              'Leave empty to use Sentry SaaS (https://sentry.io/api/0). If your organization uses a region-specific data storage location, use its regional domain instead, e.g. https://us.sentry.io/api/0 or https://de.sentry.io/api/0. Set this for a self-hosted Sentry instance, e.g. https://sentry.example.com/api/0.',
          }),
        }),
    })
  ),

  validateUrls: {
    fields: ['baseUrl'],
  },

  actions: {
    listIssues: {
      isTool: true,
      scope: 'read',
      description:
        'List Sentry issues for the organization (optionally scoped to a project), filtered by search query, environment, or time window. The primary read path for building a triage feed. Defaults to "is:unresolved" when no query is given.',
      input: SentryListIssuesInputSchema,
      handler: async (ctx, input: SentryListIssuesInput) => {
        const orgSlug = getOrgSlug(ctx);
        const params: Record<string, string | number> = {
          query: input.query ?? 'is:unresolved',
        };
        if (input.statsPeriod) params.statsPeriod = input.statsPeriod;
        if (input.environment) params.environment = input.environment;
        if (input.sort) params.sort = input.sort;
        if (input.cursor) params.cursor = input.cursor;
        if (input.limit) params.limit = input.limit;

        const baseUrl = buildBaseUrl(ctx);
        const url = input.project
          ? `${baseUrl}/projects/${orgSlug}/${encodeURIComponent(input.project)}/issues/`
          : `${baseUrl}/organizations/${orgSlug}/issues/`;

        try {
          const response = await ctx.client.get<SentryIssue[]>(url, { params });
          return { issues: response.data.map(projectIssue) };
        } catch (error) {
          throw formatSentryError('listIssues', error);
        }
      },
    },

    getIssue: {
      isTool: true,
      scope: 'read',
      description:
        'Get the full record for a single Sentry issue by ID: status, culprit, event/user counts, first/last seen, and assignee. Use to enrich an alert with error detail before deciding on an action. ' +
        'Returns found: false, rather than failing, for an issue ID the organization has no issue for.',
      input: SentryGetIssueInputSchema,
      handler: async (ctx, input: SentryGetIssueInput) => {
        try {
          const response = await ctx.client.get<SentryIssue>(buildIssueUrl(ctx, input.issueId));
          return { found: true, ...projectIssue(response.data) };
        } catch (error) {
          if ((error as AxiosError).response?.status === 404) {
            return { found: false, issueId: input.issueId };
          }
          throw formatSentryError('getIssue', error);
        }
      },
    },

    resolveIssue: {
      isTool: true,
      scope: 'destroy',
      description:
        'Resolve a Sentry issue, the closing step of an incident workflow. Set inNextRelease to resolve conditionally on the next deploy instead of immediately.',
      input: SentryResolveIssueInputSchema,
      handler: async (ctx, input: SentryResolveIssueInput) => {
        const body = input.inNextRelease
          ? { status: 'resolvedInNextRelease' }
          : { status: 'resolved' };
        try {
          const response = await ctx.client.put<SentryIssue>(
            buildIssueUrl(ctx, input.issueId),
            body
          );
          return projectIssue(response.data);
        } catch (error) {
          throw formatSentryError('resolveIssue', error);
        }
      },
    },

    ignoreIssue: {
      isTool: true,
      scope: 'destroy',
      description:
        'Ignore (archive) a noisy Sentry issue so it drops out of the default review list. Pass ignoreDuration (minutes) to auto-unignore later, or omit to ignore indefinitely.',
      input: SentryIgnoreIssueInputSchema,
      handler: async (ctx, input: SentryIgnoreIssueInput) => {
        const body: Record<string, unknown> = { status: 'ignored' };
        if (input.ignoreDuration) {
          body.statusDetails = { ignoreDuration: input.ignoreDuration };
        }
        try {
          const response = await ctx.client.put<SentryIssue>(
            buildIssueUrl(ctx, input.issueId),
            body
          );
          return projectIssue(response.data);
        } catch (error) {
          throw formatSentryError('ignoreIssue', error);
        }
      },
    },

    unresolveIssue: {
      isTool: true,
      scope: 'destroy',
      description:
        'Move a Sentry issue back to unresolved. Use to re-escalate an issue on regression or a new event.',
      input: SentryUnresolveIssueInputSchema,
      handler: async (ctx, input: SentryUnresolveIssueInput) => {
        try {
          const response = await ctx.client.put<SentryIssue>(buildIssueUrl(ctx, input.issueId), {
            status: 'unresolved',
          });
          return projectIssue(response.data);
        } catch (error) {
          throw formatSentryError('unresolveIssue', error);
        }
      },
    },

    assignIssue: {
      isTool: true,
      scope: 'destroy',
      description:
        'Assign a Sentry issue to a user (by primary email or "user:<user-id>") or a team (using "team:<team-slug>"), so automated routing puts the error group in front of the right owner.',
      input: SentryAssignIssueInputSchema,
      handler: async (ctx, input: SentryAssignIssueInput) => {
        try {
          const response = await ctx.client.put<SentryIssue>(buildIssueUrl(ctx, input.issueId), {
            assignedTo: input.assignedTo,
          });
          return projectIssue(response.data);
        } catch (error) {
          throw formatSentryError('assignIssue', error);
        }
      },
    },

    listIssueEvents: {
      isTool: true,
      scope: 'read',
      description:
        'List the events recorded under a Sentry issue, newest first. Use to inspect recurrence before deciding whether to resolve, ignore, or escalate. Pass cursor from a previous response to page further back.',
      input: SentryListIssueEventsInputSchema,
      handler: async (ctx, input: SentryListIssueEventsInput) => {
        const params: Record<string, string | boolean> = {};
        if (input.cursor) params.cursor = input.cursor;
        if (input.full !== undefined) params.full = input.full;
        try {
          const response = await ctx.client.get(`${buildIssueUrl(ctx, input.issueId)}events/`, {
            params,
          });
          return { events: response.data };
        } catch (error) {
          throw formatSentryError('listIssueEvents', error);
        }
      },
    },

    getEvent: {
      isTool: true,
      scope: 'read',
      description:
        'Get one Sentry event by project and event ID, including its stack trace, tags, and context. Use after listIssueEvents to inspect a specific occurrence in detail.',
      input: SentryGetEventInputSchema,
      handler: async (ctx, input: SentryGetEventInput) => {
        const orgSlug = getOrgSlug(ctx);
        try {
          const response = await ctx.client.get(
            `${buildBaseUrl(ctx)}/projects/${orgSlug}/${encodeURIComponent(
              input.project
            )}/events/${encodeURIComponent(input.eventId)}/`
          );
          return response.data;
        } catch (error) {
          throw formatSentryError('getEvent', error);
        }
      },
    },

    bulkUpdateIssues: {
      isTool: true,
      scope: 'destroy',
      description:
        'Update the status and/or assignee of multiple Sentry issues in one call, so a cleanup workflow does not fan out one request per issue.',
      input: SentryBulkUpdateIssuesInputSchema,
      handler: async (ctx, input: SentryBulkUpdateIssuesInput) => {
        const orgSlug = getOrgSlug(ctx);
        const body: Record<string, unknown> = {};
        if (input.status) body.status = input.status;
        if (input.assignedTo) body.assignedTo = input.assignedTo;

        try {
          const response = await ctx.client.put(
            `${buildBaseUrl(ctx)}/projects/${orgSlug}/${encodeURIComponent(input.project)}/issues/`,
            body,
            {
              params: { id: input.issueIds },
              // Sentry expects the repeated "?id=1&id=2" form; axios's default
              // array serialization ("id[]=1&id[]=2") is rejected upstream.
              paramsSerializer: { indexes: null },
            }
          );
          return { updated: response.data };
        } catch (error) {
          throw formatSentryError('bulkUpdateIssues', error);
        }
      },
    },

    deleteIssue: {
      isTool: false,
      scope: 'destroy',
      description:
        'Permanently delete a Sentry issue confirmed as noise or a duplicate. This is irreversible.',
      input: SentryDeleteIssueInputSchema,
      handler: async (ctx, input: SentryDeleteIssueInput) => {
        try {
          await ctx.client.delete(buildIssueUrl(ctx, input.issueId));
          return { deleted: true, issueId: input.issueId };
        } catch (error) {
          throw formatSentryError('deleteIssue', error);
        }
      },
    },

    listProjects: {
      isTool: true,
      scope: 'read',
      description:
        "List the organization's Sentry projects, so a workflow can resolve a project slug before scoping another action.",
      input: SentryListProjectsInputSchema,
      handler: async (ctx, input: SentryListProjectsInput) => {
        const orgSlug = getOrgSlug(ctx);
        const params: Record<string, string> = {};
        if (input.cursor) params.cursor = input.cursor;
        try {
          const response = await ctx.client.get<SentryProject[]>(
            `${buildBaseUrl(ctx)}/organizations/${orgSlug}/projects/`,
            { params }
          );
          return {
            projects: response.data.map((p) => ({
              id: p.id,
              slug: p.slug,
              name: p.name,
              platform: p.platform,
              status: p.status,
            })),
          };
        } catch (error) {
          throw formatSentryError('listProjects', error);
        }
      },
    },

    listAlerts: {
      isTool: true,
      scope: 'read',
      description:
        "List the alerts of the Sentry organization, or of one project, so an onboarding workflow can audit existing monitor coverage. Returns each alert's triggers, filters, actions and monitors.",
      input: SentryListAlertsInputSchema,
      handler: async (ctx, input: SentryListAlertsInput) => {
        const params: Record<string, string> = {};
        if (input.project) params.project = input.project;
        if (input.query) params.query = input.query;
        if (input.cursor) params.cursor = input.cursor;
        try {
          const response = await ctx.client.get<unknown[]>(buildWorkflowsUrl(ctx), { params });
          return { alerts: response.data };
        } catch (error) {
          throw formatSentryError('listAlerts', error);
        }
      },
    },

    createAlert: {
      isTool: true,
      scope: 'write',
      description:
        'Create a Sentry alert, so an onboarding workflow can provision monitor coverage for a new service. Give a project to alert on its issues (or monitorIds for other monitors), the issue events that trigger it, and the notifications to send.',
      input: SentryCreateAlertInputSchema,
      handler: async (ctx, input: SentryCreateAlertInput) => {
        try {
          const monitorIds = input.project
            ? [await findIssueStreamMonitor(ctx, input.project)]
            : (input.monitorIds ?? []);
          const response = await ctx.client.post(buildWorkflowsUrl(ctx), {
            name: input.name,
            enabled: input.enabled,
            detectorIds: monitorIds.map(Number),
            config: { frequency: input.frequency },
            ...(input.environment ? { environment: input.environment } : {}),
            triggers: toTriggers(input.triggers),
            actionFilters: [
              toActionFilter({
                filterMatch: input.filterMatch,
                filters: input.filters,
                actions: input.actions,
              }),
            ],
          });
          return response.data;
        } catch (error) {
          throw formatSentryError('createAlert', error);
        }
      },
    },

    updateAlert: {
      isTool: true,
      scope: 'destroy',
      description:
        'Update a Sentry alert (name, triggers, notifications, filters, frequency, environment, or whether it is enabled), so an audit workflow can adjust provisioned monitor coverage. Fields left out keep their value.',
      input: SentryUpdateAlertInputSchema,
      handler: async (ctx, input: SentryUpdateAlertInput) => {
        const alertUrl = `${buildWorkflowsUrl(ctx)}${encodeURIComponent(input.alertId)}/`;
        try {
          // The update replaces the whole alert, so every field the caller leaves out is
          // backfilled from the current alert, or it would be reset.
          const { data: current } = await ctx.client.get<SentryAlert>(alertUrl);
          const currentActionFilters = current.actionFilters ?? [];
          const replacesActions =
            input.actions !== undefined ||
            input.filters !== undefined ||
            input.filterMatch !== undefined;
          // With several groups there is no single group to carry over, so the caller has to
          // give both the actions and the filters of the one group that replaces them.
          const needsFullGroup =
            currentActionFilters.length > 1 &&
            (input.actions === undefined || input.filters === undefined);
          if (
            replacesActions &&
            (needsFullGroup || (input.actions === undefined && currentActionFilters.length !== 1))
          ) {
            throw new Error(
              `The alert has ${currentActionFilters.length} groups of actions: give both actions and filters to replace them with one group`
            );
          }
          const [group] = currentActionFilters;
          const actionFilters = replacesActions
            ? [
                toActionFilter({
                  filterMatch: input.filterMatch ?? group?.logicType ?? 'all',
                  filters: input.filters ?? group?.conditions ?? [],
                  actions: input.actions ?? group?.actions ?? [],
                }),
              ]
            : currentActionFilters;
          const triggers = input.triggers
            ? toTriggers(input.triggers)
            : current.triggers && withNumericIds(current.triggers);

          const response = await ctx.client.put(alertUrl, {
            name: input.name ?? current.name,
            enabled: input.enabled ?? current.enabled,
            detectorIds: (current.detectorIds ?? []).map(Number),
            config: {
              ...current.config,
              ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
            },
            environment: input.environment === undefined ? current.environment : input.environment,
            ...(triggers ? { triggers } : {}),
            actionFilters: actionFilters.map(withNumericIds),
            ...(current.owner ? { owner: current.owner } : {}),
          });
          return response.data;
        } catch (error) {
          throw formatSentryError('updateAlert', error);
        }
      },
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.sentry.test.description', {
      defaultMessage: 'Verifies the Sentry connection by listing organization projects',
    }),
    handler: async (ctx) => {
      const orgSlug = getOrgSlug(ctx);
      try {
        const response = await ctx.client.get<SentryProject[]>(
          `${buildBaseUrl(ctx)}/organizations/${orgSlug}/projects/`
        );
        return {
          message: `Successfully connected to Sentry organization "${orgSlug}" (${response.data.length} project(s) visible).`,
        };
      } catch (error) {
        throw formatSentryError('test', error);
      }
    },
  },

  skill: [
    'Use listIssues (default query "is:unresolved") as the primary read path to build a triage feed; scope to a project when known, otherwise it searches the whole organization.',
    'Call getIssue with an issue ID from listIssues to get full detail (status, culprit, counts, assignee) before deciding on an action.',
    "To inspect recurrence or a specific stack trace, call listIssueEvents for the event list, then getEvent (with the project slug and event ID) for one event's full stack trace, tags, and context.",
    'Use resolveIssue, ignoreIssue, unresolveIssue, and assignIssue for single-issue lifecycle changes; use bulkUpdateIssues when applying the same status or assignee change to many issue IDs in one project at once.',
    'deleteIssue is irreversible — only use it for a confirmed-noise or duplicate issue, not as an alternative to ignoreIssue.',
    'Use listProjects to resolve a project slug before calling any project-scoped action (getEvent, bulkUpdateIssues, createAlert with a project).',
    "listAlerts, createAlert, and updateAlert manage monitor coverage, not individual issues. They use Sentry's alerts (workflows) API: an alert fires on issue events (triggers such as first_seen_event), runs its actions when its filters match, and watches a project's issue stream (project) or other monitors (monitorIds).",
  ].join('\n'),
};
