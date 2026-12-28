/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import {
  CLOSED_STATUS_GUID,
  CloseTicketInputSchema,
  CreateTicketActionInputSchema,
  CreateTicketInputSchema,
  GetTicketInputSchema,
  ListCatalogEntriesInputSchema,
  SearchTicketsInputSchema,
  UpdateTicketInputSchema,
} from './types';

const GUID = 'DC97DD1D-0F35-4153-B0E1-0F2E0155365D';
const ticketNumber = 'I161019_000003';
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

describe('EasyVista input schemas', () => {
  it.each(['I161019_000003', 'S161123_000034', '000002'])(
    'accepts the ticket number %s',
    (value) => {
      expect(ok(GetTicketInputSchema, { ticketNumber: value })).toBe(true);
    }
  );
  it.each(['', '.', '..', 'I1/../x', 'I161019 000003', 'I161019_000003\n', undefined])(
    'refuses the ticket number %j',
    (value) => {
      expect(ok(GetTicketInputSchema, { ticketNumber: value })).toBe(false);
      expect(ok(UpdateTicketInputSchema, { ticketNumber: value, urgencyId: 2 })).toBe(false);
      expect(ok(CloseTicketInputSchema, { ticketNumber: value })).toBe(false);
      expect(
        ok(CreateTicketActionInputSchema, { ticketNumber: value, actionTypeId: 17, groupId: 12 })
      ).toBe(false);
    }
  );

  it('fills in the defaults', () => {
    expect(SearchTicketsInputSchema.parse({})).toEqual({ maxRows: 25 });
    expect(ListCatalogEntriesInputSchema.parse({ text: 'VPN' })).toEqual({
      text: 'VPN',
      language: 'en',
      maxRows: 25,
    });
    expect(UpdateTicketInputSchema.parse({ ticketNumber, urgencyId: 2 })).toEqual({
      ticketNumber,
      urgencyId: 2,
      appendDescription: false,
    });
    expect(CloseTicketInputSchema.parse({ ticketNumber })).toEqual({
      ticketNumber,
      statusGuid: CLOSED_STATUS_GUID,
    });
  });

  it.each([
    [{ maxRows: 1000 }, true],
    [{ maxRows: 1001 }, false],
    [{ maxRows: 0 }, false],
    [{ offset: 0 }, true],
    [{ offset: -1 }, false],
    [{ sort: 'recipient.last_name asc,submit_date_ut desc' }, true],
    [{ sort: 'rfc_number' }, true],
    [{ sort: 'submit_date_ut+desc' }, false],
    [{ query: 'external_reference:"alert-123"' }, false],
  ])('checks the search input %j', (input, accepted) => {
    expect(ok(SearchTicketsInputSchema, input)).toBe(accepted);
  });

  it.each([
    [{ text: 'VPN & Wi-Fi' }, true],
    [{ text: 'a"b' }, false],
    [{ text: '' }, false],
    [{}, false],
    [{ text: 'VPN', language: 'fr' }, true],
    [{ text: 'VPN', language: 'de' }, false],
    [{ text: 'VPN', maxRows: 1000, offset: 25 }, true],
    [{ text: 'VPN', offset: -1 }, false],
  ])('checks the catalog input %j', (input, accepted) => {
    expect(ok(ListCatalogEntriesInputSchema, input)).toBe(accepted);
  });

  it('names every language in the description an agent reads', () => {
    const { description } = ListCatalogEntriesInputSchema.shape.language;
    expect(description).toContain('en, fr, ge, it, po, sp, l1, l2, l3, l4, l5, l6');
  });

  it.each([
    [{ catalogGuid: GUID }, true],
    [{ catalogGuid: `{${GUID}}` }, true],
    [{ catalogCode: '46' }, true],
    [{ catalogGuid: '46' }, false],
    [{ title: 'No catalog entry' }, false],
    [{ catalogCode: '46', urgencyId: 1.5 }, false],
    [{ catalogCode: '46', severity: 1 }, false],
    [{ catalogCode: '46', customFields: { e_host: 'host-1', E_SCORE: '73' } }, true],
  ])('checks the new ticket %j', (input, accepted) => {
    expect(ok(CreateTicketInputSchema, input)).toBe(accepted);
  });

  it.each([
    [{ urgencyId: 2 }, undefined],
    [{ description: 'More', appendDescription: true }, undefined],
    [{ customFields: { e_host: 'host-1' } }, undefined],
    [
      {},
      'Provide at least one field to update: description, urgencyId, impactId, externalReference or customFields',
    ],
    [
      { customFields: {} },
      'Provide at least one field to update: description, urgencyId, impactId, externalReference or customFields',
    ],
    [{ urgencyId: 2, appendDescription: true }, 'appendDescription needs a description'],
    [{ urgencyId: 2, title: 'New title' }, 'Unrecognized key: "title"'],
  ])('checks the update %j', (fields, message) => {
    const result = UpdateTicketInputSchema.safeParse({ ticketNumber, ...fields });
    expect(result.success ? undefined : result.error.issues[0].message).toBe(message);
  });

  it.each([
    ['END_DATE_UT'],
    ['CATALOG_GUID'],
    ['available_field_1'],
    ['host'],
    ['e_'],
    ['e_host-name'],
    ['e_host name'],
    [' e_host'],
  ])('refuses the custom field name %j', (name) => {
    const customFields = { [name]: 'value' };
    const refusal = [
      'Start the name of a custom field with e_, and use letters, digits and underscores only.',
    ];
    expect(messages(CreateTicketInputSchema, { catalogCode: '46', customFields })).toEqual(refusal);
    expect(messages(UpdateTicketInputSchema, { ticketNumber, customFields })).toEqual(refusal);
  });

  it.each([[''], [' '], [73], [true], [null], [{ id: 1 }]])(
    'refuses the custom field value %j',
    (value) => {
      const customFields = { e_host: value };
      expect(ok(CreateTicketInputSchema, { catalogCode: '46', customFields })).toBe(false);
      expect(ok(UpdateTicketInputSchema, { ticketNumber, customFields })).toBe(false);
    }
  );

  it('limits the number of custom fields', () => {
    const customFields = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`e_field_${index}`, 'x']));
    expect(ok(CreateTicketInputSchema, { catalogCode: '46', customFields: customFields(50) })).toBe(
      true
    );
    expect(
      messages(CreateTicketInputSchema, { catalogCode: '46', customFields: customFields(51) })
    ).toEqual(['Use at most 50 custom fields.']);
  });

  it.each([
    [{ actionTypeId: 17, groupId: 12 }, undefined],
    [{ actionTypeName: 'Analysis', groupName: 'SOC', description: 'Check host-1' }, undefined],
    [{ actionTypeId: 17 }, 'Provide either groupId or groupName'],
    [{ groupId: 12 }, 'Provide either actionTypeId or actionTypeName'],
    [
      { actionTypeId: 17, actionTypeName: 'Analysis', groupId: 12 },
      'Provide either actionTypeId or actionTypeName',
    ],
    [{ actionTypeId: 17, groupId: 12, groupName: 'SOC' }, 'Provide either groupId or groupName'],
    [{ actionTypeId: 17, groupId: 12, comment: 'Text' }, 'Unrecognized key: "comment"'],
  ])('checks the action %j', (fields, message) => {
    const result = CreateTicketActionInputSchema.safeParse({ ticketNumber, ...fields });
    expect(result.success ? undefined : result.error.issues[0].message).toBe(message);
  });

  it('says what a refused value should look like', () => {
    const ticketMessage = 'Use letters, digits, underscores and hyphens only.';
    const guidMessage = 'Use a GUID, with or without braces.';

    expect(messages(GetTicketInputSchema, { ticketNumber: '..' })).toEqual([ticketMessage]);
    expect(messages(CloseTicketInputSchema, { ticketNumber, statusGuid: 'Closed' })).toEqual([
      guidMessage,
    ]);
    expect(messages(CreateTicketInputSchema, { catalogGuid: '46' })).toEqual([guidMessage]);
    expect(messages(CreateTicketInputSchema, {})).toEqual(['Provide catalogGuid or catalogCode']);
    expect(messages(SearchTicketsInputSchema, { sort: 'submit_date_ut+desc' })).toEqual([
      'Use field names separated by commas, each optionally followed by a space and asc or desc, for example submit_date_ut desc.',
    ]);
    expect(messages(ListCatalogEntriesInputSchema, { text: 'a"b' })).toEqual([
      'Give some text, without double quotes.',
    ]);
  });

  it.each([`{${GUID}`, `${GUID}}`])('refuses the half-braced GUID %s', (value) => {
    expect(ok(CreateTicketInputSchema, { catalogGuid: value })).toBe(false);
    expect(ok(CloseTicketInputSchema, { ticketNumber, statusGuid: value })).toBe(false);
  });

  it.each([GUID, `{${GUID}}`, GUID.toLowerCase()])('takes %s in the JSON Schema too', (value) => {
    const { properties } = z.toJSONSchema(CloseTicketInputSchema, { io: 'input' });
    const { pattern } = properties?.statusGuid as { pattern: string };
    expect(value).toMatch(new RegExp(pattern));
  });

  it.each([
    [SearchTicketsInputSchema, {}, 'search'],
    [SearchTicketsInputSchema, {}, 'fields'],
    [GetTicketInputSchema, { ticketNumber }, 'fields'],
    [CreateTicketInputSchema, { catalogCode: '46' }, 'title'],
    [CreateTicketInputSchema, { catalogCode: '46' }, 'description'],
    [CreateTicketInputSchema, { catalogGuid: GUID }, 'catalogCode'],
    [CreateTicketInputSchema, { catalogCode: '46' }, 'requestorEmail'],
    [CreateTicketInputSchema, { catalogCode: '46' }, 'recipientEmail'],
    [CreateTicketInputSchema, { catalogCode: '46' }, 'externalReference'],
    [UpdateTicketInputSchema, { ticketNumber, urgencyId: 2 }, 'description'],
    [UpdateTicketInputSchema, { ticketNumber, urgencyId: 2 }, 'externalReference'],
    [CreateTicketActionInputSchema, { ticketNumber, groupId: 12 }, 'actionTypeName'],
    [CreateTicketActionInputSchema, { ticketNumber, actionTypeId: 17 }, 'groupName'],
    [CreateTicketActionInputSchema, { ticketNumber, actionTypeId: 17, groupId: 12 }, 'description'],
    [CloseTicketInputSchema, { ticketNumber }, 'comment'],
  ])('refuses a blank text (case %#)', (schema, others, field) => {
    for (const blank of ['', ' ', '\n']) {
      expect(messages(schema, { ...others, [field]: blank })).toEqual([
        'Give some text, or leave this field out.',
      ]);
    }
  });

  it('refuses a value that is too long', () => {
    expect(ok(GetTicketInputSchema, { ticketNumber: 'I'.repeat(51) })).toBe(false);
    expect(ok(SearchTicketsInputSchema, { search: 'x'.repeat(2001) })).toBe(false);
  });
});
