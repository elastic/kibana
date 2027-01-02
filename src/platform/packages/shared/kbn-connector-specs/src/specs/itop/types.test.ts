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
  AddLogEntryInputSchema,
  AssignTicketInputSchema,
  ConfigurationItemInputSchema,
  CreateTicketInputSchema,
  ItopConfigSchema,
  ResolveTicketInputSchema,
  SearchConfigurationItemsInputSchema,
  SearchReferenceDataInputSchema,
  SearchTicketsInputSchema,
  TicketInputSchema,
  UpdateTicketInputSchema,
} from './types';

/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);
const ok = (schema: z.ZodType, value: unknown) => messages(schema, value) === undefined;

const URL_MESSAGE =
  'Enter the https address of iTop, without credentials, a .php page, a query string, or a fragment.';
const ID_MESSAGE = 'Must be an iTop ID: digits only, without a leading zero.';
const BLANK_MESSAGE = 'Must contain more than spaces or line breaks.';
const ticket = { class: 'Incident', ticketId: '12' };
const newTicket = {
  class: 'Incident',
  organizationId: '3',
  title: 'Suspicious login on host-1',
  description: 'See the alert',
};

describe('iTop input schemas', () => {
  describe('ItopConfigSchema', () => {
    it.each([
      'https://itop.example.com',
      'https://itop.example.com:8443/',
      'https://example.com/itop',
      'https://example.com/itop/',
    ])('accepts %s', (url) => {
      expect(ok(ItopConfigSchema, { url })).toBe(true);
    });
    it.each([
      'http://itop.example.com',
      'https:itop.example.com',
      'https://itop.example.com/webservices/rest.php',
      'https://itop.example.com/pages/UI.php/',
      'https://itop.example.com/?a=1',
      'https://itop.example.com/?',
      'https://itop.example.com/#',
      'https://user:password@itop.example.com',
      'https://user@itop.example.com',
    ])('refuses %s', (url) => {
      expect(messages(ItopConfigSchema, { url })).toEqual([URL_MESSAGE]);
    });
    it('refuses an unknown setting', () => {
      expect(ok(ItopConfigSchema, { url: 'https://itop.example.com', token: 'x' })).toBe(false);
    });
  });

  // iTop runs a text that is not a number as an OQL query, wherever it expects an ID.
  describe('IDs', () => {
    const idFields: Array<[string, z.ZodType, (id: unknown) => unknown]> = [
      ['ticketId', TicketInputSchema, (id) => ({ ...ticket, ticketId: id })],
      ['organizationId', CreateTicketInputSchema, (id) => ({ ...newTicket, organizationId: id })],
      ['callerId', CreateTicketInputSchema, (id) => ({ ...newTicket, callerId: id })],
      ['serviceId', CreateTicketInputSchema, (id) => ({ ...newTicket, serviceId: id })],
      [
        'serviceSubcategoryId',
        UpdateTicketInputSchema,
        (id) => ({ ...ticket, serviceSubcategoryId: id }),
      ],
      [
        'configurationItemIds',
        CreateTicketInputSchema,
        (id) => ({ ...newTicket, configurationItemIds: [id] }),
      ],
      ['teamId', AssignTicketInputSchema, (id) => ({ ...ticket, teamId: id, agentId: '29' })],
      ['agentId', AssignTicketInputSchema, (id) => ({ ...ticket, teamId: '51', agentId: id })],
      [
        'configurationItemId',
        SearchTicketsInputSchema,
        (id) => ({ class: 'Incident', configurationItemId: id }),
      ],
      ['configurationItemId', ConfigurationItemInputSchema, (id) => ({ configurationItemId: id })],
    ];
    it.each(idFields)('%s takes digits only', (_field, schema, withId) => {
      expect(ok(schema, withId('12'))).toBe(true);
      expect(ok(schema, withId('9'.repeat(19)))).toBe(true);
      for (const id of [
        "SELECT Organization WHERE name = 'Demo'",
        "1' OR '1'='1",
        '1\n',
        '0',
        '007',
        '-1',
        '',
      ]) {
        expect(messages(schema, withId(id))).toContain(ID_MESSAGE);
      }
      expect(ok(schema, withId('9'.repeat(20)))).toBe(false);
      expect(ok(schema, withId({ name: 'Demo' }))).toBe(false);
      expect(ok(schema, withId(12))).toBe(false);
    });
  });

  it.each([
    [CreateTicketInputSchema, newTicket, 'title', 255],
    [CreateTicketInputSchema, newTicket, 'description', 65535],
    [UpdateTicketInputSchema, ticket, 'title', 255],
    [UpdateTicketInputSchema, ticket, 'description', 65535],
    [ResolveTicketInputSchema, ticket, 'solution', 65535],
    [ResolveTicketInputSchema, { ...ticket, solution: 'x' }, 'resolutionCode', 255],
    [AddLogEntryInputSchema, { ...ticket, visibility: 'private' }, 'message', 65535],
    [SearchTicketsInputSchema, { class: 'Incident' }, 'text', 255],
    [SearchConfigurationItemsInputSchema, {}, 'nameContains', 255],
    [SearchReferenceDataInputSchema, { type: 'Team' }, 'nameContains', 255],
  ])('refuses a blank or too long text (%#)', (schema, input, field, max) => {
    for (const blank of ['', ' ', '\n', ' \t\r\n']) {
      expect(messages(schema, { ...input, [field]: blank })).toEqual([BLANK_MESSAGE]);
    }
    expect(ok(schema, { ...input, [field]: 'x'.repeat(max) })).toBe(true);
    expect(ok(schema, { ...input, [field]: 'x'.repeat(max + 1) })).toBe(false);
  });

  describe('SearchTicketsInputSchema', () => {
    it.each([
      { class: 'UserRequest' },
      { class: 'Incident', status: ['ongoing', 'resolved', 'closed'], limit: 100, page: 10000 },
    ])('accepts %j', (input) => {
      expect(ok(SearchTicketsInputSchema, input)).toBe(true);
    });
    it.each([
      {},
      { class: 'Ticket' },
      { class: 'Incident', status: [] },
      { class: 'Incident', status: ['new'] },
      { class: 'Incident', limit: 0 },
      { class: 'Incident', limit: 101 },
      { class: 'Incident', page: 0 },
      { class: 'Incident', page: 10001 },
      { class: 'Incident', oql: 'SELECT User' },
    ])('refuses %j', (input) => {
      expect(ok(SearchTicketsInputSchema, input)).toBe(false);
    });
    it('trims the text, so that a line break at the end does not hide the ticket', () => {
      expect(SearchTicketsInputSchema.parse({ class: 'Incident', text: ' alert-1\n' })).toEqual({
        class: 'Incident',
        text: 'alert-1',
      });
    });
  });

  describe('CreateTicketInputSchema', () => {
    it.each([
      {},
      { urgency: 4, impact: 3, origin: 'monitoring' },
      { class: 'UserRequest', requestType: 'service_request', origin: 'in_person' },
      { configurationItemIds: Array(100).fill('1') },
    ])('accepts %j', (change) => {
      expect(ok(CreateTicketInputSchema, { ...newTicket, ...change })).toBe(true);
    });
    it.each([
      { class: undefined },
      { organizationId: undefined },
      { title: undefined },
      { description: undefined },
      { urgency: 5 },
      { urgency: '1' },
      { impact: 4 },
      { impact: 0 },
      { origin: 'alert' },
      { requestType: 'change' },
      { configurationItemIds: Array(101).fill('1') },
      { status: 'closed' },
      { priority: 1 },
    ])('refuses %j', (change) => {
      expect(ok(CreateTicketInputSchema, { ...newTicket, ...change })).toBe(false);
    });
  });

  describe('UpdateTicketInputSchema', () => {
    it.each([{ title: 'New title' }, { urgency: 1 }, { teamId: '51', agentId: '32' }])(
      'accepts the change %j',
      (change) => {
        expect(ok(UpdateTicketInputSchema, { ...ticket, ...change })).toBe(true);
      }
    );
    it.each([{}, { title: undefined }])('needs a change, unlike %j', (change) => {
      expect(messages(UpdateTicketInputSchema, { ...ticket, ...change })).toEqual([
        'Provide at least one field to change.',
      ]);
    });
    // iTop takes a status here, and so closes a ticket without a solution.
    it.each([{ status: 'closed' }, { priority: 1 }, { organizationId: '3' }])(
      'refuses the change %j',
      (change) => {
        expect(ok(UpdateTicketInputSchema, { ...ticket, title: 'x', ...change })).toBe(false);
      }
    );
  });

  it('always asks who can read a log entry', () => {
    const entry = { ...ticket, message: 'Checked' };
    expect(ok(AddLogEntryInputSchema, { ...entry, visibility: 'public' })).toBe(true);
    expect(ok(AddLogEntryInputSchema, entry)).toBe(false);
    expect(ok(AddLogEntryInputSchema, { ...entry, visibility: 'internal' })).toBe(false);
  });

  // iTop assigns a ticket to nobody when both are missing.
  it.each([{}, { teamId: '51' }, { agentId: '29' }])('does not assign with %j', (input) => {
    expect(ok(AssignTicketInputSchema, { ...ticket, ...input })).toBe(false);
  });

  it('searches for a configuration item by its name or by its address, not both', () => {
    const message = ['Provide either nameContains or ipAddress.'];
    const schema = SearchConfigurationItemsInputSchema;
    expect(ok(schema, { nameContains: 'server' })).toBe(true);
    expect(ok(schema, { ipAddress: '10.0.0.5' })).toBe(true);
    expect(messages(schema, {})).toEqual(message);
    expect(messages(schema, { nameContains: 'server', ipAddress: '10.0.0.5' })).toEqual(message);
  });

  it('refuses another class as reference data', () => {
    expect(ok(SearchReferenceDataInputSchema, { type: 'ServiceSubcategory' })).toBe(true);
    expect(ok(SearchReferenceDataInputSchema, { type: 'User' })).toBe(false);
  });
});
