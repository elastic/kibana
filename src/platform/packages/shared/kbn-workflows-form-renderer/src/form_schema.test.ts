/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RJSFSchema } from '@rjsf/utils';
import type { FormInputs, FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { toActiveInputs, toFormSchema, toFormUiSchema, toSentenceCase } from './form_schema';
import {
  CheckboxesWidget,
  DateTimeWidget,
  DateWidget,
  TimeWidget,
  UrlWidget,
  CheckboxWidget,
  EmailWidget,
  HiddenWidget,
  JsonObjectField,
  PasswordWidget,
  RadioWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  ToggleWidget,
  UpDownWidget,
} from './form_widgets';

const inputs: FormInputs = {
  type: 'object',
  title: 'Root title',
  description: 'Root description',
  properties: {
    name: { type: 'string' },
    email: { type: 'string', format: 'email' },
    count: { type: 'integer' },
    agree: { type: 'boolean' },
    kind: { type: 'string', enum: ['a', 'b'] },
    tags: { type: 'array', items: { type: 'string', enum: ['x', 'y'] } },
    contact: {
      type: 'object',
      properties: { phone: { type: 'string' }, site: { type: 'string', format: 'uri' } },
    },
    steps: { type: 'array', items: { type: 'object', properties: { note: { type: 'string' } } } },
  },
};

describe('toFormSchema', () => {
  it('keeps the inputs as they are', () => {
    const schema = toFormSchema(inputs);
    expect(schema.type).toBe('object');
    expect(JSON.stringify(schema)).toContain('"format":"email"');
  });

  it('makes inputs without a type an object form', () => {
    expect(toFormSchema({ properties: { a: { type: 'string' } } } as FormInputs).type).toBe(
      'object'
    );
  });

  it('titles a field without a title with its name in sentence case', () => {
    const schema = toFormSchema({
      type: 'object',
      properties: {
        bug_count: { type: 'number' },
        summary: { type: 'string', title: 'What broke?' },
        contact: { type: 'object', properties: { phoneNumber: { type: 'string' } } },
      },
    } as FormInputs);
    const properties = schema.properties as Record<string, RJSFSchema>;
    expect(properties.bug_count.title).toBe('Bug count');
    expect(properties.summary.title).toBe('What broke?');
    expect((properties.contact.properties as Record<string, RJSFSchema>).phoneNumber.title).toBe(
      'Phone number'
    );
  });

  it.each([
    ['summary', 'Summary'],
    ['bug_count', 'Bug count'],
    ['bugCount', 'Bug count'],
    ['ticket-id', 'Ticket id'],
    ['incident_URL', 'Incident URL'],
  ])('converts %s to %s', (name, label) => {
    expect(toSentenceCase(name)).toBe(label);
  });

  it('returns an empty object form without inputs', () => {
    expect(toFormSchema(undefined)).toMatchObject({ type: 'object', properties: {} });
  });
});

describe('toFormSchema tuples and built-in definitions', () => {
  it('keeps the item schemas of a tuple', () => {
    const schema = toFormSchema({
      type: 'object',
      properties: { pair: { type: 'array', items: [{ type: 'string' }, { type: 'number' }] } },
    } as FormInputs);
    expect((schema.properties?.pair as RJSFSchema).items).toEqual([
      { type: 'string' },
      { type: 'number' },
    ]);
  });

  it('puts the built-in definitions on the root, so RJSF resolves their refs', () => {
    const schema = toFormSchema({ type: 'object', properties: {} } as FormInputs) as RJSFSchema & {
      kibana?: { definitions?: Record<string, unknown> };
    };
    expect(schema.kibana?.definitions).toHaveProperty('alertingV2NotificationGroup');
  });
});

describe('toFormSchema password fields', () => {
  it('does not put a password default in the form', () => {
    const schema = toFormSchema({
      type: 'object',
      properties: {
        secret: { type: 'string', format: 'password', default: 'fallback' },
        name: { type: 'string', default: 'Ada' },
      },
    } as FormInputs);
    expect(schema.properties?.secret).not.toHaveProperty('default');
    expect(schema.properties?.name).toHaveProperty('default', 'Ada');
  });
});

describe('toFormUiSchema', () => {
  it('uses the JSON editor for a map with empty properties', () => {
    const ui = toFormUiSchema(
      {
        type: 'object',
        properties: {
          labels: { type: 'object', properties: {}, additionalProperties: { type: 'string' } },
        },
      } as FormInputs,
      undefined
    );
    expect(ui.labels['ui:field']).toBe(JsonObjectField);
  });

  it('picks a date, time, or URL widget from the string format', () => {
    const formats: FormInputs = {
      type: 'object',
      properties: {
        day: { type: 'string', format: 'date' },
        slot: { type: 'string', format: 'date-time' },
        start: { type: 'string', format: 'time' },
        site: { type: 'string', format: 'uri' },
        id: { type: 'string', format: 'uuid' },
        secret: { type: 'string', format: 'password' },
        pin: { type: 'string', format: 'password', enum: ['1234', '5678'] },
      },
    } as FormInputs;
    const ui = toFormUiSchema(formats, undefined);
    expect(ui.secret['ui:widget']).toBe(PasswordWidget);
    expect(ui.pin['ui:widget']).toBe(PasswordWidget);
    expect(ui.day['ui:widget']).toBe(DateWidget);
    expect(ui.slot['ui:widget']).toBe(DateTimeWidget);
    expect(ui.start['ui:widget']).toBe(TimeWidget);
    expect(ui.site['ui:widget']).toBe(UrlWidget);
    expect(ui.id['ui:widget']).toBe(TextWidget);
  });

  it('picks a default widget component per field type', () => {
    const ui = toFormUiSchema(inputs, undefined);
    expect(ui.name['ui:widget']).toBe(TextWidget);
    expect(ui.email['ui:widget']).toBe(EmailWidget);
    expect(ui.count['ui:widget']).toBe(UpDownWidget);
    expect(ui.agree['ui:widget']).toBe(CheckboxWidget);
    expect(ui.kind['ui:widget']).toBe(SelectWidget);
    expect(ui.tags['ui:widget']).toBe(CheckboxesWidget);
    expect(ui.contact.phone['ui:widget']).toBe(TextWidget);
    expect(ui.steps.items.note['ui:widget']).toBe(TextWidget);
  });

  it('maps every named widget to its component', () => {
    const ui = toFormUiSchema(inputs, {
      name: { 'ui:widget': 'textarea', 'ui:options': { rows: 3 } },
      kind: { 'ui:widget': 'radio' },
      agree: { 'ui:widget': 'toggle' },
      email: { 'ui:widget': 'hidden' },
    });
    expect(ui.name).toEqual({ 'ui:widget': TextareaWidget, 'ui:options': { rows: 3 } });
    expect(ui.kind['ui:widget']).toBe(RadioWidget);
    expect(ui.agree['ui:widget']).toBe(ToggleWidget);
    expect(ui.email['ui:widget']).toBe(HiddenWidget);
  });

  it('gives a list its minItems and whether its items are groups', () => {
    const ui = toFormUiSchema(
      {
        type: 'object',
        properties: {
          labels: { type: 'array', minItems: 1, items: { type: 'string' } },
          people: {
            type: 'array',
            items: { type: 'object', properties: { name: { type: 'string' } } },
          },
        },
      } as FormInputs,
      { labels: { 'ui:options': { copyable: true } } } as FormUi
    );
    expect(ui.labels['ui:options']).toEqual({ copyable: true, minItems: 1, objectItems: false });
    expect(ui.people['ui:options']).toEqual({ minItems: 0, objectItems: true });
  });

  it('keeps only declared fields in ui:order and adds the rest wildcard', () => {
    const ui = toFormUiSchema(inputs, { 'ui:order': ['reason', 'kind', 'name'] } as FormUi);
    expect(ui['ui:order']).toEqual(['kind', 'name', '*']);
  });

  it('sets a default submit text and keeps the author text', () => {
    expect(toFormUiSchema(inputs, undefined)['ui:submitButtonOptions']).toEqual({
      submitText: 'Submit',
    });
    expect(
      toFormUiSchema(inputs, { 'ui:submitButtonOptions': { submitText: 'Send' } } as FormUi)[
        'ui:submitButtonOptions'
      ]
    ).toEqual({ submitText: 'Send' });
  });
});

describe('toFormSchema refs that fan out', () => {
  it('does not do unbounded work for definitions that each hold two of the next', () => {
    // 40 levels, two refs each: inlined in full this is 2^40 schemas.
    const levels = 40;
    const $defs = Object.fromEntries(
      Array.from({ length: levels }, (_, level) => [
        `level${level}`,
        {
          type: 'object',
          properties:
            level === levels - 1
              ? { leaf: { type: 'string' } }
              : {
                  a: { $ref: `#/$defs/level${level + 1}` },
                  b: { $ref: `#/$defs/level${level + 1}` },
                },
        },
      ])
    );

    const schema = toFormSchema({
      type: 'object',
      $defs,
      properties: { root: { $ref: '#/$defs/level0' } },
    } as unknown as FormInputs);

    expect(schema.properties?.root).toMatchObject({ type: 'object' });
  });
});

describe('toFormSchema with a branch that extends a referenced object', () => {
  it('keeps the fields of the definition', () => {
    const refInputs = {
      definitions: {
        Contact: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      },
      properties: { kind: { type: 'string' }, contact: { $ref: '#/definitions/Contact' } },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { contact: { properties: { email: { type: 'string' } } } } },
    } as unknown as FormInputs;
    const contact = toFormSchema(toActiveInputs(refInputs, { kind: 'bug' }))?.properties
      ?.contact as RJSFSchema;
    expect(Object.keys(contact.properties ?? {})).toEqual(['name', 'email']);
    expect(contact.required).toEqual(['name']);
  });
});
