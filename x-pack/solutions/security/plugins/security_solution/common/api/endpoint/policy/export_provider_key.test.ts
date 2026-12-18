/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SetExportProviderKeyRequestSchema } from './export_provider_key';

describe('Set export provider key route schema', () => {
  const PACKAGE_POLICY_ID = 'a1b2c3d4-0000-4000-8000-000000000000';

  it('accepts a provider_id made of letters, digits, "_" and "-"', () => {
    expect(() =>
      SetExportProviderKeyRequestSchema.params.validate({
        package_policy_id: PACKAGE_POLICY_ID,
        provider_id: 'Azure_dumps-1',
      })
    ).not.toThrow();
  });

  it.each([
    ['a newline', 'azure\nforged'],
    ['a space', 'azure 1'],
    ['a bracket', 'azure]'],
    ['a dot', 'azure.1'],
  ])('rejects a provider_id with %s without repeating it', (_, providerId) => {
    expect(() =>
      SetExportProviderKeyRequestSchema.params.validate({
        package_policy_id: PACKAGE_POLICY_ID,
        provider_id: providerId,
      })
    ).toThrow(/^\[provider_id]: must contain only letters, digits, "_" and "-"$/);
  });
});
