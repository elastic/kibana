/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RJSFSchema } from '@rjsf/utils';
import { validatePageInputs } from '@kbn/workflows/spec/lib/page_inputs';
import type { PageInputs } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { PageFormValidator, toErrorSchema } from './page_form_validator';

const inputs: PageInputs = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['bug', 'idea'] },
    email: { type: 'string', format: 'email' },
  },
  required: ['kind'],
  allOf: [
    {
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { steps: { type: 'string', minLength: 5 } }, required: ['steps'] },
    },
  ],
};

const validator = new PageFormValidator(inputs);
const formSchema = { type: 'object' } as RJSFSchema;

describe('PageFormValidator', () => {
  it.each([
    ['an empty form', {}],
    ['a missing conditional field', { kind: 'bug' }],
    ['a short conditional field and a bad email', { kind: 'bug', steps: 'x', email: 'nope' }],
    ['a valid form', { kind: 'idea', email: 'me@example.com' }],
  ])('reports the same issues as the server for %s', (_, formData) => {
    const server = validatePageInputs(inputs, formData);
    const { errorSchema, errors } = validator.validateFormData(formData, formSchema);

    expect(errorSchema).toEqual(toErrorSchema(server.success ? [] : server.issues));
    expect(errors.map(({ message }) => message)).toEqual(
      server.success ? [] : server.issues.map(({ message }) => message)
    );
  });

  it('puts each issue under its field', () => {
    const { errorSchema } = validator.validateFormData({ kind: 'bug' }, formSchema);
    expect(errorSchema.steps?.__errors).toEqual(['This field is required']);
  });

  it('checks if conditions for RJSF', () => {
    const condition = { properties: { kind: { const: 'bug' } }, required: ['kind'] } as RJSFSchema;
    expect(validator.isValid(condition, { kind: 'bug' })).toBe(true);
    expect(validator.isValid(condition, { kind: 'idea' })).toBe(false);
  });

  it('matches a const option for RJSF', () => {
    expect(validator.isValid({ const: 'a' } as RJSFSchema, 'a' as never)).toBe(true);
    expect(validator.isValid({ const: 'a' } as RJSFSchema, 'b' as never)).toBe(false);
  });
});

describe('toErrorSchema', () => {
  it('nests issues by path', () => {
    expect(
      toErrorSchema([
        { path: ['contact', 'phone'], message: 'Too short' },
        { path: [], message: 'Form error' },
      ])
    ).toEqual({ __errors: ['Form error'], contact: { phone: { __errors: ['Too short'] } } });
  });
});
