/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiTextTruncate,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import React from 'react';
import { i18n } from '@kbn/i18n';
import type {
  WorkflowExecutionTreeHiddenNode,
  WorkflowExecutionTreeVisibleNode,
} from '@kbn/workflows';
import { formatDuration } from '../../../shared/lib/format_duration';
import { getStatusLabel } from '../../../shared/translations/status_translations';
import { getExecutionStatusIcon } from '../../../shared/ui/status_badge';
import { useGetFormattedDateTime } from '../../../shared/ui/use_formatted_date';
import type { ExecutionTreeFlowNode } from '../lib/build_execution_tree_layout';

const i18nTexts = {
  currentRun: i18n.translate('workflows.executionTree.node.currentRun', {
    defaultMessage: 'Current run',
  }),
  async: i18n.translate('workflows.executionTree.node.async', { defaultMessage: 'async' }),
  workflow: i18n.translate('workflows.executionTree.node.workflow', {
    defaultMessage: 'Workflow',
  }),
  status: i18n.translate('workflows.executionTree.node.status', { defaultMessage: 'Status' }),
  startedBy: i18n.translate('workflows.executionTree.node.startedBy', {
    defaultMessage: 'Started by',
  }),
  topLevelRun: i18n.translate('workflows.executionTree.node.topLevelRun', {
    defaultMessage: 'Top-level run',
  }),
  startedAt: i18n.translate('workflows.executionTree.node.startedAt', {
    defaultMessage: 'Started',
  }),
  duration: i18n.translate('workflows.executionTree.node.duration', {
    defaultMessage: 'Duration',
  }),
  startedByStep: (stepId: string, invocation: string) =>
    i18n.translate('workflows.executionTree.node.startedByStep', {
      defaultMessage: 'Step {stepId} ({invocation})',
      values: { stepId, invocation },
    }),
  hiddenRun: i18n.translate('workflows.executionTree.node.hiddenRun', {
    defaultMessage: 'Hidden execution',
  }),
  hiddenRunReason: i18n.translate('workflows.executionTree.node.hiddenRunReason', {
    defaultMessage: "You don't have privileges to see this execution",
  }),
  runLabel: (name: string, status: string, isCurrent: boolean) =>
    i18n.translate('workflows.executionTree.node.runLabel', {
      defaultMessage: '{isCurrent, select, true {Current run} other {Open run}}: {name}, {status}',
      values: { name, status, isCurrent: String(isCurrent) },
    }),
};

const hiddenHandleCss = css`
  opacity: 0;
  pointer-events: none;
`;

const ExecutionTreeNodeDetails = ({ run }: { run: WorkflowExecutionTreeVisibleNode }) => {
  const formatDateTime = useGetFormattedDateTime();
  const rows: Array<{ label: string; value: string }> = [
    {
      label: i18nTexts.workflow,
      value: `${run.workflowName || run.workflowId} (${run.workflowId})`,
    },
    { label: i18nTexts.status, value: getStatusLabel(run.status) },
    {
      label: i18nTexts.startedBy,
      value: run.parentExecutionId
        ? i18nTexts.startedByStep(run.parentStepId ?? '-', run.invocation ?? 'sync')
        : i18nTexts.topLevelRun,
    },
  ];
  if (run.startedAt) {
    rows.push({
      label: i18nTexts.startedAt,
      value: formatDateTime(new Date(run.startedAt)) ?? run.startedAt,
    });
  }
  if (run.duration != null) {
    rows.push({ label: i18nTexts.duration, value: formatDuration(run.duration) });
  }
  return (
    <div data-test-subj="executionTreeNodeDetails">
      {rows.map(({ label, value }) => (
        <div key={label}>
          <strong>{`${label}: `}</strong>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
};

const HiddenRunNode = ({ run }: { run: WorkflowExecutionTreeHiddenNode }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj={`executionTreeNode-${run.executionId}`}
      data-hidden-run="true"
      css={css`
        box-sizing: border-box;
        height: 100%;
        padding: ${euiTheme.size.s} ${euiTheme.size.m};
        border-radius: ${euiTheme.border.radius.medium};
        border: ${euiTheme.border.width.thin} dashed ${euiTheme.colors.borderBasePlain};
        background-color: ${euiTheme.colors.backgroundBaseDisabled};
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type="eyeSlash" color="subdued" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiText size="xs" color="subdued">
            <strong>{i18nTexts.hiddenRun}</strong>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued" css={{ marginTop: euiTheme.size.xs }}>
        <EuiTextTruncate text={i18nTexts.hiddenRunReason} />
      </EuiText>
    </div>
  );
};

const VisibleRunNode = ({
  run,
  isCurrent,
  onSelectRun,
}: {
  run: WorkflowExecutionTreeVisibleNode;
  isCurrent: boolean;
  onSelectRun: (run: WorkflowExecutionTreeVisibleNode) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const name = run.workflowName || run.workflowId;

  return (
    <EuiToolTip content={<ExecutionTreeNodeDetails run={run} />} display="block" position="right">
      <div
        role="button"
        tabIndex={0}
        aria-label={i18nTexts.runLabel(name, getStatusLabel(run.status), isCurrent)}
        // Mouse clicks are handled by the canvas's `onNodeClick`, so a click doesn't select twice.
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectRun(run);
          }
        }}
        data-test-subj={`executionTreeNode-${run.executionId}`}
        data-current-run={isCurrent ? 'true' : undefined}
        css={css`
          box-sizing: border-box;
          height: 100%;
          padding: ${euiTheme.size.s} ${euiTheme.size.m};
          border-radius: ${euiTheme.border.radius.medium};
          border: ${
            isCurrent
              ? `${euiTheme.border.width.thick} solid ${euiTheme.colors.primary}`
              : `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`
          };
          background-color: ${
            isCurrent ? euiTheme.colors.backgroundBasePrimary : euiTheme.colors.backgroundBasePlain
          };
          cursor: ${isCurrent ? 'default' : 'pointer'};
        `}
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>{getExecutionStatusIcon(euiTheme, run.status)}</EuiFlexItem>
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EuiText size="xs">
              <strong>
                <EuiTextTruncate text={name} />
              </strong>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiFlexGroup gutterSize="xs" responsive={false} css={{ marginTop: euiTheme.size.xs }}>
          {isCurrent && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary">{i18nTexts.currentRun}</EuiBadge>
            </EuiFlexItem>
          )}
          {run.invocation === 'async' && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">{i18nTexts.async}</EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </div>
    </EuiToolTip>
  );
};

/** One run of the execution tree. The current run is outlined; runs the user can't see are greyed out. */
export const ExecutionTreeNode = ({ data }: NodeProps<ExecutionTreeFlowNode>) => {
  const { run, isCurrent, onSelectRun } = data;
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} css={hiddenHandleCss} />
      {run.hidden ? (
        <HiddenRunNode run={run} />
      ) : (
        <VisibleRunNode run={run} isCurrent={isCurrent} onSelectRun={onSelectRun} />
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        css={hiddenHandleCss}
      />
    </>
  );
};
