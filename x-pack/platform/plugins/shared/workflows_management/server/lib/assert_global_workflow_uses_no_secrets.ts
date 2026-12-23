/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import { i18n } from '@kbn/i18n';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { findSecretUses, WorkflowValidationError } from '@kbn/workflows-yaml';

/** Throws when secrets are enabled and a workflow shared across all spaces uses them. */
export const assertGlobalWorkflowUsesNoSecrets = ({
  yaml,
  spaceId,
  secretsEnabled,
}: {
  yaml: string;
  spaceId: string;
  secretsEnabled: boolean;
}): void => {
  if (!secretsEnabled || spaceId !== GLOBAL_WORKFLOW_SPACE_ID) {
    return;
  }
  if (findSecretUses(parseDocument(yaml)).length > 0) {
    throw new WorkflowValidationError(
      i18n.translate('workflows.secrets.globalWorkflowErrorMessage', {
        defaultMessage:
          'Workflows shared across all spaces cannot use secrets, because each secret belongs to a single space.',
      })
    );
  }
};
