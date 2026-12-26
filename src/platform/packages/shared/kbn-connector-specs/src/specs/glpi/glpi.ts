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
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { glpiRequest, ticketPath, TICKETS_PATH } from './client';
import {
  AddFollowupInputSchema,
  AddSolutionInputSchema,
  CreateTicketInputSchema,
  DEFAULT_PAGE_SIZE,
  GetTicketInputSchema,
  GetTicketTimelineInputSchema,
  GlpiConfigSchema,
  SearchTicketsInputSchema,
  UpdateTicketInputSchema,
} from './types';
import type {
  AddFollowupInput,
  AddSolutionInput,
  CreateTicketInput,
  GetTicketInput,
  GetTicketTimelineInput,
  SearchTicketsInput,
  UpdateTicketInput,
} from './types';

const oauthClientSchema = lazySchema(() => z.string().min(1).max(4096));

// GLPI ignores a filter on an unknown field and returns every ticket. The status is `status.id`.
const searchFilter = ({ status, externalId, titleContains }: SearchTicketsInput): string =>
  [
    'is_deleted==false',
    status && `status.id=in=(${status.join(',')})`,
    externalId && `external_id=="${externalId}"`,
    titleContains && `name=ilike="*${titleContains}*"`,
  ]
    .filter(Boolean)
    .join(';');

/** The GLPI names of the ticket fields. A field that is not given stays undefined, so is not sent. */
const ticketBody = ({
  title,
  description,
  type,
  categoryId,
  urgency,
  impact,
  externalId,
}: Partial<CreateTicketInput>) => ({
  name: title,
  content: description,
  type,
  category: categoryId === undefined ? undefined : { id: categoryId },
  urgency,
  impact,
  external_id: externalId,
});

const post = async (ctx: ActionContext, path: string, data: unknown) =>
  (await glpiRequest(ctx, { method: 'POST', path, data })).data;

const get = async (ctx: ActionContext, path: string) =>
  (await glpiRequest(ctx, { method: 'GET', path })).data;

