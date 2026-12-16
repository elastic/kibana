/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiConfirmModal } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  useCreateAutomation,
  useDeleteAutomation,
  useRunAutomation,
  type Automation,
} from '../../../data/automations/use_automations';
import { useAutomationUsage } from '../hooks/use_automation_usage';
import { getDeleteConfirmTitle, listLabels } from '../list/translations';
import { toCloneRequestBody } from '../utils/clone_automation';
import { AutomationDetailFlyout } from './automation_detail_flyout';

export function EmbeddedAutomationFlyout({
  automation,
  automations,
  canManage,
  editDisabledReason,
  embeddedRunsTab,
  onEmbeddedRunsTabChange,
  onSelectAutomation,
  onClose,
  historyKey,
  deleteModalElement = NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_DELETE_AUTOMATION_MODAL,
}: {
  automation: Automation;
  automations: Automation[];
  canManage: boolean;
  editDisabledReason?: string;
  embeddedRunsTab: boolean;
  onEmbeddedRunsTabChange: (isRunsTab: boolean) => void;
  onSelectAutomation: (automation: Automation) => void;
  onClose: () => void;
  historyKey?: symbol;
  deleteModalElement?: string;
}): React.ReactElement {
  const deleteAutomation = useDeleteAutomation();
  const cloneAutomation = useCreateAutomation(true);
  const runAutomation = useRunAutomation();
  const [automationToDelete, setAutomationToDelete] = useState<Automation>();
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const { runRange, usedToday } = useAutomationUsage(
    automations,
    { start: 'now-48h', end: 'now' },
    refreshedAt
  );
  const cloneNames = automations.map(({ name }) => name);

  return (
    <>
      <AutomationDetailFlyout
        embedded
        embeddedRunsTab={embeddedRunsTab}
        onEmbeddedRunsTabChange={onEmbeddedRunsTabChange}
        automations={automations}
        automation={automation}
        canManage={canManage}
        editDisabledReason={editDisabledReason}
        usedToday={usedToday.get(automation.id) ?? 0}
        runRange={runRange}
        rangeLabel={listLabels.last48Hours}
        onClose={onClose}
        historyKey={historyKey}
        onSelectAutomation={onSelectAutomation}
        onRun={(source) =>
          runAutomation.mutate(source, { onSuccess: () => setRefreshedAt(Date.now()) })
        }
        isRunPending={runAutomation.isLoading}
        onClone={
          canManage
            ? (source) =>
                cloneAutomation.mutate(toCloneRequestBody(source, cloneNames), {
                  onSuccess: ({ id: copyId }) => {
                    // List refresh from the mutation picks up the copy; select it by id.
                    onSelectAutomation({ ...source, id: copyId });
                  },
                })
            : undefined
        }
        onDelete={setAutomationToDelete}
      />
      {automationToDelete && (
        <EuiConfirmModal
          title={getDeleteConfirmTitle(automationToDelete.name)}
          onCancel={() => setAutomationToDelete(undefined)}
          onConfirm={() => {
            deleteAutomation.mutate(
              { id: automationToDelete.id, name: automationToDelete.name },
              {
                onSuccess: () => {
                  setAutomationToDelete(undefined);
                  onClose();
                },
              }
            );
          }}
          cancelButtonText={listLabels.cancel}
          confirmButtonText={listLabels.delete}
          cancelButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_AUTOMATION_DELETE,
            element: deleteModalElement,
          })}
          confirmButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CONFIRM_AUTOMATION_DELETE,
            element: deleteModalElement,
          })}
          buttonColor="danger"
          isLoading={deleteAutomation.isLoading}
          aria-label={getDeleteConfirmTitle(automationToDelete.name)}
        >
          <p>{listLabels.deleteBody}</p>
        </EuiConfirmModal>
      )}
    </>
  );
}
