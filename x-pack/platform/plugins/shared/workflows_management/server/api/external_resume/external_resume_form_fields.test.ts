/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import {
  parseExternalResumeFormBody,
  validateExternalResumeInput,
} from './external_resume_form_fields';

const ARRAY_ENUM_SCHEMA: JsonModelSchemaType = {
  type: 'object',
  properties: {
    tactics: {
      type: 'array',
      title: 'Tactics',
      items: {
        type: 'string',
        enum: ['initial_access', 'execution', 'persistence'],
      },
    },
  },
  required: ['tactics'],
};

describe('external_resume_form_fields', () => {
  describe('array-of-enum fields', () => {
    it('parses and validates multiple selected enum values', () => {
      const parsed = parseExternalResumeFormBody(
        { tactics: ['initial_access', 'execution'] },
        ARRAY_ENUM_SCHEMA
      );
      const validated = validateExternalResumeInput(parsed, ARRAY_ENUM_SCHEMA);

      expect(validated).toEqual({ tactics: ['initial_access', 'execution'] });
    });

    it('parses a single selected enum value as a one-element array', () => {
      const parsed = parseExternalResumeFormBody({ tactics: 'persistence' }, ARRAY_ENUM_SCHEMA);
      const validated = validateExternalResumeInput(parsed, ARRAY_ENUM_SCHEMA);

      expect(validated).toEqual({ tactics: ['persistence'] });
    });

    it('keeps numeric enum values as numbers', () => {
      const schema = {
        type: 'object',
        properties: { levels: { type: 'array', items: { type: 'number', enum: [1, 2, 3] } } },
      } as JsonModelSchemaType;
      const parsed = parseExternalResumeFormBody({ levels: ['1', '3'] }, schema);

      expect(validateExternalResumeInput(parsed, schema)).toEqual({ levels: [1, 3] });
    });
  });

  describe('validateExternalResumeInput', () => {
    it('rejects every value of a field whose pattern RE2 can not compile', () => {
      const schema = {
        type: 'object',
        properties: { code: { type: 'string', pattern: '^(?=.*[0-9])[a-z0-9]+$' } },
      } as JsonModelSchemaType;

      expect(() => validateExternalResumeInput({ code: 'abc1' }, schema)).toThrow(
        'is not supported by the RE2 regex engine'
      );
    });
  });
});
