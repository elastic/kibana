/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { YamlValidationResult } from '@kbn/workflows-yaml';
import {
  getValidationErrorFlags,
  getWorkflowEditorConversationStarters,
} from './workflow_editor_conversation_starters';

const result = (owner: string, severity: string | null) =>
  ({ owner, severity }) as unknown as YamlValidationResult;

const labels = (params: Parameters<typeof getWorkflowEditorConversationStarters>[0]) =>
  getWorkflowEditorConversationStarters(params)?.map(({ label }) => label);

const saved = {
  isSavedWorkflow: true,
  isReadOnly: false,
  hasConnectorErrors: false,
  hasOtherErrors: false,
};

describe('getValidationErrorFlags', () => {
  it('separates connector errors from other errors and ignores non-errors', () => {
    expect(getValidationErrorFlags(null)).toEqual({
      hasConnectorErrors: false,
      hasOtherErrors: false,
    });
    expect(
      getValidationErrorFlags([
        result('connector-id-validation', 'info'),
        result('variable-validation', 'warning'),
      ])
    ).toEqual({ hasConnectorErrors: false, hasOtherErrors: false });
    expect(getValidationErrorFlags([result('connector-id-validation', 'error')])).toEqual({
      hasConnectorErrors: true,
      hasOtherErrors: false,
    });
    expect(getValidationErrorFlags([result('yaml', 'error')])).toEqual({
      hasConnectorErrors: false,
      hasOtherErrors: true,
    });
  });
});

describe('getWorkflowEditorConversationStarters', () => {
  it('returns undefined for a new workflow', () => {
    expect(labels({ ...saved, isSavedWorkflow: false })).toBeUndefined();
  });

  it('returns only explain when read-only', () => {
    expect(labels({ ...saved, isReadOnly: true, hasOtherErrors: true })).toEqual([
      'Explain this workflow',
    ]);
  });

  it('offers a test run for a valid workflow', () => {
    expect(labels(saved)).toEqual(['Explain this workflow', 'Test with sample inputs']);
  });

  it('offers fixes when there are errors, with explain first', () => {
    expect(labels({ ...saved, hasOtherErrors: true, hasConnectorErrors: true })).toEqual([
      'Explain this workflow',
      'Fix validation errors',
      'Set up missing connectors',
    ]);
    expect(labels({ ...saved, hasConnectorErrors: true })).toEqual([
      'Explain this workflow',
      'Set up missing connectors',
    ]);
  });
});
