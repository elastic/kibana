/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RJSFSchema } from '@rjsf/utils';
import { validateFormInputs } from '@kbn/workflows/spec/lib/form_inputs';
import type { FormInputs } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { FormValidator, toErrorSchema } from './form_validator';

const inputs: FormInputs = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['bug', 'idea'] },
    email: { type: 'string', format: 'email' },
    steps: { type: 'string', minLength: 5 },
  },
  required: ['kind', 'steps'],
};

const validator = new FormValidator(inputs);
const formSchema = { type: 'object' } as RJSFSchema;

describe('FormValidator', () => {
  it.each([
    ['an empty form', {}],
    ['a missing field', { kind: 'bug' }],
    ['a short field and a bad email', { kind: 'bug', steps: 'x', email: 'nope' }],
    ['a valid form', { kind: 'idea', steps: 'Open the app', email: 'me@example.com' }],
  ])('reports the same issues as the server for %s', (_, formData) => {
    const server = validateFormInputs(inputs, formData);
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

  it('rejects every value of a pattern RE2 can not compile, unless the mode is native', () => {
    const lookahead: FormInputs = {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^(?=.*[0-9])[a-z0-9]+$' } },
    };
    const validate = (formValidator: FormValidator) =>
      formValidator.validateFormData({ code: 'abc1' }, formSchema).errors;

    expect(validate(new FormValidator(lookahead))).toHaveLength(1);
    expect(validate(new FormValidator(lookahead, { unsupportedPattern: 'native' }))).toEqual([]);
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
