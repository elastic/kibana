/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiFontSize,
  useEuiTheme,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AiButton } from '@kbn/shared-ux-ai-components';

interface ToolButtonProps {
  iconType: IconType;
  label: string;
  dataTestSubj: string;
  onClick?: () => void;
  isDisabled?: boolean;
}

function ToolButton({ iconType, label, dataTestSubj, onClick, isDisabled }: ToolButtonProps) {
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={iconType}
        color="text"
        display="empty"
        size="s"
        aria-label={label}
        isDisabled={isDisabled}
        onClick={onClick}
        data-test-subj={dataTestSubj}
      />
    </EuiToolTip>
  );
}

interface AddResourceButtonProps {
  label: string;
  tooltip: string;
  dataTestSubj: string;
  onClick: () => void;
  isDisabled?: boolean;
}

function AddResourceButton({
  label,
  tooltip,
  dataTestSubj,
  onClick,
  isDisabled,
}: AddResourceButtonProps) {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiToolTip content={tooltip} disableScreenReaderOutput>
      <EuiPanel
        element="button"
        hasShadow={false}
        hasBorder
        paddingSize="s"
        onClick={onClick}
        disabled={isDisabled}
        data-test-subj={dataTestSubj}
        css={css`
          border-radius: ${euiTheme.border.radius.medium};
          color: ${isDisabled ? euiTheme.colors.textDisabled : euiTheme.colors.textParagraph};
          &:disabled {
            cursor: not-allowed;
          }
        `}
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="plus" aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText
              size="xs"
              css={css`
                font-weight: ${euiTheme.font.weight.medium};
                color: inherit;
              `}
            >
              {label}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
    </EuiToolTip>
  );
}

function BuildWithAiButton({ onClick, isDisabled }: { onClick: () => void; isDisabled: boolean }) {
  const { euiTheme } = useEuiTheme();
  const { fontSize } = useEuiFontSize('xs');
  return (
    <EuiToolTip
      content={i18n.translate('xpack.streams.canvas.toolbar.buildWithAiTooltip', {
        defaultMessage: 'Describe a pipeline and get a draft on the Map to review before you save',
      })}
      disableScreenReaderOutput
    >
      <AiButton
        size="s"
        iconType="sparkles"
        iconSize="s"
        onClick={onClick}
        isDisabled={isDisabled}
        data-test-subj="streamsCanvasBuildWithAi"
        // The label matches the ones of the buttons next to it.
        css={css`
          font-size: ${fontSize};
          font-weight: ${euiTheme.font.weight.medium};
        `}
      >
        {i18n.translate('xpack.streams.canvas.toolbar.buildWithAi', {
          defaultMessage: 'Build with AI',
        })}
      </AiButton>
    </EuiToolTip>
  );
}

export interface CanvasToolbarProps {
  onUndo: () => void;
  onRedo: () => void;
  onAddSource: () => void;
  onAddDestination: () => void;
  canUndo: boolean;
  canRedo: boolean;
  canAdd: boolean;
  /** Opens the chat that drafts pipelines onto the Map. Left out when the chat is unavailable. */
  onBuildWithAi?: () => void;
}

/**
 * Floating bottom-center canvas toolbar. Undo, redo, and adding a source or
 * destination update the streams unit.
 */
export function CanvasToolbar({
  onUndo,
  onRedo,
  onAddSource,
  onAddDestination,
  canUndo,
  canRedo,
  canAdd,
  onBuildWithAi,
}: CanvasToolbarProps) {
  const { euiTheme } = useEuiTheme();

  const verticalRule = (
    <EuiHorizontalRule
      margin="none"
      css={css`
        block-size: ${euiTheme.size.l};
        inline-size: ${euiTheme.border.width.thin};
      `}
    />
  );

  return (
    <EuiPanel
      hasShadow
      paddingSize="s"
      data-test-subj="streamsCanvasToolbar"
      css={css`
        position: absolute;
        bottom: ${euiTheme.size.l};
        left: 50%;
        transform: translateX(-50%);
        z-index: ${euiTheme.levels.menu};
        border-radius: ${euiTheme.border.radius.medium};
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <ToolButton
            iconType="undo"
            dataTestSubj="streamsCanvasUndo"
            label={i18n.translate('xpack.streams.canvas.toolbar.undo', {
              defaultMessage: 'Undo',
            })}
            onClick={onUndo}
            isDisabled={!canUndo}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ToolButton
            iconType="redo"
            dataTestSubj="streamsCanvasRedo"
            label={i18n.translate('xpack.streams.canvas.toolbar.redo', {
              defaultMessage: 'Redo',
            })}
            onClick={onRedo}
            isDisabled={!canRedo}
          />
        </EuiFlexItem>

        <EuiFlexItem grow={false}>{verticalRule}</EuiFlexItem>

        <EuiFlexItem grow={false}>
          <AddResourceButton
            dataTestSubj="streamsCanvasAddSource"
            label={i18n.translate('xpack.streams.canvas.toolbar.addSource', {
              defaultMessage: 'Source',
            })}
            tooltip={`${i18n.translate('xpack.streams.canvas.toolbar.addSourceTooltip', {
              defaultMessage: 'Add source',
            })}`}
            onClick={onAddSource}
            isDisabled={!canAdd}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <AddResourceButton
            dataTestSubj="streamsCanvasAddDestination"
            label={i18n.translate('xpack.streams.canvas.toolbar.addDestination', {
              defaultMessage: 'Destination',
            })}
            tooltip={i18n.translate('xpack.streams.canvas.toolbar.addDestinationTooltip', {
              defaultMessage: 'Add destination',
            })}
            onClick={onAddDestination}
            isDisabled={!canAdd}
          />
        </EuiFlexItem>
        {onBuildWithAi && (
          <>
            <EuiFlexItem grow={false}>{verticalRule}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <BuildWithAiButton onClick={onBuildWithAi} isDisabled={!canAdd} />
            </EuiFlexItem>
          </>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
}
