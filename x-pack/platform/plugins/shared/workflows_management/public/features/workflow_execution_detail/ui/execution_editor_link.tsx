/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty } from '@elastic/eui';
import React from 'react';
import { useRouteMatch } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { hasActiveModifierKey } from '@kbn/shared-ux-utility';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { EXECUTIONS_PAGE_PATH } from '../../../hooks/navigation/use_execution_navigation';
import { useNavigateToExecution } from '../../../hooks/navigation/use_navigate_to_execution';

const seeInEditorLabel = i18n.translate('workflows.executionFlyout.seeInEditor', {
  defaultMessage: 'See in editor',
});

interface ExecutionEditorLinkProps {
  /** Undefined while the execution is loading. */
  workflowExecution: WorkflowExecutionDto | undefined;
}

/**
 * Opens the run on its workflow page, where the editor shows the YAML the run used. Only shown on
 * the executions page: on a workflow page, the editor behind the flyout already shows it.
 */
export const ExecutionEditorLink = ({ workflowExecution }: ExecutionEditorLinkProps) => {
  const isExecutionsPage = useRouteMatch(EXECUTIONS_PAGE_PATH) !== null;
  const { href, navigate } = useNavigateToExecution({
    workflowId: workflowExecution?.workflowId ?? '',
    executionId: workflowExecution?.id,
  });

  if (!isExecutionsPage || !workflowExecution?.workflowId) {
    return null;
  }

  return (
    <EuiButtonEmpty
      size="xs"
      iconType="workflow"
      flush="left"
      href={href}
      onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
        if (hasActiveModifierKey(event)) return;
        event.preventDefault();
        navigate();
      }}
      data-test-subj="workflowExecutionSeeInEditorLink"
    >
      {seeInEditorLabel}
    </EuiButtonEmpty>
  );
};
