/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiButtonIcon,
  euiFocusRing,
  EuiPopover,
  EuiToolTip,
  transparentize,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import React, { memo, useCallback, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import { ExecutionStatus, getWorkflowCallOwnerId } from '@kbn/workflows';
import { deslugifyStepName } from './deslugify_step_name';
import { StepContextMenuPanel } from './node_action_menu';
import { NodeIconChip, NodeStepIcon } from './node_icon_chip';
import { nodeLabelTypography } from './node_styles';
import { errorHandleStyle } from './port_geometry';
import { resolveNodeChipStyle } from './resolve_node_chip_style';
import { useCloseOnOutsidePointerDown } from './use_close_on_outside_pointer_down';
import { useWorkflowGraphActions } from './workflow_graph_actions_context';
import { getStepIconType } from '../step_icons';

interface ForeachGroupNodeData extends Record<string, unknown> {
  readonly label: string;
  /** The original step type (e.g. `'foreach'`, `'while'`). */
  readonly stepType: string;
  /** Optional execution status threaded through from the canvas. */
  readonly stepExecution?: WorkflowStepExecutionDto;
  /** True when the container body has at least one inner step (threaded from use_workflow_layout). */
  readonly hasBodySteps?: boolean;
}

const FOREACH_MENU_INSIDE_TEST_SUBJS = ['workflowGraphForeachGroupMenuPanel'] as const;

function WorkflowGraphForeachGroupNodeInner(node: NodeProps<Node<ForeachGroupNodeData>>) {
  const { label, stepType, stepExecution, hasBodySteps } = node.data;
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const graphActions = useWorkflowGraphActions();
  const isChildStep = getWorkflowCallOwnerId(node.id) !== undefined;
  const actions = isChildStep ? {} : graphActions;
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuClusterRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => setIsMenuOpen(false), []);

  useCloseOnOutsidePointerDown(
    isMenuOpen,
    closeMenu,
    menuClusterRef,
    FOREACH_MENU_INSIDE_TEST_SUBJS
  );

  const handleAddFirstStep = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      // Stop propagation so the click doesn't bubble into ReactFlow's onNodeClick,
      // which would select the foreach and open its edit panel instead of the insert menu.
      e.stopPropagation();
      if (!actions.edit) return;
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      actions.edit.onInsert(
        { mode: 'branch', stepName: label, branch: { kind: 'steps' } },
        { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      );
    },
    [actions.edit, label]
  );

  const { colors } = euiTheme;
  // `xs` is the smallest shadow size EUI offers.
  const nodeShadow = useEuiShadow('xs', { border: 'none' });
  const displayLabel = deslugifyStepName(label);
  const targetHandlePos = node.targetPosition ?? Position.Top;
  const sourceHandlePos = node.sourcePosition ?? Position.Bottom;

  const execStatus = stepExecution?.status;
  const isSuccess = execStatus === ExecutionStatus.COMPLETED;
  // CANCELLED stays neutral to match step-card behaviour (status_badge map).
  const isFailed =
    execStatus === ExecutionStatus.FAILED || execStatus === ExecutionStatus.TIMED_OUT;

  const chip = resolveNodeChipStyle(euiTheme, stepType, false, { isSuccess, isFailed });
  const panelBorder = isSuccess
    ? colors.success
    : isFailed
      ? colors.danger
      : colors.borderBasePlain;
  const borderRadius = euiTheme.border.radius.panel;
  const chipBorderRadius = euiTheme.border.radius.control;
  const iconType = getStepIconType(stepType);

  const cardLabel = execStatus
    ? i18n.translate('workflowsUi.foreachGroupNode.ariaLabelWithStatus', {
        defaultMessage: '{stepType} step: {label}, status: {status}',
        values: { stepType, label: displayLabel, status: execStatus },
      })
    : i18n.translate('workflowsUi.foreachGroupNode.ariaLabel', {
        defaultMessage: '{stepType} step: {label}',
        values: { stepType, label: displayLabel },
      });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Keys pressed on inner controls (menu, add-first-step) are theirs.
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      actions.onStepSelect?.(node.id);
      return;
    }
    if (actions.edit && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      actions.edit.onDeleteNode(node.id);
    }
  };

  const menuLabel = i18n.translate('workflowsUi.foreachGroupNode.stepActions', {
    defaultMessage: 'Step actions',
  });

  const menuButton = (
    <EuiToolTip content={menuLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="boxesVertical"
        size="s"
        color="text"
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        onClick={() => setIsMenuOpen((v) => !v)}
        data-test-subj="workflowGraphForeachGroupMenuButton"
      />
    </EuiToolTip>
  );

  const addFirstStepLabel = i18n.translate('workflowsUi.foreachGroupNode.addFirstStep', {
    defaultMessage: 'Add first step in {label}',
    values: { label: displayLabel },
  });

  return (
    <>
      <Handle type="target" position={targetHandlePos} style={{ opacity: 0 }} />
      <div
        role={isChildStep ? 'group' : 'button'}
        tabIndex={isChildStep ? undefined : 0}
        aria-label={cardLabel}
        onKeyDown={handleKeyDown}
        css={[
          {
            width: '100%',
            height: '100%',
            background: transparentize(colors.backgroundBasePlain, 0.5),
            border: `${euiTheme.border.width.thin} solid ${panelBorder}`,
            borderRadius,
            position: 'relative',
            transition: 'border-color 120ms ease',
            '&:focus': { outline: 'none' },
            '&:focus-visible': euiFocusRing(euiThemeContext),
          },
          nodeShadow,
        ]}
      >
        <div
          data-test-subj="workflowGraphForeachGroupHeader"
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: euiTheme.size.s,
            padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
            ...nodeLabelTypography(euiTheme, '24px'),
            color: colors.textHeading,
          }}
        >
          {/* No renderStepIcon / AI gradient: group chips have always rendered the plain
              glyph, so committed foreach / while frames stay unchanged. */}
          <NodeIconChip
            background={chip.background}
            border={chip.border}
            borderRadius={chipBorderRadius}
            size={28}
            data-test-subj="workflowGraphForeachGroupChip"
          >
            <NodeStepIcon
              iconType={iconType}
              iconColor={chip.iconColor}
              stepType={stepType}
              isTrigger={false}
            />
          </NodeIconChip>
          <span
            css={{
              flex: '1 1 auto',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
            title={displayLabel}
          >
            {displayLabel}
          </span>
          {actions.edit && (
            <div
              ref={menuClusterRef}
              css={{ display: 'flex', alignItems: 'center', flex: '0 0 auto' }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              role="presentation"
            >
              <EuiPopover
                isOpen={isMenuOpen}
                closePopover={closeMenu}
                panelPaddingSize="none"
                anchorPosition="downRight"
                aria-label={menuLabel}
                ownFocus
                panelProps={{ 'data-test-subj': 'workflowGraphForeachGroupMenuPanel' }}
                button={menuButton}
              >
                <StepContextMenuPanel
                  editLabel={i18n.translate('workflowsUi.foreachGroupNode.editStep', {
                    defaultMessage: 'Edit step',
                  })}
                  deleteLabel={i18n.translate('workflowsUi.foreachGroupNode.deleteStep', {
                    defaultMessage: 'Delete step',
                  })}
                  onEdit={() => {
                    closeMenu();
                    actions.edit?.onEditStep(node.id);
                  }}
                  onDelete={() => {
                    closeMenu();
                    actions.edit?.onDeleteNode(node.id);
                  }}
                  editTestSubj="workflowGraphForeachGroupMenuEdit"
                  deleteTestSubj="workflowGraphForeachGroupMenuDelete"
                />
              </EuiPopover>
            </div>
          )}
        </div>
        {!hasBodySteps && (
          <div
            css={{
              margin: `0 ${euiTheme.size.m} ${euiTheme.size.m}`,
              borderRadius: euiTheme.border.radius.small,
              border: `1px dashed ${euiTheme.colors.borderBaseSubdued}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 40,
            }}
          >
            {actions.edit && (
              <EuiToolTip content={addFirstStepLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="plusCircle"
                  aria-label={addFirstStepLabel}
                  onClick={handleAddFirstStep}
                  size="m"
                  color="text"
                  css={{ opacity: 0.5 }}
                  data-test-subj="workflowGraphForeachGroupAddFirstStep"
                />
              </EuiToolTip>
            )}
          </div>
        )}
      </div>
      <Handle type="source" position={sourceHandlePos} style={{ opacity: 0 }} />
      {/* Fallback handle — mirrors workflow_graph_node.tsx. Required so failure edges
          sourced from a foreach/while container can resolve the 'fallback' sourceHandle. */}
      <Handle
        type="source"
        id="fallback"
        position={Position.Bottom}
        style={{ opacity: 0, ...errorHandleStyle() }}
      />
    </>
  );
}

export const WorkflowGraphForeachGroupNode = memo(WorkflowGraphForeachGroupNodeInner);
