/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamEditsResult, FieldMapping } from '../../../../../common';
import { getPendingFromPreview, isFixableInTable } from './data_stream_draft_utils';

const mapping = (name: string, type: string, isEcs = false): FieldMapping => ({
  name,
  type,
  is_ecs: isEcs,
});

const preview = (overrides: Partial<DataStreamEditsResult>): DataStreamEditsResult => ({
  status: 'preview',
  ingest_pipeline: { processors: [] },
  results: [],
  field_mapping: [],
  field_type_overrides: [],
  approved_field_types: [],
  data_stream_approved: false,
  dropped_field_types: [],
  removed_approved_fields: [],
  version: 'v1',
  ...overrides,
});

describe('getPendingFromPreview', () => {
  const saved = [{ name: 'bytes', type: 'long' as const, original_type: 'keyword' }];

  it('stages the preview type of an edit the pipeline removed', () => {
    expect(
      getPendingFromPreview(preview({ field_mapping: [mapping('bytes', 'keyword')] }), saved)
    ).toEqual({ bytes: 'keyword' });
  });

  it('stages nothing when the pipeline now produces the saved type by itself', () => {
    expect(
      getPendingFromPreview(preview({ field_mapping: [mapping('bytes', 'long')] }), saved)
    ).toEqual({});
  });

  it('stages nothing for an approved data stream', () => {
    expect(
      getPendingFromPreview(
        preview({ data_stream_approved: true, field_mapping: [mapping('bytes', 'keyword')] }),
        saved
      )
    ).toEqual({});
  });
});

describe('isFixableInTable', () => {
  const failure = (name: string) => ({
    status: 'failure' as const,
    field_errors: [{ name, issue: 'not_numeric' }],
  });
  const fieldMappings = [mapping('bytes', 'keyword'), mapping('@timestamp', 'date', true)];

  it('is true when every failing field has a type picker', () => {
    expect(isFixableInTable(failure('bytes'), fieldMappings)).toBe(true);
  });

  it('is false for a field the Table does not list yet', () => {
    expect(isFixableInTable(failure('new.field'), fieldMappings)).toBe(false);
  });

  it('is false for an ECS field', () => {
    expect(isFixableInTable(failure('@timestamp'), fieldMappings)).toBe(false);
  });

  it('is false for an approved data stream or an error about an approved type', () => {
    expect(isFixableInTable(failure('bytes'), fieldMappings, true)).toBe(false);
    expect(
      isFixableInTable(
        {
          status: 'failure',
          field_errors: [{ name: 'bytes', issue: 'not_numeric', approved_type: 'long' }],
        },
        fieldMappings
      )
    ).toBe(false);
  });
});
