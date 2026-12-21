/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useReducer } from 'react';
import { i18n } from '@kbn/i18n';
import type { CreateTinesWorkflowMigrationWorkflowsRequestBody } from '../../../../../common/siem_migrations/workflows/types';
import { useKibana } from '../../../../common/lib/kibana/kibana_react';
import { reducer, initialState } from '../../../common/service';
import { WorkflowsAlreadyMigratedError } from '../workflows_already_migrated_error';

export const WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_SUCCESS_TITLE = i18n.translate(
  'xpack.securitySolution.siemMigrations.workflows.service.createWorkflowSuccess.title',
  { defaultMessage: 'Workflow migration created successfully' }
);
export const WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_SUCCESS_DESCRIPTION = (workflows: number) =>
  i18n.translate(
    'xpack.securitySolution.siemMigrations.workflows.service.createWorkflowSuccess.description',
    { defaultMessage: '{workflows} workflows uploaded', values: { workflows } }
  );
export const WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_ERROR = i18n.translate(
  'xpack.securitySolution.siemMigrations.workflows.service.createWorkflowError',
  { defaultMessage: 'Failed to upload workflows file' }
);

export type CreateMigration = (
  migrationName: string,
  workflows: CreateTinesWorkflowMigrationWorkflowsRequestBody
) => void;
/** Called with the created migration id; the creation response is the confirmation, stats are not fetched */
export type OnSuccess = (migrationId: string) => void;

export const useCreateMigration = (onSuccess?: OnSuccess) => {
  const { siemMigrations, notifications } = useKibana().services;
  const [state, dispatch] = useReducer(reducer, initialState);

  const createMigration = useCallback<CreateMigration>(
    (migrationName, workflows) => {
      (async () => {
        try {
          dispatch({ type: 'start' });
          const migrationId = await siemMigrations.workflows.createWorkflowMigration(
            workflows,
            migrationName
          );

          notifications.toasts.addSuccess({
            title: WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_SUCCESS_TITLE,
            text: WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_SUCCESS_DESCRIPTION(workflows.length),
          });
          onSuccess?.(migrationId);
          dispatch({ type: 'success' });
        } catch (err) {
          if (err instanceof WorkflowsAlreadyMigratedError) {
            notifications.toasts.addWarning({ title: err.message });
            dispatch({ type: 'success' });
            return;
          }
          const apiError = err.body ?? err;
          notifications.toasts.addError(apiError, {
            title: WORKFLOWS_DATA_INPUT_CREATE_MIGRATION_ERROR,
          });
          dispatch({ type: 'error', error: apiError });
        }
      })();
    },
    [siemMigrations.workflows, notifications.toasts, onSuccess]
  );

  return { isLoading: state.loading, error: state.error, createMigration };
};
