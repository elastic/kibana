/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FIELD_VALIDATION_RULES, getFieldFormRules } from './field_validation_rules';

describe('getFieldFormRules', () => {
  it('returns undefined for a field without a validator', () => {
    expect(getFieldFormRules(undefined)).toBeUndefined();
  });

  it('resolves the field ids in deps to the form fields they bind to', () => {
    expect(getFieldFormRules('quote')).toEqual({
      validate: FIELD_VALIDATION_RULES.quote.validate,
      deps: ['settings.fieldValues.delimiter', 'settings.fieldValues.escape'],
    });
  });

  it('leaves deps unset for rules without them', () => {
    expect(getFieldFormRules('skipRows')).toEqual({
      validate: FIELD_VALIDATION_RULES.skipRows.validate,
      deps: undefined,
    });
  });
});
