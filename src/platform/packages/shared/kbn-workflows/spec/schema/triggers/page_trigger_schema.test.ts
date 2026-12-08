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
  DEFAULT_PAGE_TRIGGER_ID,
  MULTIPLE_PAGE_TRIGGERS_ERROR,
  PAGE_INPUT_RULES_MAX,
  PAGE_TRIGGER_ID_ERROR,
  PAGE_UI_FIELDS_MAX,
  PAGE_UI_TEXT_MAX_LENGTH,
  PageTriggerSchema,
} from './page_trigger_schema';
import { generateLightweightYamlSchema } from '../../lib/generate_yaml_schema_from_connectors';
import { WorkflowSchema } from '../../schema';

const pageInputs = {
  properties: { summary: { type: 'string' } },
  required: ['summary'],
};

const workflowWith = (triggers: unknown[]) => ({
  name: 'page workflow',
  triggers,
  steps: [{ name: 'log', type: 'console', with: { message: 'hi' } }],
});

describe('PageTriggerSchema', () => {
  it('accepts a page trigger with a title, description, id, and inputs', () => {
    const result = PageTriggerSchema.safeParse({
      type: 'page',
      id: 'report-incident',
      title: 'Report an incident',
      description: 'Tell us what happened',
      inputs: pageInputs,
    });

    expect(result.success).toBe(true);
  });

  it('sets the default page id when the id is omitted', () => {
    expect(PageTriggerSchema.parse({ type: 'page', title: 'Page' }).id).toBe(
      DEFAULT_PAGE_TRIGGER_ID
    );
    expect(PageTriggerSchema.parse({ type: 'page', title: 'Page', id: 'intake' }).id).toBe(
      'intake'
    );
  });

  it('requires a non-empty title', () => {
    expect(PageTriggerSchema.safeParse({ type: 'page' }).success).toBe(false);
    expect(PageTriggerSchema.safeParse({ type: 'page', title: '   ' }).success).toBe(false);
  });

  it.each(['Default', '-page', 'my page', 'a'.repeat(65)])('rejects the page id "%s"', (id) => {
    const result = PageTriggerSchema.safeParse({ type: 'page', title: 'Page', id });

    expect(result.success).toBe(false);
  });

  it('explains the allowed page id characters', () => {
    const result = PageTriggerSchema.safeParse({ type: 'page', title: 'Page', id: 'My Page' });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({ message: PAGE_TRIGGER_ID_ERROR, path: ['id'] }),
    ]);
  });

  it('accepts a password field as a display hint', () => {
    const result = PageTriggerSchema.safeParse({
      type: 'page',
      title: 'Page',
      inputs: {
        properties: { secret: { type: 'string', format: 'password' } },
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects legacy array inputs', () => {
    const result = PageTriggerSchema.safeParse({
      type: 'page',
      title: 'Page',
      inputs: [{ name: 'summary', type: 'string' }],
    });

    expect(result.success).toBe(false);
  });
});

describe('PageTriggerSchema conditional inputs', () => {
  const conditionalInputs = {
    type: 'object',
    properties: { kind: { type: 'string', enum: ['a', 'b'] } },
    required: ['kind'],
    allOf: [
      {
        if: { properties: { kind: { const: 'a' } }, required: ['kind'] },
        then: { properties: { details: { type: 'string' } }, required: ['details'] },
        else: { properties: { reason: { type: 'string' } } },
      },
    ],
  };
  const parse = (inputs: unknown) =>
    PageTriggerSchema.safeParse({ type: 'page', title: 'Page', inputs });

  it('accepts a root allOf of if/then/else rules', () => {
    const result = parse(conditionalInputs);
    expect(result.success).toBe(true);
    expect(result.data?.inputs).toEqual(conditionalInputs);
  });

  it('rejects a rule without if', () => {
    expect(parse({ ...conditionalInputs, allOf: [{ then: { required: ['kind'] } }] }).success).toBe(
      false
    );
  });

  it('rejects unknown keywords in a rule', () => {
    expect(parse({ ...conditionalInputs, allOf: [{ if: {}, not: {} }] }).success).toBe(false);
  });

  it(`rejects more than ${PAGE_INPUT_RULES_MAX} rules`, () => {
    const [rule] = conditionalInputs.allOf;
    expect(
      parse({ ...conditionalInputs, allOf: Array(PAGE_INPUT_RULES_MAX + 1).fill(rule) }).success
    ).toBe(false);
  });

  it('still checks that root required fields exist in properties', () => {
    expect(parse({ ...conditionalInputs, required: ['details'] }).success).toBe(false);
  });
});

describe('PageTriggerSchema ui', () => {
  const parse = (ui: unknown) => PageTriggerSchema.safeParse({ type: 'page', title: 'Page', ui });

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
    expect(parse({ kind: { 'ui:help': 'x'.repeat(PAGE_UI_TEXT_MAX_LENGTH + 1) } }).success).toBe(
      false
    );
  });

  it(`rejects more than ${PAGE_UI_FIELDS_MAX} fields`, () => {
    const ui = Object.fromEntries(
      Array.from({ length: PAGE_UI_FIELDS_MAX + 3 }, (_, index) => [
        `field_${index}`,
        { 'ui:widget': 'text' },
      ])
    );
    expect(parse(ui).success).toBe(false);
  });
});

describe('page trigger switch (workflowsManagement.pages.enabled)', () => {
  const pageWorkflow = workflowWith([{ type: 'page', title: 'Page' }]);

  it('leaves the page trigger out of a generated schema by default', () => {
    expect(getTriggerSchema().safeParse({ type: 'page', title: 'Page' }).success).toBe(false);
    expect(generateLightweightYamlSchema().safeParse(pageWorkflow).success).toBe(false);
  });

  it('includes the page trigger with includePageTrigger', () => {
    const options = { includePageTrigger: true };

    expect(getTriggerSchema([], options).safeParse({ type: 'page', title: 'Page' }).success).toBe(
      true
    );
    expect(
      getTriggerSchema(['cases.updated'], options).safeParse({ type: 'page', title: 'Page' })
        .success
    ).toBe(true);
    expect(generateLightweightYamlSchema([], options).safeParse(pageWorkflow).success).toBe(true);
  });
});

describe.each([
  ['WorkflowSchema', WorkflowSchema],
  [
    'generateLightweightYamlSchema',
    generateLightweightYamlSchema([], { includePageTrigger: true }),
  ],
])('page triggers in %s', (_name, schema) => {
  it('accepts one page trigger next to other triggers', () => {
    const result = schema.safeParse(
      workflowWith([{ type: 'manual' }, { type: 'page', title: 'Page', inputs: pageInputs }])
    );

    expect(result.success).toBe(true);
  });

  it('rejects a second page trigger', () => {
    const result = schema.safeParse(
      workflowWith([
        { type: 'page', title: 'First' },
        { type: 'page', title: 'Second', id: 'second' },
      ])
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ message: MULTIPLE_PAGE_TRIGGERS_ERROR, path: ['triggers', 1] }),
    ]);
  });

  it('accepts separate inputs on the page and the manual trigger', () => {
    const result = schema.safeParse(
      workflowWith([
        { type: 'manual', inputs: { properties: { priority: { type: 'string' } } } },
        { type: 'page', title: 'Page', inputs: pageInputs },
      ])
    );

    expect(result.success).toBe(true);
  });
});
