/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiToolTip,
  useEuiTheme,
  type UseEuiTheme,
  EuiBadge,
  EuiHorizontalRule,
  EuiScreenReaderOnly,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Position, type NodeProps } from '@xyflow/react';
import { ConnectionHandle } from './connection_handle';
import type { RoutingNode as RoutingNodeType, RoutingNodeRule } from '../types';
import { ROUTING_NODE_WIDTH } from '../canvas_constants';
import { getNodeCardStyles } from './node_card_styles';
import { useIsUnsaved } from '../canvas_unsaved_marks';
import { DESTINATION_SIGNAL_LABELS } from '../../../../streams_layout/destinations/destination_type_config';

const copyLabel = i18n.translate('xpack.streams.canvas.routingNode.copyBadgeLabel', {
  defaultMessage: 'copy',
});

const diagnosticsTitle = i18n.translate('xpack.streams.canvas.routingNode.diagnosticsTitle', {
  defaultMessage: 'The last save rejected this routing. Open it to fix the rules.',
});

function RoutingDiagnosticsIcon({ dataTestSubj }: { dataTestSubj: string }) {
  return (
    <EuiIconTip
      type="error"
      color="danger"
      size="m"
      anchorProps={{ 'data-test-subj': dataTestSubj }}
      content={
        <>
          <p>{diagnosticsTitle}</p>
        </>
      }
    />
  );
}

// Between EUI's thin (1px) and thick (2px) borders.
const ROUTING_SEPARATOR_WIDTH = '1.5px';

const getRoutingRowStyle = (euiTheme: UseEuiTheme['euiTheme'], rule: RoutingNodeRule) => css`
  padding-left: ${euiTheme.size.xs};
  border-top: ${ROUTING_SEPARATOR_WIDTH} solid ${euiTheme.border.color};
  ${
    rule.diagnostics
      ? `
  color: ${euiTheme.colors.textDanger};
  border-left: ${euiTheme.border.width.thick} solid ${euiTheme.colors.borderStrongDanger};`
      : ''
  }
  &:first-child {
    border-top: 0;
  }
`;

const RULE_PREFIX = i18n.translate('xpack.streams.canvas.routingNode.rulePrefix', {
  defaultMessage: 'rule',
});

const DEFAULT_RULE_LABEL = i18n.translate('xpack.streams.canvas.routingNode.defaultRuleLabel', {
  defaultMessage: 'default',
});

const INVALID_RULE_LABEL = i18n.translate('xpack.streams.canvas.routingNode.invalidRuleLabel', {
  defaultMessage: 'Invalid rule',
});

const getRuleLabel = (rule: RoutingNodeRule, index: number) =>
  rule.isCatchAll ? DEFAULT_RULE_LABEL : `${RULE_PREFIX} ${index}`;

function RoutingRuleRow({ rule, id }: { rule: RoutingNodeRule; id: number }) {
  const { euiTheme } = useEuiTheme();

  const tooltipContent = (
    <>
      {rule.diagnostics ? (
        <EuiText size="m" color="danger">
          <code>{INVALID_RULE_LABEL}</code>
        </EuiText>
      ) : null}
      <EuiText size="m">
        <code>{rule.label}</code>
      </EuiText>
      {rule.signals ? (
        <>
          <EuiHorizontalRule margin="xs" />
          <EuiFlexGroup>
            <EuiFlexItem grow={false}>
              {rule.signals.map((signal) => (
                <EuiBadge
                  key={signal}
                  color="hollow"
                  data-test-subj="streamsCanvasSourceSignalBadge"
                >
                  {DESTINATION_SIGNAL_LABELS[signal]}
                </EuiBadge>
              ))}
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      ) : null}
    </>
  );

  return (
    <div
      data-test-subj="streamsCanvasRoutingNodeRule"
      // Stretch the row to the card edge so the rule's handle sits on the border.
      css={css`
        position: relative;
        z-index: ${euiTheme.levels.mask};
      `}
    >
      <EuiFlexGroup
        justifyContent="spaceBetween"
        css={css`
          padding: ${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.s};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiToolTip content={tooltipContent}>
            <EuiText tabIndex={0}>
              <span>
                <strong>{getRuleLabel(rule, id)}</strong>
                {rule.diagnostics ? (
                  <EuiScreenReaderOnly>
                    <span>{`(${INVALID_RULE_LABEL})`}</span>
                  </EuiScreenReaderOnly>
                ) : null}
              </span>
            </EuiText>
          </EuiToolTip>
        </EuiFlexItem>
        {rule.action === 'copy' ? (
          <EuiFlexItem grow={false}>
            <EuiText color="subdued">
              <code>{copyLabel}</code>
            </EuiText>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <ConnectionHandle
        id={rule.handleId}
        type="source"
        position={Position.Right}
        isConnectable
        isConnectableStart
      />
    </div>
  );
}

export function RoutingNode({ id, data, selected, dragging }: NodeProps<RoutingNodeType>) {
  const { euiTheme } = useEuiTheme();
  const unsaved = useIsUnsaved(id, 'node');

  return (
    <>
      <ConnectionHandle type="target" position={Position.Left} isConnectable />
      <EuiPanel
        // `nokey` stops React Flow from arming a marquee when a Shift+drag starts
        // on the card, so Shift+click multi-select stays stable.
        className="nokey"
        hasShadow={false}
        hasBorder={!unsaved}
        paddingSize="none"
        data-test-subj="streamsCanvasRoutingNode"
        data-unsaved={unsaved || undefined}
        css={getNodeCardStyles(euiTheme, {
          width: ROUTING_NODE_WIDTH,
          selected,
          dragging,
          danger: data.diagnostics !== undefined,
          unsaved,
        })}
      >
        <EuiFlexGroup gutterSize="none" alignItems="stretch" responsive={false}>
          <EuiFlexItem
            grow={false}
            css={css`
              padding: ${euiTheme.size.m};
              border-right: ${ROUTING_SEPARATOR_WIDTH} solid ${euiTheme.border.color};
            `}
          >
            <EuiFlexGroup
              alignItems="center"
              justifyContent="center"
              direction="column"
              gutterSize="s"
            >
              <EuiFlexItem grow={false}>
                <EuiIcon
                  type="branch"
                  size="m"
                  color="primary"
                  aria-hidden={true}
                  css={css`
                    transform: translateZ(0) rotate(90deg);
                    backface-visibility: hidden;
                  `}
                />
              </EuiFlexItem>
              {data.diagnostics ? (
                <EuiFlexItem grow={false}>
                  <RoutingDiagnosticsIcon dataTestSubj="streamsCanvasRoutingNodeDiagnostics" />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem grow>
            <EuiFlexGroup gutterSize="none" direction="column">
              {data.rules.map((rule, index) => (
                <EuiFlexItem key={rule.handleId} css={getRoutingRowStyle(euiTheme, rule)}>
                  <RoutingRuleRow rule={rule} id={index + 1} />
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
    </>
  );
}
