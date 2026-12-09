/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty } from '@elastic/eui';
import React, { useCallback, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { WorkflowExecutionDto, WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import { ExecutionTreeModal } from './execution_tree_modal';
import { useExecutionNavigation } from '../../../hooks/navigation/use_execution_navigation';
import { useExecutionTreeEnabled } from '../../../hooks/use_execution_tree_enabled';
import { useTelemetry } from '../../../hooks/use_telemetry';
import { useExecutionTreeCheck } from '../model/use_execution_tree_check';

const openTreeLabel = i18n.translate('workflows.executionFlyout.openExecutionTree', {
  defaultMessage: 'Open execution tree',
});

interface ExecutionTreeButtonProps {
  /** Undefined while the execution is loading. */
  workflowExecution: WorkflowExecutionDto | undefined;
}

/** Opens the execution tree when the execution has a parent or child executions to show. */
export const ExecutionTreeButton = ({ workflowExecution }: ExecutionTreeButtonProps) => {
  const isEnabled = useExecutionTreeEnabled();
  const { hasRelatives } = useExecutionTreeCheck({
    executionId: workflowExecution?.id ?? '',
    isRunning: workflowExecution !== undefined && !isTerminalStatus(workflowExecution.status),
    enabled: isEnabled && workflowExecution !== undefined,
  });
  const [isTreeOpen, setIsTreeOpen] = useState(false);
  const { navigate } = useExecutionNavigation();
  const telemetry = useTelemetry();
  const workflowId = workflowExecution?.workflowId;

  const navigateToRun = useCallback(
    (run: WorkflowExecutionTreeVisibleNode) => {
      telemetry.reportWorkflowExecutionTreeRunOpened({
        executionId: run.executionId,
        sameWorkflow: run.workflowId === workflowId,
      });
      navigate(run);
    },
    [navigate, telemetry, workflowId]
  );

  if (!isEnabled || !workflowExecution || !hasRelatives) {
    return null;
  }

  const openTree = () => {
    setIsTreeOpen(true);
    telemetry.reportWorkflowExecutionTreeOpened({ executionId: workflowExecution.id });
  };

  return (
    <>
      <EuiButtonEmpty
        size="xs"
        iconType="branch"
        flush="left"
        onClick={openTree}
        data-test-subj="workflowExecutionShowTree"
      >
        {openTreeLabel}
      </EuiButtonEmpty>
      {isTreeOpen && (
        <ExecutionTreeModal
          executionId={workflowExecution.id}
          onClose={() => setIsTreeOpen(false)}
          onNavigateToRun={navigateToRun}
        />
      )}
    </>
  );
};
