/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RJSFSchema } from '@rjsf/utils';
import type { PageInputs, PageUi } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { toFormSchema, toFormUiSchema, toSentenceCase } from './page_form_schema';
import {
  CheckboxesWidget,
  DateTimeWidget,
  DateWidget,
  TimeWidget,
  UrlWidget,
  CheckboxWidget,
  EmailWidget,
  HiddenWidget,
  RadioWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  ToggleWidget,
  UpDownWidget,
} from './page_widgets';

const inputs: PageInputs = {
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
  allOf: [
    {
      if: { properties: { kind: { const: 'a' } }, required: ['kind'] },
      then: { properties: { reason: { type: 'string', format: 'email' } } },
    },
  ],
};

const allFields = new Set(['name', 'email', 'count', 'agree', 'kind', 'tags', 'contact', 'steps']);

describe('toFormSchema', () => {
  it('keeps the inputs as they are, with the conditional rules', () => {
    const schema = toFormSchema(inputs);
    expect(schema.type).toBe('object');
    expect(JSON.stringify(schema)).toContain('"format":"email"');
    expect(schema.allOf).toHaveLength(1);
  });

  it('makes inputs without a type an object form', () => {
    expect(toFormSchema({ properties: { a: { type: 'string' } } } as PageInputs).type).toBe(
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
    } as PageInputs);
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
    expect(toFormSchema(undefined)).toEqual({ type: 'object', properties: {} });
  });
});

describe('toFormUiSchema', () => {
  it('picks a date, time, or URL widget from the string format', () => {
    const formats: PageInputs = {
      type: 'object',
      properties: {
        day: { type: 'string', format: 'date' },
        slot: { type: 'string', format: 'date-time' },
        start: { type: 'string', format: 'time' },
        site: { type: 'string', format: 'uri' },
        id: { type: 'string', format: 'uuid' },
      },
    } as PageInputs;
    const ui = toFormUiSchema(formats, undefined, new Set(['day', 'slot', 'start', 'site', 'id']));
    expect(ui.day['ui:widget']).toBe(DateWidget);
    expect(ui.slot['ui:widget']).toBe(DateTimeWidget);
    expect(ui.start['ui:widget']).toBe(TimeWidget);
    expect(ui.site['ui:widget']).toBe(UrlWidget);
    expect(ui.id['ui:widget']).toBe(TextWidget);
  });

  it('picks a default widget component per field type', () => {
    const ui = toFormUiSchema(inputs, undefined, allFields);
    expect(ui.name['ui:widget']).toBe(TextWidget);
    expect(ui.email['ui:widget']).toBe(EmailWidget);
    expect(ui.count['ui:widget']).toBe(UpDownWidget);
    expect(ui.agree['ui:widget']).toBe(CheckboxWidget);
    expect(ui.kind['ui:widget']).toBe(SelectWidget);
    expect(ui.tags['ui:widget']).toBe(CheckboxesWidget);
    expect(ui.contact.phone['ui:widget']).toBe(TextWidget);
    expect(ui.steps.items.note['ui:widget']).toBe(TextWidget);
    // A field that only a branch declares gets a widget too.
    expect(ui.reason['ui:widget']).toBe(EmailWidget);
  });

  it('maps every named widget to its component', () => {
    const ui = toFormUiSchema(
      inputs,
      {
        name: { 'ui:widget': 'textarea', 'ui:options': { rows: 3 } },
        kind: { 'ui:widget': 'radio' },
        agree: { 'ui:widget': 'toggle' },
        email: { 'ui:widget': 'hidden' },
      },
      allFields
    );
    expect(ui.name).toEqual({ 'ui:widget': TextareaWidget, 'ui:options': { rows: 3 } });
    expect(ui.kind['ui:widget']).toBe(RadioWidget);
    expect(ui.agree['ui:widget']).toBe(ToggleWidget);
    expect(ui.email['ui:widget']).toBe(HiddenWidget);
  });

  it('keeps only active fields in ui:order and adds the rest wildcard', () => {
    const ui = toFormUiSchema(
      inputs,
      { 'ui:order': ['reason', 'kind', 'name'] } as PageUi,
      new Set(['kind', 'name'])
    );
    expect(ui['ui:order']).toEqual(['kind', 'name', '*']);
  });

  it('puts the fields of a branch right after the field its condition checks', () => {
    const conditional = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        attendance: { type: 'string' },
        notes: { type: 'string' },
      },
      allOf: [
        {
          if: { properties: { attendance: { const: 'in person' } } },
          then: { properties: { city: { type: 'string' } } },
          else: { properties: { link: { type: 'string' } } },
        },
        {
          if: { properties: { attendance: { const: 'in person' } } },
          then: { properties: { diet: { type: 'string' } } },
        },
      ],
    } as PageInputs;
    const ui = toFormUiSchema(
      conditional,
      undefined,
      new Set(['name', 'attendance', 'notes', 'city', 'diet'])
    );
    expect(ui['ui:order']).toEqual(['name', 'attendance', 'city', 'diet', 'notes', '*']);
  });

  it('sets a default submit text and keeps the author text', () => {
    expect(toFormUiSchema(inputs, undefined, allFields)['ui:submitButtonOptions']).toEqual({
      submitText: 'Submit',
    });
    expect(
      toFormUiSchema(
        inputs,
        { 'ui:submitButtonOptions': { submitText: 'Send' } } as PageUi,
        allFields
      )['ui:submitButtonOptions']
    ).toEqual({ submitText: 'Send' });
  });
});
