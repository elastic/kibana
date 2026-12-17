/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowListItemDto, WorkflowYaml } from '@kbn/workflows';
import { getShareableForm } from './use_shareable_form';

const mockIncludeFormTrigger = jest.fn(() => true);
jest.mock('../../../trigger_schemas', () => ({
  triggerSchemas: {
    getTriggerSchemaOptions: () => ({ includeFormTrigger: mockIncludeFormTrigger() }),
  },
}));

const workflow = (
  overrides: Partial<Pick<WorkflowListItemDto, 'definition' | 'permissions'>> = {}
): Pick<WorkflowListItemDto, 'id' | 'definition' | 'permissions'> => ({
  id: 'wf-1',
  definition: {
    settings: { run_as: 'kibana/forms', concurrency: { key: 'form', strategy: 'queue' } },
    triggers: [{ type: 'form' }],
  } as unknown as WorkflowYaml,
  ...overrides,
});

describe('getShareableForm', () => {
  beforeEach(() => mockIncludeFormTrigger.mockReturnValue(true));

  it('returns the saved form with its run identity and concurrency', () => {
    expect(getShareableForm(workflow(), true)).toEqual({
      workflowId: 'wf-1',
      formId: 'default',
      serviceAccountId: 'kibana/forms',
      concurrency: { key: 'form', strategy: 'queue' },
    });
  });

  it('returns nothing without the execute privilege', () => {
    expect(getShareableForm(workflow(), false)).toBeUndefined();
  });

  it('returns nothing when the workflow ACL denies execute', () => {
    expect(
      getShareableForm(
        workflow({ permissions: { read: true, execute: false, edit: false, manage: false } }),
        true
      )
    ).toBeUndefined();
  });

  it('returns nothing when forms are turned off', () => {
    mockIncludeFormTrigger.mockReturnValue(false);
    expect(getShareableForm(workflow(), true)).toBeUndefined();
  });

  it('returns nothing when the saved workflow has no form trigger', () => {
    expect(
      getShareableForm(
        workflow({ definition: { triggers: [{ type: 'manual' }] } as unknown as WorkflowYaml }),
        true
      )
    ).toBeUndefined();
  });
});
