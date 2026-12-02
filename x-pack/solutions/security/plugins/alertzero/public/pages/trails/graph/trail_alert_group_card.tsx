/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useContext } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText, useEuiTheme } from '@elastic/eui';
import type { NodeProps } from '@xyflow/react';
import type { TrailNode } from '@kbn/alertzero-common';
import { isGroupNode } from '../trail_shared';
import { GRAPH_GROUP_VIEW_ALERTS } from '../translations';
import { AlertRow, AllAlertsPopover } from './trail_alert_rows';
import { getNodeContent } from './trail_node_content';
import { isPinnedPiece } from './trail_pin';
import { TrailPinContext } from './trail_pin_context';
import { TrailNodeFrame } from './trail_node_frame';
import { GROUP_ACTIONS_HEIGHT, GROUP_BODY_PADDING, GROUP_TEXT_HEIGHT } from './trail_node_layout';
import { getVisibleAlerts } from './trail_view_model';
import type { TrailCanvasData } from './trail_view_model';
import { useTrailLinks } from './use_trail_links';

/** The card of a group of alerts (verdict or decision): at most five rows, the rest in a popover. */
export const TrailAlertGroupCardContent: React.FC<{ node: TrailNode }> = ({ node }) => {
  const { euiTheme } = useEuiTheme();
  const { getNodeHref, getAlertsHref } = useTrailLinks();
  const pinnedAlertId = useContext(TrailPinContext)?.pinnedAlertId;
  if (!isGroupNode(node)) return null;

  const { alerts, alertCount } = node.details;
  const { title, subtitle, text } = getNodeContent(node);
  const visible = getVisibleAlerts(alerts, alertCount);
  const createdAt = node.timestamp;
  const getAlertHref = (alertId: string) => getAlertsHref([alertId], createdAt);
  const groupHref = getAlertsHref(
    alerts.map(({ id }) => id),
    createdAt
  );

  return (
    <TrailNodeFrame
      node={node}
      title={title}
      subtitle={subtitle}
      subtitleTestSubj="trailGroupCount"
      href={getNodeHref(node)}
      isStacked={alertCount > 1}
      isPinned={isPinnedPiece(node, pinnedAlertId)}
    >
      <div
        data-test-subj="trailGroupBody"
        css={css`
          flex-shrink: 0;
          padding: ${GROUP_BODY_PADDING}px 12px;
          border-top: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
        `}
      >
        {node.type === 'triage_decision' ? (
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="trailGroupText"
            title={text}
            css={css`
              height: ${GROUP_TEXT_HEIGHT}px;
              line-height: ${GROUP_TEXT_HEIGHT}px;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
          >
            {text}
          </EuiText>
        ) : null}
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          responsive={false}
          wrap={false}
          css={css`
            height: ${GROUP_ACTIONS_HEIGHT}px;
          `}
        >
          {alerts.length > visible.length ? (
            <EuiFlexItem grow={false}>
              <AllAlertsPopover alerts={alerts} getAlertHref={getAlertHref} />
            </EuiFlexItem>
          ) : null}
          {groupHref ? (
            <EuiFlexItem grow={false}>
              <EuiLink
                href={groupHref}
                target="_blank"
                external
                data-test-subj="trailGroupViewAlerts"
              >
                <EuiText size="xs" component="span">
                  {GRAPH_GROUP_VIEW_ALERTS}
                </EuiText>
              </EuiLink>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {visible.map((alert) => (
          <AlertRow
            key={alert.id}
            alert={alert}
            href={getAlertHref(alert.id)}
            testSubjPrefix="trailAlertRow"
            hasFixedHeight
          />
        ))}
      </div>
    </TrailNodeFrame>
  );
};

export const TrailAlertGroupCard: React.FC<NodeProps> = ({ data }) => (
  <TrailAlertGroupCardContent node={data as TrailCanvasData} />
);
