/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getTriggerSchema } from '.';
import {
  DEFAULT_FORM_TRIGGER_ID,
  FORM_TRIGGER_ID_ERROR,
  FORM_UI_FIELDS_MAX,
  FORM_UI_TEXT_MAX_LENGTH,
  FormTriggerSchema,
  MULTIPLE_FORM_TRIGGERS_ERROR,
} from './form_trigger_schema';
import { generateLightweightYamlSchema } from '../../lib/generate_yaml_schema_from_connectors';
import { WorkflowSchema } from '../../schema';

const formInputs = {
  properties: { summary: { type: 'string' } },
  required: ['summary'],
};

const workflowWith = (triggers: unknown[]) => ({
  name: 'form workflow',
  triggers,
  steps: [{ name: 'log', type: 'console', with: { message: 'hi' } }],
});

describe('FormTriggerSchema', () => {
  it('accepts a form trigger with a title, description, id, and inputs', () => {
    const result = FormTriggerSchema.safeParse({
      type: 'form',
      id: 'report-incident',
      title: 'Report an incident',
      description: 'Tell us what happened',
      inputs: formInputs,
    });

    expect(result.success).toBe(true);
  });

  it('sets the default form id when the id is omitted', () => {
    expect(FormTriggerSchema.parse({ type: 'form', title: 'Form' }).id).toBe(
      DEFAULT_FORM_TRIGGER_ID
    );
    expect(FormTriggerSchema.parse({ type: 'form', title: 'Form', id: 'intake' }).id).toBe(
      'intake'
    );
  });

  it('requires a non-empty title', () => {
    expect(FormTriggerSchema.safeParse({ type: 'form' }).success).toBe(false);
    expect(FormTriggerSchema.safeParse({ type: 'form', title: '   ' }).success).toBe(false);
  });

  it.each(['Default', '-form', 'my form', 'a'.repeat(65)])('rejects the form id "%s"', (id) => {
    const result = FormTriggerSchema.safeParse({ type: 'form', title: 'Form', id });

    expect(result.success).toBe(false);
  });

  it('explains the allowed form id characters', () => {
    const result = FormTriggerSchema.safeParse({ type: 'form', title: 'Form', id: 'My Form' });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({ message: FORM_TRIGGER_ID_ERROR, path: ['id'] }),
    ]);
  });

  it('accepts a password field as a display hint', () => {
    const result = FormTriggerSchema.safeParse({
      type: 'form',
      title: 'Form',
      inputs: {
        properties: { secret: { type: 'string', format: 'password' } },
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects legacy array inputs', () => {
    const result = FormTriggerSchema.safeParse({
      type: 'form',
      title: 'Form',
      inputs: [{ name: 'summary', type: 'string' }],
    });

    expect(result.success).toBe(false);
  });
});

describe('FormTriggerSchema inputs', () => {
  it('drops a root allOf: forms do not support if/then/else rules yet', () => {
    const result = FormTriggerSchema.safeParse({
      type: 'form',
      title: 'Form',
      inputs: {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['a', 'b'] } },
        allOf: [{ if: { properties: { kind: { const: 'a' } } }, then: { required: ['kind'] } }],
      },
    });
    expect(result.success).toBe(true);
    expect(result.data?.inputs).not.toHaveProperty('allOf');
  });
});

describe('FormTriggerSchema ui', () => {
  const parse = (ui: unknown) => FormTriggerSchema.safeParse({ type: 'form', title: 'Form', ui });

  it('accepts the supported uiSchema subset', () => {
    const ui = {
      'ui:order': ['kind', 'details', '*'],
      'ui:submitButtonOptions': { submitText: 'Send report' },
      kind: { 'ui:widget': 'radio' },
      details: {
        'ui:widget': 'textarea',
        'ui:placeholder': 'Tell us more',
        'ui:options': { rows: 6 },
      },
      notify: { 'ui:widget': 'toggle', 'ui:help': 'We only email you about this report.' },
    };
    const result = parse(ui);
    expect(result.success).toBe(true);
    expect(result.data?.ui).toEqual(ui);
  });

  it('rejects an unknown widget', () => {
    expect(parse({ kind: { 'ui:widget': 'MyCustomWidget' } }).success).toBe(false);
  });

  it('rejects custom fields', () => {
    expect(parse({ kind: { 'ui:field': 'SectionField' } }).success).toBe(false);
  });

  it('rejects markdown options', () => {
    expect(parse({ kind: { 'ui:options': { enableMarkdownInDescription: true } } }).success).toBe(
      false
    );
    expect(parse({ 'ui:globalOptions': { enableMarkdownInDescription: true } }).success).toBe(
      false
    );
  });

  it('rejects ui:title and ui:description: the field schema holds them', () => {
    expect(parse({ kind: { 'ui:title': 'Kind' } }).success).toBe(false);
    expect(parse({ kind: { 'ui:description': 'Pick one' } }).success).toBe(false);
  });

  it('rejects text over the length limit', () => {
    expect(parse({ kind: { 'ui:help': 'x'.repeat(FORM_UI_TEXT_MAX_LENGTH + 1) } }).success).toBe(
      false
    );
  });

  it(`rejects more than ${FORM_UI_FIELDS_MAX} fields`, () => {
    const ui = Object.fromEntries(
      Array.from({ length: FORM_UI_FIELDS_MAX + 3 }, (_, index) => [
        `field_${index}`,
        { 'ui:widget': 'text' },
      ])
    );
    expect(parse(ui).success).toBe(false);
  });
});

describe('form trigger switch (workflowsManagement.forms.enabled)', () => {
  const formWorkflow = workflowWith([{ type: 'form', title: 'Form' }]);

  it('leaves the form trigger out of a generated schema by default', () => {
    expect(getTriggerSchema().safeParse({ type: 'form', title: 'Form' }).success).toBe(false);
    expect(generateLightweightYamlSchema().safeParse(formWorkflow).success).toBe(false);
  });

  it('includes the form trigger with includeFormTrigger', () => {
    const options = { includeFormTrigger: true };

    expect(getTriggerSchema([], options).safeParse({ type: 'form', title: 'Form' }).success).toBe(
      true
    );
    expect(
      getTriggerSchema(['cases.updated'], options).safeParse({ type: 'form', title: 'Form' })
        .success
    ).toBe(true);
    expect(generateLightweightYamlSchema([], options).safeParse(formWorkflow).success).toBe(true);
  });
});

describe.each([
  ['WorkflowSchema', WorkflowSchema],
  [
    'generateLightweightYamlSchema',
    generateLightweightYamlSchema([], { includeFormTrigger: true }),
  ],
])('form triggers in %s', (_name, schema) => {
  it('accepts one form trigger next to other triggers', () => {
    const result = schema.safeParse(
      workflowWith([{ type: 'manual' }, { type: 'form', title: 'Form', inputs: formInputs }])
    );

    expect(result.success).toBe(true);
  });

  it('rejects a second form trigger', () => {
    const result = schema.safeParse(
      workflowWith([
        { type: 'form', title: 'First' },
        { type: 'form', title: 'Second', id: 'second' },
      ])
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ message: MULTIPLE_FORM_TRIGGERS_ERROR, path: ['triggers', 1] }),
    ]);
  });

  it('accepts separate inputs on the form and the manual trigger', () => {
    const result = schema.safeParse(
      workflowWith([
        { type: 'manual', inputs: { properties: { priority: { type: 'string' } } } },
        { type: 'form', title: 'Form', inputs: formInputs },
      ])
    );

    expect(result.success).toBe(true);
  });
});
