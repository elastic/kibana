/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { child, joinList, num, qualysXml, rootOf, text, toArray } from './client';
import { DIGITS_PATTERN } from './constants';
import {
  EditRemediationTicketInputSchema,
  ListRemediationTicketsInputSchema,
  type EditRemediationTicketInput,
  type ListRemediationTicketsInput,
} from './types';

export const ticketActions: ConnectorSpec['actions'] = {
  listRemediationTickets: {
    isTool: true,
    scope: 'read',
    description:
      'List remediation tickets filtered by ticketNumbers, states (OPEN, RESOLVED, CLOSED, IGNORED), ticketAssignee, qids (at most 10), ips or modifiedSinceDatetime; give at least one filter. Returns at most 1000 tickets, truncated and nextSinceTicketNumber: while truncated is true, call again with sinceTicketNumber set to nextSinceTicketNumber.',
    input: ListRemediationTicketsInputSchema,
    handler: async (ctx, input: ListRemediationTicketsInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'listRemediationTickets',
        method: 'GET',
        path: '/msp/ticket_list.php',
        params: {
          ticket_numbers: input.ticketNumbers,
          states: joinList(input.states),
          ticket_assignee: input.ticketAssignee,
          qids: input.qids,
          ips: input.ips,
          since_ticket_number: input.sinceTicketNumber,
          modified_since_datetime: input.modifiedSinceDatetime,
        },
      });
      const root = rootOf(parsed, 'REMEDIATION_TICKETS', 'listRemediationTickets');
      const tickets = toArray(child(root, 'TICKET_LIST')?.TICKET).map((t) => {
        const vuln = child(t, 'VULNINFO');
        return {
          number: text(t.NUMBER),
          state: text(t.CURRENT_STATE),
          assignee: text(child(t, 'ASSIGNEE')?.LOGIN),
          dueDatetime: text(t.DUE_DATETIME),
          ip: text(child(t, 'DETECTION')?.IP),
          qid: text(vuln?.QID),
          title: text(vuln?.TITLE),
          severity: num(vuln?.SEVERITY),
        };
      });
      // TRUNCATION names the last ticket returned; since_ticket_number is inclusive.
      const last = text((child(root, 'TRUNCATION') ?? {}).last);
      const truncated = root.TRUNCATION !== undefined;
      return {
        tickets,
        truncated,
        ...(truncated && last && DIGITS_PATTERN.test(last)
          ? { nextSinceTicketNumber: String(Number(last) + 1) }
          : {}),
      };
    },
  },

  editRemediationTicket: {
    isTool: false,
    scope: 'destroy',
    description:
      'Edit remediation tickets selected by ticketNumbers: changeState (OPEN, RESOLVED, IGNORED), changeAssignee (user login), addComment, reopenIgnoredDays (with IGNORED). Returns the changed ticket numbers and the skipped ones with the Qualys reason (for example already in that state); fails when Qualys knows none of the tickets.',
    input: EditRemediationTicketInputSchema,
    handler: async (ctx, input: EditRemediationTicketInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'editRemediationTicket',
        method: 'POST',
        path: '/msp/ticket_edit.php',
        params: {},
        form: {
          ticket_numbers: input.ticketNumbers,
          change_state: input.changeState,
          change_assignee: input.changeAssignee,
          add_comment: input.addComment,
          reopen_ignored_days: input.reopenIgnoredDays,
        },
      });
      const root = rootOf(parsed, 'TICKET_EDIT_OUTPUT', 'editRemediationTicket');
      const changed = toArray(child(child(root, 'CHANGES'), 'TICKET_NUMBER_LIST'))
        .flatMap((list) => {
          const numbers = (list as Record<string, unknown>).TICKET_NUMBER;
          return Array.isArray(numbers) ? numbers : [numbers];
        })
        .map(text)
        .filter((n): n is string => n !== undefined);
      const skipped = toArray(child(child(root, 'SKIPPED'), 'TICKET_LIST')?.TICKET).map((t) => ({
        number: text(t.NUMBER),
        reason: text(t.REASON),
      }));
      if (changed.length === 0 && skipped.length === 0) {
        throw new Error(`editRemediationTicket found none of the tickets ${input.ticketNumbers}`);
      }
      return { changed, changedCount: changed.length, skipped };
    },
  },
};
