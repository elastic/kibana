/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse as yamlParse } from 'yaml';
import { PublicTemplateWriteBodySchema } from './public_template_write_body';

describe('PublicTemplateWriteBodySchema', () => {
  const base = { name: 'm1', owner: 'securitySolution' };

  it('passes a YAML string `definition` through unchanged', () => {
    const result = PublicTemplateWriteBodySchema.safeParse({ ...base, definition: 'fields: []\n' });
    expect(result.success && result.data.definition).toBe('fields: []\n');
  });

  it('accepts `definitionString` and normalizes it to `definition`', () => {
    const result = PublicTemplateWriteBodySchema.safeParse({
      ...base,
      definitionString: 'fields: []\n',
    });
    expect(result.success && result.data).toEqual({ ...base, definition: 'fields: []\n' });
  });

  it('serializes an object `definition` to YAML', () => {
    const definition = { settings: { syncAlerts: true }, fields: [] };
    const result = PublicTemplateWriteBodySchema.safeParse({ ...base, definition });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(yamlParse(result.data.definition)).toEqual(definition);
    }
  });

  it('rejects a body with neither field', () => {
    expect(PublicTemplateWriteBodySchema.safeParse(base).success).toBe(false);
  });

  it('rejects a body with both fields', () => {
    const result = PublicTemplateWriteBodySchema.safeParse({
      ...base,
      definition: 'fields: []\n',
      definitionString: 'fields: []\n',
    });
    expect(result.success).toBe(false);
  });

  it('still rejects unknown body keys', () => {
    const result = PublicTemplateWriteBodySchema.safeParse({
      ...base,
      definition: 'fields: []\n',
      bogus: 1,
    });
    expect(result.success).toBe(false);
  });
});
