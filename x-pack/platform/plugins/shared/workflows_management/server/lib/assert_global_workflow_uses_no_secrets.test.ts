/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { WorkflowValidationError } from '@kbn/workflows-yaml';
import { assertGlobalWorkflowUsesNoSecrets } from './assert_global_workflow_uses_no_secrets';

const workflow = (message: string) => `steps:
  - name: log
    type: console
    with:
      message: "${message}"
`;

describe('assertGlobalWorkflowUsesNoSecrets', () => {
  it.each([
    '{{ secrets.token }}',
    // A YAML escape that spells `secrets` once decoded.
    '{{ \\u0073ecrets.token }}',
  ])('refuses a workflow shared across all spaces that uses a secret, as in %s', (message) => {
    expect(() =>
      assertGlobalWorkflowUsesNoSecrets({
        yaml: workflow(message),
        spaceId: GLOBAL_WORKFLOW_SPACE_ID,
        secretsEnabled: true,
      })
    ).toThrow(
      new WorkflowValidationError(
        'Workflows shared across all spaces cannot use secrets, because each secret belongs to a single space.'
      )
    );
  });

  it.each([
    {
      workflowCase: 'shared across all spaces that only mentions the word',
      yaml: workflow('Read secrets.yaml, then {{ inputs.secrets }}'),
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      secretsEnabled: true,
    },
    {
      workflowCase: 'of one space that uses a secret',
      yaml: workflow('{{ secrets.token }}'),
      spaceId: 'default',
      secretsEnabled: true,
    },
    {
      workflowCase: 'shared across all spaces that uses a secret while secrets are disabled',
      yaml: workflow('{{ secrets.token }}'),
      spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      secretsEnabled: false,
    },
  ])('accepts a workflow $workflowCase', (params) => {
    expect(() => assertGlobalWorkflowUsesNoSecrets(params)).not.toThrow();
  });
});
