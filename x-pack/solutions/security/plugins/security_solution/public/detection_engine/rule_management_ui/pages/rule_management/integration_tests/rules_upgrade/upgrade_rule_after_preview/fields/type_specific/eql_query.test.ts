/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { getMockKibanaServices } from '../../../test_utils/rule_upgrade_flyout';
import { assertRuleUpgradePreview } from '../../../test_utils/assert_rule_upgrade_preview';
import { assertRuleUpgradeAfterReview } from '../../../test_utils/assert_rule_upgrade_after_review';
import { assertDiffAfterSavingUnchangedValue } from '../../../test_utils/assert_diff_after_saving_unchanged_value';
import { assertFieldValidation } from '../../../test_utils/assert_field_validation';

describe('Upgrade diffable rule "eql_query" (eql rule type) after preview in flyout', () => {
  beforeAll(() => {
    // Mock EQL validation response. It shouldn't contain "errors" field for a valid EQL query.
    (getMockKibanaServices().data.search.search as jest.Mock).mockReturnValue(of({}));
  });

  const ruleType = 'eql';
  const fieldName = 'eql_query';
  const humanizedFieldName = 'EQL query';
  const initial = {
    query: 'any where true',
    language: 'eql',
    filters: [],
  };
  const customized = {
    query: 'host where host.name == "something"',
    language: 'eql',
    filters: [],
  };
  const upgrade = {
    query: 'process where process.name == "regsvr32.exe"',
    language: 'eql',
    filters: [],
  };
  const resolvedValue = {
    query: 'process where event.name == "resolved"',
    language: 'eql',
    filters: [],
  };

  assertRuleUpgradePreview({
    ruleType,
    fieldName,
    humanizedFieldName,
    fieldVersions: {
      initial,
      customized,
      upgrade,
      resolvedValue,
    },
  });

  assertDiffAfterSavingUnchangedValue({
    ruleType,
    fieldName,
    fieldVersions: {
      initial,
      upgrade,
    },
  });

  assertFieldValidation({
    ruleType,
    fieldName,
    fieldVersions: {
      initial,
      upgrade,
      invalidValue: {
        query: 'invalid query',
        language: 'eql',
        filters: [],
      },
    },
  });

  assertRuleUpgradeAfterReview({
    ruleType,
    fieldName,
    fieldVersions: {
      initial,
      customized,
      upgrade,
      resolvedValue,
    },
  });
});