export const Glpi: ConnectorSpec = {
  metadata: {
    id: '.glpi',
    displayName: 'GLPI',
    description: i18n.translate('connectorSpecs.glpi.metadata.description', {
      defaultMessage: 'Create, search, and update GLPI tickets, and add follow-ups and solutions.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'oauth_password',
        isRecommended: true,
        defaults: { scope: 'api' },
        overrides: {
          fields: { clientId: oauthClientSchema, clientSecret: oauthClientSchema },
          meta: {
            scope: { hidden: true },
            tokenUrl: {
              placeholder: 'https://glpi.example.com/api.php/token',
              helpText: i18n.translate('connectorSpecs.glpi.auth.tokenUrl.helpText', {
                defaultMessage: 'The GLPI URL followed by /api.php/token.',
              }),
            },
            username: {
              helpText: i18n.translate('connectorSpecs.glpi.auth.username.helpText', {
                defaultMessage:
                  'A GLPI account for the connector. Its default profile needs these rights: Create to create tickets, and See all tickets for every other action. It also needs Update to update tickets and add solutions, See public ones (followups) to read follow-ups, and Add to all items (followups) to add follow-ups. Tasks, documents, and approvals need their own rights.',
              }),
            },
            clientId: {
              helpText: i18n.translate('connectorSpecs.glpi.auth.clientId.helpText', {
                defaultMessage:
                  'Client ID of a GLPI OAuth client that has the Password grant and the api scope.',
              }),
            },
            clientSecret: {
              hidden: false,
              helpText: i18n.translate('connectorSpecs.glpi.auth.clientSecret.helpText', {
                defaultMessage: 'Client Secret of the same OAuth client.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: GlpiConfigSchema,
  validateUrls: { fields: ['url'] },

  actions: {
    searchTickets: {
      isTool: true,
      scope: 'read',
      input: SearchTicketsInputSchema,
      description:
        'Search GLPI tickets by status, external ID or title, newest first. A ticket must match every filter given. Tickets in the trash are left out. Returns one page: tickets, and total, the number of tickets that match. For the next page, add limit to start.',
      handler: async (ctx, input: SearchTicketsInput) => {
        const { start = 0, limit = DEFAULT_PAGE_SIZE } = input;
        const { data, headers } = await glpiRequest<Array<Record<string, unknown>>>(ctx, {
          method: 'GET',
          path: TICKETS_PATH,
          params: { filter: searchFilter(input), sort: 'id:desc', start, limit },
        });
        // `content-range` reads `<first>-<last>/<total>`.
        const [, total] = String(headers['content-range']).split('/');
        return { total: Number(total), tickets: data };
      },
    },
    getTicket: {
      isTool: true,
      scope: 'read',
      input: GetTicketInputSchema,
      description:
        'Get one GLPI ticket by ID, with its status, priority, category and dates. Follow-ups and solutions are not included: use getTicketTimeline.',
      handler: async (ctx, { ticketId }: GetTicketInput) => get(ctx, ticketPath(ticketId)),
    },
    createTicket: {
      isTool: true,
      scope: 'write',
      input: CreateTicketInputSchema,
      description:
        'Create a GLPI ticket and return its id. Call it only when the user or your instructions ask for it. When the ticket stands for something that has an ID, such as an alert, first call searchTickets with this ID as externalId and status [1, 2, 3, 4, 5, 10], which leaves out closed tickets: if a ticket is found, use it and do not create another, because GLPI accepts several tickets with the same external ID. Otherwise, create one with this ID as externalId. GLPI sets the priority from the urgency and the impact. After a timeout or an error, call searchTickets with the external ID or the title before you try again, even if the error message says to retry or not to use another sub-action: the ticket may have been created.',
      handler: async (ctx, input: CreateTicketInput) => post(ctx, TICKETS_PATH, ticketBody(input)),
    },
    updateTicket: {
      isTool: true,
      scope: 'destroy',
      input: UpdateTicketInputSchema,
      description:
        'Change fields of a GLPI ticket, including its status. Call it only when the user or your instructions ask for it. Fields that are not sent stay as they are. To change a closed ticket, first reopen it by sending only status 2, then send the changes in a second call. Returns the updated ticket. Check it: without the Update right, GLPI can ignore some fields without an error.',
      handler: async (ctx, { ticketId, status, ...fields }: UpdateTicketInput) => {
        const { data } = await glpiRequest(ctx, {
          method: 'PATCH',
          path: ticketPath(ticketId),
          data: {
            ...ticketBody(fields),
            status: status === undefined ? undefined : { id: status },
          },
        });
        return data;
      },
    },
    addFollowup: {
      isTool: true,
      scope: 'write',
      input: AddFollowupInputSchema,
      description:
        'Add a follow-up (a comment) to a GLPI ticket and return the id of the follow-up. Use it to add information to an existing ticket. It is public unless isPrivate is true. Fails on a closed ticket, with a permission error. A solved ticket can stay solved: to reopen it, call updateTicket with only status 2. After a timeout or an error, call getTicketTimeline before you try again, even if the error message says to retry or not to use another sub-action: the follow-up may have been added. If it was private and the timeline does not show it, ask the user to check in GLPI instead of adding it again, because the GLPI account may not have the right to see it.',
      handler: async (ctx, { ticketId, content, isPrivate }: AddFollowupInput) =>
        post(ctx, ticketPath(ticketId, '/Timeline/Followup'), { content, is_private: isPrivate }),
    },
    addSolution: {
      isTool: true,
      scope: 'destroy',
      input: AddSolutionInputSchema,
      description:
        'Add a solution to a GLPI ticket, which sets its status to Solved, and return the id of the solution. Call it only when the user or your instructions ask for it. Fails when the ticket is already solved or closed. After a timeout or an error, call getTicketTimeline before you try again, even if the error message says to retry or not to use another sub-action: the solution may have been added. To add another solution, first call updateTicket with only status 2.',
      handler: async (ctx, { ticketId, content }: AddSolutionInput) =>
        post(ctx, ticketPath(ticketId, '/Timeline/Solution'), { content }),
    },
    getTicketTimeline: {
      isTool: true,
      scope: 'read',
      input: GetTicketTimelineInputSchema,
      description:
        'Get the follow-ups, tasks, documents, solutions and approvals of a GLPI ticket, grouped by type. Items that the GLPI account has no right to see are left out, without an error.',
      handler: async (ctx, { ticketId }: GetTicketTimelineInput) =>
        get(ctx, ticketPath(ticketId, '/Timeline')),
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.glpi.test.description', {
      defaultMessage:
        'Signs in to GLPI and reads one ticket to check the URL, the certificate, the credentials and the api scope. It does not check the rights to create or update tickets.',
    }),
    handler: async (ctx) => {
      await glpiRequest(ctx, { method: 'GET', path: TICKETS_PATH, params: { limit: 1 } });
      return {};
    },
  },

  skill: [
    '## GLPI Connector',
    '',
    '### When an alert already has a ticket',
    '- When searchTickets finds a ticket that is not closed, read what was already done with getTicketTimeline, then call addFollowup.',
    '',
    '### Find a category ID',
    '- Read category.id on a similar ticket, with searchTickets or getTicket.',
    '',
    '### When GLPI refuses a change',
    '- GLPI also answers 403 or 500 when the status of the ticket does not allow the change. Read status.id with getTicket before you tell the user that the service is down or that the credentials are wrong.',
  ].join('\n'),
};
