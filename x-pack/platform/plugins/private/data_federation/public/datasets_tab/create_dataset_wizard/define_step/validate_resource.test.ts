/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import { validateResource } from './validate_resource';

describe('validateResource', () => {
  it('rejects an empty resource', () => {
    expect(validateResource('')).toBe(createDatasetWizardStrings.resourceRequired);
    expect(validateResource('   ')).toBe(createDatasetWizardStrings.resourceRequired);
  });

  it('rejects a string that is not a URI', () => {
    expect(validateResource('bucket/*')).toBe(createDatasetWizardStrings.resourceInvalid);
  });

  it('accepts a string the URL constructor accepts', () => {
    expect(validateResource('s3://logs-bucket/access/**/*.parquet')).toBe(true);
  });
});
