/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import {
  AddFollowupInputSchema,
  AddSolutionInputSchema,
  CreateTicketInputSchema,
  GetTicketInputSchema,
  GetTicketTimelineInputSchema,
  GlpiConfigSchema,
  SearchTicketsInputSchema,
  UpdateTicketInputSchema,
} from './types';

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);
const EXTERNAL_ID_MESSAGE =
  'Must be text without double quotes, backslashes, or line breaks, and not the word null.';
const TITLE_CONTAINS_MESSAGE = 'Must be text without double quotes, backslashes, or line breaks.';
const STATUS_MESSAGE =
  'Must be one of these numbers: 1 New, 2 Processing (assigned), 3 Processing (planned), 4 Pending, 5 Solved, 6 Closed, 10 Approval.';
const BLANK_MESSAGE = 'Must contain more than spaces or line breaks.';
const ticket = { title: 'Suspicious login on host-1', description: 'See the alert' };

describe('GLPI input schemas', () => {
  describe('GlpiConfigSchema', () => {
    it.each([
      'https://glpi.example.com',
      'https://glpi.example.com:8443/',
      'https://example.com/glpi',
      'https://example.com/glpi@prod',
    ])('accepts %s', (url) => {
      expect(ok(GlpiConfigSchema, { url })).toBe(true);
    });
    it.each([
      'http://glpi.example.com',
      'https://glpi.example.com/api.php',
      'https://glpi.example.com/api.php/v2',
      'https://glpi.example.com/?a=1',
      'https://glpi.example.com/?',
      'https://glpi.example.com/#a',
      'https://glpi.example.com/#',
      'glpi.example.com',
      'https:glpi.example.com',
      'https:/glpi.example.com',
      'https://user:password@glpi.example.com',
      'https://user@glpi.example.com',
      'https://:password@glpi.example.com',
      'https:///user:password@glpi.example.com',
      'https://\\/user:password@glpi.example.com',
      'https://\t/user:password@glpi.example.com',
    ])('refuses %j', (url) => {
      expect(ok(GlpiConfigSchema, { url })).toBe(false);
    });
  });

  describe('CreateTicketInputSchema', () => {
    it.each([
      ticket,
      { ...ticket, title: 'x'.repeat(255), externalId: 'x'.repeat(255) },
      { ...ticket, type: 2, categoryId: 1, urgency: 5, impact: 1, externalId: 'alert-0001' },
    ])('accepts %j', (input) => {
      expect(ok(CreateTicketInputSchema, input)).toBe(true);
    });
    it.each([
      { title: ticket.title },
      { description: ticket.description },
      { ...ticket, title: '' },
      { ...ticket, title: 'x'.repeat(256) },
      { ...ticket, type: 0 },
      { ...ticket, type: 3 },
      { ...ticket, type: 1.5 },
      { ...ticket, type: '1' },
      { ...ticket, categoryId: 0 },
      { ...ticket, urgency: 6 },
      { ...ticket, impact: 2.5 },
      { ...ticket, externalId: 'x'.repeat(256) },
      { ...ticket, priority: 5 },
    ])('refuses %j', (input) => {
      expect(ok(CreateTicketInputSchema, input)).toBe(false);
    });
    it.each(['a"b', 'a\\b', 'a\nb', 'null', ' NULL '])(
      'refuses the external ID %j and says what is accepted',
      (externalId) => {
        expect(messages(CreateTicketInputSchema, { ...ticket, externalId })).toEqual([
          EXTERNAL_ID_MESSAGE,
        ]);
      }
    );
    it('trims the external ID, so that a line break at the end does not hide the ticket', () => {
      expect(
        CreateTicketInputSchema.parse({ ...ticket, externalId: 'alert-0001\n' })
      ).toMatchObject({
        externalId: 'alert-0001',
      });
    });
  });

  describe('UpdateTicketInputSchema', () => {
    it.each([{ status: 5 }, { title: 'New title' }, { categoryId: 2, urgency: 4 }])(
      'accepts the change %j',
      (change) => {
        expect(ok(UpdateTicketInputSchema, { ticketId: 42, ...change })).toBe(true);
      }
    );
    it.each([{}, { status: undefined }, { titel: 'typo' }])('refuses the change %j', (change) => {
      expect(ok(UpdateTicketInputSchema, { ticketId: 42, ...change })).toBe(false);
    });
    it.each([99, 0, 8, 9, 2.5, '5'])('refuses the status %j and lists the codes', (status) => {
      expect(messages(UpdateTicketInputSchema, { ticketId: 42, status })).toEqual([STATUS_MESSAGE]);
    });
    it.each(['a"b', 'null'])('refuses the external ID %j', (externalId) => {
      expect(messages(UpdateTicketInputSchema, { ticketId: 42, externalId })).toEqual([
        EXTERNAL_ID_MESSAGE,
      ]);
    });
  });

  describe('SearchTicketsInputSchema', () => {
    it.each([
      {},
      { status: [1, 2, 3, 4, 5, 6, 10] },
      { start: 40, limit: 100 },
      { titleContains: "it's 50% (a;b)" },
      { titleContains: 'null' },
    ])('accepts %j', (input) => {
      expect(ok(SearchTicketsInputSchema, input)).toBe(true);
    });
    it.each([{ status: [] }, { limit: 0 }, { limit: 101 }, { start: -1 }, { filter: 'status==1' }])(
      'refuses %j',
      (input) => {
        expect(ok(SearchTicketsInputSchema, input)).toBe(false);
      }
    );
    it.each([
      [{ status: [7] }, STATUS_MESSAGE],
      [{ titleContains: 'say "hi"' }, TITLE_CONTAINS_MESSAGE],
      [{ titleContains: 'C:\\temp' }, TITLE_CONTAINS_MESSAGE],
      [{ titleContains: 'a\nb' }, TITLE_CONTAINS_MESSAGE],
      [{ externalId: 'null' }, EXTERNAL_ID_MESSAGE],
    ])('refuses %j and says what is accepted', (input, message) => {
      expect(messages(SearchTicketsInputSchema, input)).toEqual([message]);
    });
    it('trims the texts it searches for', () => {
      expect(
        SearchTicketsInputSchema.parse({ externalId: ' alert-0001\n', titleContains: ' login\n' })
      ).toEqual({ externalId: 'alert-0001', titleContains: 'login' });
    });
    it.each(['externalId', 'titleContains'])('refuses 256 characters for %s', (field) => {
      expect(ok(SearchTicketsInputSchema, { [field]: 'x'.repeat(256) })).toBe(false);
    });
  });

  it.each([0, -1, 1.5, '42'])('refuses the ticket id %j', (ticketId) => {
    expect(ok(GetTicketInputSchema, { ticketId })).toBe(false);
    expect(ok(GetTicketTimelineInputSchema, { ticketId })).toBe(false);
  });

  it('requires a text for a follow-up and a solution, and refuses an unknown field', () => {
    expect(ok(AddFollowupInputSchema, { ticketId: 42, content: 'Checked', isPrivate: true })).toBe(
      true
    );
    expect(ok(AddFollowupInputSchema, { ticketId: 42, content: '' })).toBe(false);
    // GLPI's own name for isPrivate. If it were ignored, the follow-up would be public.
    expect(ok(AddFollowupInputSchema, { ticketId: 42, content: 'Checked', is_private: true })).toBe(
      false
    );
    expect(ok(AddSolutionInputSchema, { ticketId: 42, content: 'Account disabled' })).toBe(true);
    expect(ok(AddSolutionInputSchema, { ticketId: 42, content: '' })).toBe(false);
  });

  it.each([
    [CreateTicketInputSchema, { ...ticket, title: ' ' }],
    [CreateTicketInputSchema, { ...ticket, description: '\n' }],
    [UpdateTicketInputSchema, { ticketId: 42, title: ' ' }],
    [UpdateTicketInputSchema, { ticketId: 42, description: '\n' }],
    [AddFollowupInputSchema, { ticketId: 42, content: '\n' }],
    [AddSolutionInputSchema, { ticketId: 42, content: '\n' }],
  ])('refuses a blank text (%#)', (schema, input) => {
    expect(messages(schema, input)).toEqual([BLANK_MESSAGE]);
  });
});
