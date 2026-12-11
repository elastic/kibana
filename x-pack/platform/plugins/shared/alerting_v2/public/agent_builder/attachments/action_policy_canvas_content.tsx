/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiPanel } from '@elastic/eui';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  ActionButtonType,
  type AttachmentRenderProps,
  type CanvasRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import { PluginStart } from '@kbn/core-di';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { WorkflowApi } from '@kbn/workflows-ui';
import { attachmentDataToActionPolicyPayload } from '@kbn/alerting-v2-utils';
import { getAlertingV2Locators } from '../../application/bind_locators_to_host';
import {
  ActionPolicySummaryDefinitionSection,
  ActionPolicySummaryDestinationsSection,
  ActionPolicySummaryNotificationSection,
} from '../../components/action_policy/action_policy_summary';
import { ActionPoliciesApi } from '../../services/action_policies_api';
import { OBSERVABILITY_ALERTING_HOST } from '../../../common/locators';
import type { ActionPolicyAttachment } from './action_policy_attachment_definition';
import {
  getAttachmentSyncKey,
  recordAttachmentSync,
  syncAttachmentOrigin,
  useRecordedAttachmentSync,
} from './attachment_save_state';

type ActionPolicyCanvasData = ActionPolicyAttachment['data'] & { id: string; name: string };

export interface ActionPolicyCanvasContentProps
  extends AttachmentRenderProps<ActionPolicyAttachment>, CanvasRenderCallbacks {}

export const ActionPolicyCanvasContent = ({
  attachment,
  registerActionButtons,
  updateOrigin,
}: ActionPolicyCanvasContentProps) => {
  const actionPoliciesApi = useService(ActionPoliciesApi);
  const workflowApi = useService(WorkflowApi);
  const share = useService(PluginStart('share')) as SharePluginStart;
  const notifications = useService(CoreStart('notifications'));
  const [queryClient] = useState(() => new QueryClient());

  const { data: rawData, origin } = attachment;
  const data = rawData as ActionPolicyCanvasData;
  const { description, matcher, grouping, throttle, destinations } = data;
  // Origin is only set if the action policy has been persisted
  const isPersisted = Boolean(origin);
  const syncKey = getAttachmentSyncKey(attachment);
  const recordedSyncedAt = useRecordedAttachmentSync(syncKey);

  const [mounted, setMounted] = useState(false);
  const [dependenciesReady, setDependenciesReady] = useState<boolean | null>(null);

  useEffect(() => {
    const checks: Array<Promise<{ workflow?: boolean }>> = [];
    const abortController = new AbortController();

    const workflowDestinations = (data.destinations ?? []).filter((d) => d.type === 'workflow');
    for (const dest of workflowDestinations) {
      checks.push(
        workflowApi
          .getWorkflow(dest.id)
          .then(() => ({ workflow: true }))
          .catch(() => ({ workflow: false }))
      );
    }

    if (checks.length === 0) {
      setDependenciesReady(true);
      return;
    }

    setDependenciesReady(null);

    Promise.all(checks).then((results) => {
      if (!abortController.signal.aborted) {
        setDependenciesReady(results.every((result) => result.workflow));
      }
    });

    return () => {
      abortController.abort();
    };
  }, [workflowApi, data.destinations]);

  const hasDraftDependencies = dependenciesReady !== true;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) {
      registerActionButtons([]);
      return;
    }

    if (!isPersisted) {
      registerActionButtons([
        {
          label: i18n.translate('xpack.alertingV2.actionPolicyAttachment.createPolicy', {
            defaultMessage: 'Create policy',
          }),
          icon: 'save',
          type: ActionButtonType.PRIMARY,
          disabled: hasDraftDependencies,
          disabledReason: hasDraftDependencies
            ? i18n.translate('xpack.alertingV2.actionPolicyAttachment.saveWorkflowFirst', {
                defaultMessage: 'Save workflow before saving policy.',
              })
            : undefined,
          handler: async () => {
            try {
              await actionPoliciesApi.upsertActionPolicy(
                data.id,
                attachmentDataToActionPolicyPayload(data)
              );
              // Linking the origin is what turns the draft into a saved policy, so a failure here is surfaced.
              recordAttachmentSync(syncKey, await updateOrigin(data.id));
              notifications.toasts.addSuccess(
                i18n.translate('xpack.alertingV2.actionPolicyAttachment.createdSuccess', {
                  defaultMessage: 'Policy "{name}" created',
                  values: { name: data.name },
                })
              );
            } catch (e) {
              notifications.toasts.addDanger(
                i18n.translate('xpack.alertingV2.actionPolicyAttachment.createError', {
                  defaultMessage: 'Failed to create policy: {error}',
                  values: { error: e.body?.message ?? e.message },
                })
              );
            }
          },
        },
      ]);
      return;
    }

    registerActionButtons([
      {
        label: i18n.translate('xpack.alertingV2.actionPolicyAttachment.updatePolicy', {
          defaultMessage: 'Update Policy',
        }),
        icon: 'save',
        type: ActionButtonType.PRIMARY,
        disabled: hasDraftDependencies,
        disabledReason: hasDraftDependencies
          ? i18n.translate('xpack.alertingV2.actionPolicyAttachment.saveWorkflowFirst', {
              defaultMessage: 'Save workflow before saving policy.',
            })
          : undefined,
        handler: async () => {
          try {
            await actionPoliciesApi.upsertActionPolicy(
              data.id,
              attachmentDataToActionPolicyPayload(data)
            );
            // The origin is unchanged; this refreshes origin_snapshot_at so the save counts as synced.
            await syncAttachmentOrigin(syncKey, () => updateOrigin(data.id));
            notifications.toasts.addSuccess(
              i18n.translate('xpack.alertingV2.actionPolicyAttachment.updatedSuccess', {
                defaultMessage: 'Policy "{name}" updated',
                values: { name: data.name },
              })
            );
          } catch (e) {
            notifications.toasts.addDanger(
              i18n.translate('xpack.alertingV2.actionPolicyAttachment.updateError', {
                defaultMessage: 'Failed to update policy: {error}',
                values: { error: e.body?.message ?? e.message },
              })
            );
          }
        },
      },
      {
        label: i18n.translate('xpack.alertingV2.actionPolicyAttachment.viewInPolicies', {
          defaultMessage: 'View in Policies',
        }),
        icon: 'external',
        type: ActionButtonType.SECONDARY,
        handler: () => {
          getAlertingV2Locators(share).actionPolicyLocators.navigateSync({
            page: 'edit',
            actionPolicyId: data.id,
            host: OBSERVABILITY_ALERTING_HOST.actionPolicies,
          });
        },
      },
    ]);
  }, [
    mounted,
    isPersisted,
    registerActionButtons,
    updateOrigin,
    actionPoliciesApi,
    share,
    notifications,
    data,
    hasDraftDependencies,
    syncKey,
    // Re-registering the buttons after a recorded sync redraws the canvas header, so getHeader
    // re-evaluates the unsaved changes badge against the new sync date.
    recordedSyncedAt,
  ]);

  return (
    <QueryClientProvider client={queryClient}>
      <EuiPanel paddingSize="m" hasShadow={false} hasBorder={false}>
        <ActionPolicySummaryDefinitionSection description={description} matcher={matcher} />
        <ActionPolicySummaryNotificationSection grouping={grouping} throttle={throttle} />
        <ActionPolicySummaryDestinationsSection destinations={destinations} />
      </EuiPanel>
    </QueryClientProvider>
  );
};
