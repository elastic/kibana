/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { AccessControlInput } from '@kbn/entity-access-control';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { WorkflowAccessControlRole, WorkflowDetailDto } from '@kbn/workflows';

/** Resolves the display name of the workflow owner for Run as notices. */
export const getWorkflowOwnerName = (workflow?: WorkflowDetailDto): string =>
  workflow
    ? (workflow.run_as_owner?.username ??
      workflow.createdBy ??
      i18n.translate('workflows.editor.runAs.unknownOwner', { defaultMessage: 'Unknown owner' }))
    : i18n.translate('workflows.editor.runAs.you', { defaultMessage: 'You' });

/** Warns when sharing an Owner-mode workflow delegates execution or editing under the owner's identity. */
export const OwnerAccessCallout = ({
  workflow,
  value,
}: {
  workflow?: WorkflowDetailDto;
  value: AccessControlInput<WorkflowAccessControlRole>;
}): React.ReactElement => {
  const isPublic = value.access_mode === 'public';
  const shared = isPublic || value.entries?.some(({ role }) => role !== 'viewer');
  const name = getWorkflowOwnerName(workflow);

  if (shared) {
    return (
      <KbnWarningCallout
        announceOnMount
        size="s"
        title={i18n.translate('workflows.editor.runAs.delegationWarning', {
          defaultMessage:
            'Everyone with permission to run this workflow can run it as {name}. Editors can change the steps that run as {name}, including connectors.',
          values: { name },
        })}
      />
    );
  }

  return (
    <KbnInfoCallout
      size="s"
      title={i18n.translate('workflows.editor.runAs.privateDefault', {
        defaultMessage:
          'Owner mode uses the permissions of the owner ({name}). By default, only people you add can also edit or run this workflow.',
        values: { name },
      })}
    />
  );
};
