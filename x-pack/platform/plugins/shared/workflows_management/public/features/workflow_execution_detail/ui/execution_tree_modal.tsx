/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { WorkflowExecutionTreeVisibleNode } from '@kbn/workflows';
import { ExecutionTreeCanvas } from './execution_tree_canvas';
import { buildExecutionTreeLayout } from '../lib/build_execution_tree_layout';
import { useExecutionTree } from '../model/use_execution_tree';

const i18nTexts = {
  title: i18n.translate('workflows.executionTree.modal.title', {
    defaultMessage: 'Execution tree',
  }),
  description: i18n.translate('workflows.executionTree.modal.description', {
    defaultMessage:
      'Runs started by workflow steps, from the top-level run down. Select a run to open it. Dashed lines are runs started in the background.',
  }),
  truncated: i18n.translate('workflows.executionTree.modal.truncated', {
    defaultMessage: 'This tree has too many runs to show them all. Some runs are missing.',
  }),
  error: i18n.translate('workflows.executionTree.modal.error', {
    defaultMessage: 'The execution tree could not be loaded.',
  }),
};

interface ExecutionTreeModalProps {
  executionId: string;
  onClose: () => void;
  /** Called with a run other than `executionId`, after the modal asks to close. */
  onNavigateToRun: (run: WorkflowExecutionTreeVisibleNode) => void;
}

/** Diagram of every run connected to `executionId`, opened from that run. */
export const ExecutionTreeModal = ({
  executionId,
  onClose,
  onNavigateToRun,
}: ExecutionTreeModalProps) => {
  const { euiTheme } = useEuiTheme();
  const titleId = useGeneratedHtmlId({ prefix: 'executionTreeModalTitle' });
  const { tree, isLoading, error } = useExecutionTree(executionId);

  const handleSelectRun = useCallback(
    (run: WorkflowExecutionTreeVisibleNode) => {
      onClose();
      if (run.executionId !== executionId) {
        onNavigateToRun(run);
      }
    },
    [executionId, onClose, onNavigateToRun]
  );

  const layout = useMemo(
    () => (tree ? buildExecutionTreeLayout(tree.nodes, executionId, handleSelectRun) : undefined),
    [tree, executionId, handleSelectRun]
  );

  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby={titleId}
      maxWidth={false}
      css={{ width: '90vw' }}
      data-test-subj="workflowExecutionTreeModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>{i18nTexts.title}</EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText size="s" color="subdued">
          {i18nTexts.description}
        </EuiText>
        {tree?.truncated && (
          <>
            <EuiSpacer size="s" />
            <KbnWarningCallout
              size="s"
              title={i18nTexts.truncated}
              data-test-subj="workflowExecutionTreeTruncated"
            />
          </>
        )}
        <EuiSpacer size="m" />
        <div
          css={{
            height: '70vh',
            border: euiTheme.border.thin,
            borderRadius: euiTheme.border.radius.medium,
          }}
        >
          {isLoading && (
            <EuiFlexGroup justifyContent="center" alignItems="center" css={{ height: '100%' }}>
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="xl" />
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
          {error != null && !isLoading && (
            <KbnDangerCallout title={i18nTexts.error} data-test-subj="workflowExecutionTreeError" />
          )}
          {layout && (
            <ExecutionTreeCanvas
              nodes={layout.nodes}
              edges={layout.edges}
              currentExecutionId={executionId}
            />
          )}
        </div>
      </EuiModalBody>
    </EuiModal>
  );
};
