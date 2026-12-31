/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import { useSelector, useStore } from 'react-redux-v7';
import type { AppHeaderBadge } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { findRunAsMode } from '@kbn/workflows';
import { WorkflowApi } from '@kbn/workflows-ui';
import { INTERNAL_API_VERSION } from '../../../../common/lib/api_constants';
import type { RootState } from '../../../entities/workflows/store/types';
import {
  selectWorkflow,
  selectYamlDocument,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import { setWorkflow } from '../../../entities/workflows/store/workflow_detail/slice';
import { readRunAs } from '../../../entities/workflows/store/workflow_detail/utils/run_as_access';
import { useKibana } from '../../../hooks/use_kibana';
import { getWorkflowOwnerName } from '../../../shared/ui/owner_access_callout';
import { runAsLabels } from '../../../widgets/workflow_yaml_editor/ui/service_accounts/run_as_mode_selector';

const errors = {
  missing_metadata: i18n.translate('workflows.runAs.missingMetadata', {
    defaultMessage:
      'Owner metadata is missing. Ask an administrator to restore it before running this workflow.',
  }),
  access_denied: i18n.translate('workflows.runAs.accessDenied', {
    defaultMessage: 'Restore the owner’s access to this workflow and space before running it.',
  }),
  unavailable: i18n.translate('workflows.runAs.unavailable', {
    defaultMessage: 'Could not check the owner credential. Try again later.',
  }),
};

export const useRunAsBadges = (enabled: boolean, canEdit: boolean): AppHeaderBadge[] => {
  const { http, notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const store = useStore<RootState>();
  const workflow = useSelector(selectWorkflow);
  const document = useSelector(selectYamlDocument);
  const runAs = enabled && document ? readRunAs(document) : undefined;
  const [repairing, setRepairing] = useState(false);
  const repair = useCallback(async () => {
    if (!workflow || repairing) return;
    setRepairing(true);
    try {
      await http.post<void>(
        `/internal/workflows/${encodeURIComponent(workflow.id)}/_repair_run_as`,
        {
          version: INTERNAL_API_VERSION,
        }
      );
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
      const refreshed = await new WorkflowApi(http).getWorkflow(workflow.id);
      // Never replace unsaved YAML, pending access or the draft's concurrency tokens.
      if (selectWorkflow(store.getState()) !== workflow) return;
      if (refreshed.lastUpdatedAt !== workflow.lastUpdatedAt) {
        throw new Error(
          i18n.translate('workflows.runAs.repairConflict', {
            defaultMessage: 'The workflow changed during repair. Reload to check its status.',
          })
        );
      }
      store.dispatch(setWorkflow(refreshed));
      if (refreshed.run_as_error || refreshed.run_as_needs_repair !== false) {
        throw new Error(
          refreshed.run_as_error ? errors[refreshed.run_as_error] : errors.unavailable
        );
      }
      notifications.toasts.addSuccess(
        i18n.translate('workflows.runAs.repaired', {
          defaultMessage: 'Owner credential repaired',
        })
      );
    } catch (error) {
      notifications.toasts.addError(new Error(error.body?.message ?? error.message), {
        title: i18n.translate('workflows.runAs.repairFailed', {
          defaultMessage: 'Could not confirm the owner credential repair',
        }),
      });
    } finally {
      setRepairing(false);
    }
  }, [workflow, repairing, http, notifications, queryClient, store]);

  return useMemo(() => {
    if (!enabled) return [];
    const name = getWorkflowOwnerName(workflow);
    const mode = runAs ? (findRunAsMode(runAs) ?? 'service_account') : undefined;
    const badges: AppHeaderBadge[] = mode
      ? [
          {
            label: i18n.translate('workflows.runAs.headerMode', {
              defaultMessage: 'Run as: {identity}',
              values: { identity: runAsLabels[mode] },
            }),
            tooltip:
              mode === 'service_account' && runAs
                ? i18n.translate('workflows.runAs.headerAccountTooltip', {
                    defaultMessage: 'Service account: {account} · Workflow owner: {name}',
                    values: { account: runAs, name },
                  })
                : i18n.translate('workflows.runAs.headerOwnerTooltip', {
                    defaultMessage: 'Workflow owner: {name}',
                    values: { name },
                  }),
            color: 'hollow',
            'data-test-subj': 'workflowRunAsBadge',
          },
        ]
      : [];
    if (workflow?.run_as_error) {
      badges.push({
        label: i18n.translate('workflows.runAs.ownerUnavailable', {
          defaultMessage: 'Owner unavailable',
        }),
        color: 'warning',
        tooltip: errors[workflow.run_as_error],
        'data-test-subj': 'workflowRunAsError',
      });
    } else if (workflow?.run_as_needs_repair) {
      const canRepair = canEdit && workflow.run_as_permissions?.owner.allowed;
      badges.push({
        label: i18n.translate('workflows.runAs.needsRepair', { defaultMessage: 'Needs repair' }),
        color: 'warning',
        tooltip: i18n.translate('workflows.runAs.askOwner', {
          defaultMessage: 'Only {name} can repair the owner credential.',
          values: { name },
        }),
        'data-test-subj': 'workflowRunAsNeedsRepair',
      });
      if (canRepair) {
        badges.push({
          label: repairing
            ? i18n.translate('workflows.runAs.repairing', { defaultMessage: 'Repairing…' })
            : i18n.translate('workflows.runAs.repair', { defaultMessage: 'Repair' }),
          color: 'primary',
          onClick: repairing ? undefined : repair,
          onClickAriaLabel: i18n.translate('workflows.runAs.repairLabel', {
            defaultMessage: 'Repair the owner credential',
          }),
          'data-test-subj': 'workflowRepairRunAs',
        });
      }
    }
    return badges;
  }, [enabled, workflow, canEdit, repair, repairing, runAs]);
};
