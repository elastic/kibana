/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getImportDisabledReason } from './get_import_disabled_reason';

const valid = {
  mappingsJsonValid: true,
  settingsJsonValid: true,
  invalidPipelineFileNames: [],
};

describe('getImportDisabledReason', () => {
  it('returns undefined when all JSON is valid', () => {
    expect(getImportDisabledReason(valid)).toBeUndefined();
  });

  it('explains invalid mappings first', () => {
    expect(
      getImportDisabledReason({
        mappingsJsonValid: false,
        settingsJsonValid: false,
        invalidPipelineFileNames: ['a.csv'],
      })
    ).toBe('The mappings under Advanced options are not valid JSON.');
  });

  it('explains invalid index settings', () => {
    expect(getImportDisabledReason({ ...valid, settingsJsonValid: false })).toBe(
      'The index settings under Advanced options are not valid JSON.'
    );
  });

  it('names the file with an invalid pipeline', () => {
    expect(getImportDisabledReason({ ...valid, invalidPipelineFileNames: ['a.csv'] })).toBe(
      'The pipeline for a.csv is not valid JSON.'
    );
  });

  it('lists every file with an invalid pipeline', () => {
    expect(
      getImportDisabledReason({ ...valid, invalidPipelineFileNames: ['a.csv', 'b.csv', 'c.csv'] })
    ).toBe('The pipelines for a.csv, b.csv, and c.csv are not valid JSON.');
  });
});
