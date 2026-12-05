/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useContext, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLink,
  EuiPopover,
  EuiPopoverTitle,
  EuiScreenReaderOnly,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { TrailAlertRef } from '@kbn/alertzero-common';
import {
  GRAPH_GROUP_POPOVER_TITLE,
  GRAPH_GROUP_RATIONALE_ARIA,
  GRAPH_VERDICT_LABELS,
  PIN_ALERT_TOOLTIP,
  UNPIN_ALERT_TOOLTIP,
  getGraphAlertConfidence,
  getGraphAlertIdTooltip,
  getGraphOpenAlertLabel,
  getGraphShowAllLabel,
  getPinAlertLabel,
  labelOrRaw,
} from '../translations';
import { getVerdictBadgeColor } from '../trail_shared';
import { formatConfidence } from './trail_node_content';
import { TrailPinContext } from './trail_pin_context';
import { GROUP_ALERT_ROW_HEIGHT } from './trail_node_layout';
import { shortenAlertId } from './trail_view_model';

/**
 * The pin button of a row: a control of its own beside the id, shown only inside a `TrailPinContext`.
 * Its click is not passed on, so it never also acts on the card or the canvas around the row.
 */
const AlertPinButton: React.FC<{ alertId: string }> = ({ alertId }) => {
  const pinContext = useContext(TrailPinContext);
  if (!pinContext) return null;

  const { pinnedAlertId, pin, unpin } = pinContext;
  const isPinned = pinnedAlertId === alertId;

  return (
    <EuiFlexItem grow={false}>
      <EuiToolTip
        content={isPinned ? UNPIN_ALERT_TOOLTIP : PIN_ALERT_TOOLTIP}
        disableScreenReaderOutput
      >
        <EuiButtonIcon
          iconType={isPinned ? 'pinFill' : 'pin'}
          size="xs"
          color={isPinned ? 'primary' : 'text'}
          // A stable name: the pressed state tells whether the alert is pinned.
          aria-label={getPinAlertLabel(alertId)}
          aria-pressed={isPinned}
          data-test-subj={`trailAlertPin-${alertId}`}
          onClick={(event: React.MouseEvent) => {
            event.stopPropagation();
            if (isPinned) {
              unpin();
            } else {
              pin(alertId);
            }
          }}
        />
      </EuiToolTip>
    </EuiFlexItem>
  );
};

/** The rows of the card have the height the layout reserves; the popover rows grow with their text. */
const FIXED_ROW_CSS = css`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  height: ${GROUP_ALERT_ROW_HEIGHT}px;
  overflow: hidden;
`;

interface AlertRowProps {
  alert: TrailAlertRef;
  href?: string;
  /** The popover lists the rationale in the row; the card keeps it in a tooltip. */
  showRationale?: boolean;
  testSubjPrefix: string;
  fullId?: boolean;
  /** The card reserves a fixed height per row, the popover lets a row grow with its rationale. */
  hasFixedHeight?: boolean;
}

export const AlertRow: React.FC<AlertRowProps> = ({
  alert,
  href,
  showRationale = false,
  testSubjPrefix,
  fullId = false,
  hasFixedHeight = false,
}) => {
  const { euiTheme } = useEuiTheme();
  const { id, verdict, confidence, rationale, isFocus } = alert;
  const label = fullId ? id : shortenAlertId(id);
  const idElement = href ? (
    <EuiLink
      href={href}
      target="_blank"
      aria-label={getGraphOpenAlertLabel(id)}
      data-test-subj="trailAlertId"
    >
      {label}
    </EuiLink>
  ) : (
    <span data-test-subj="trailAlertId">{label}</span>
  );

  return (
    <div
      data-test-subj={`${testSubjPrefix}-${id}`}
      data-focus={isFocus}
      aria-current={isFocus ? 'true' : undefined}
      css={[
        css`
          padding: ${euiTheme.size.xxs} ${euiTheme.size.xs};
          border-radius: ${euiTheme.border.radius.small};
          background-color: ${isFocus ? euiTheme.colors.backgroundBaseSubdued : 'transparent'};
          font-weight: ${isFocus ? euiTheme.font.weight.bold : euiTheme.font.weight.regular};
        `,
        hasFixedHeight && FIXED_ROW_CSS,
      ]}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs">
            {fullId ? (
              idElement
            ) : (
              <EuiToolTip content={getGraphAlertIdTooltip(id)}>{idElement}</EuiToolTip>
            )}
          </EuiText>
        </EuiFlexItem>
        <AlertPinButton alertId={id} />
        <EuiFlexItem grow={false}>
          <EuiBadge color={getVerdictBadgeColor(verdict)}>
            {labelOrRaw(GRAPH_VERDICT_LABELS, verdict)}
          </EuiBadge>
        </EuiFlexItem>
        {confidence !== undefined ? (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj="trailAlertConfidence">
              <span aria-hidden="true">{formatConfidence(confidence)}</span>
              <EuiScreenReaderOnly>
                <span>{getGraphAlertConfidence(formatConfidence(confidence))}</span>
              </EuiScreenReaderOnly>
            </EuiText>
          </EuiFlexItem>
        ) : null}
        {rationale && !showRationale ? (
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="iInCircle"
              content={rationale}
              aria-label={GRAPH_GROUP_RATIONALE_ARIA}
              size="s"
            />
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {rationale && showRationale ? (
        <EuiText size="xs" color="subdued">
          {rationale}
        </EuiText>
      ) : null}
    </div>
  );
};

export const AllAlertsPopover: React.FC<{
  alerts: readonly TrailAlertRef[];
  getAlertHref: (alertId: string) => string | undefined;
}> = ({ alerts, getAlertHref }) => {
  const [isOpen, setIsOpen] = useState(false);
  const titleId = useGeneratedHtmlId();

  return (
    <EuiPopover
      aria-labelledby={titleId}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="s"
      button={
        <EuiButtonEmpty
          size="xs"
          flush="left"
          data-test-subj="trailGroupShowAll"
          onClick={() => setIsOpen((open) => !open)}
        >
          {getGraphShowAllLabel(alerts.length)}
        </EuiButtonEmpty>
      }
    >
      <EuiPopoverTitle id={titleId}>{GRAPH_GROUP_POPOVER_TITLE}</EuiPopoverTitle>
      <div
        data-test-subj="trailGroupAllAlerts"
        css={css`
          width: 360px;
          max-height: 320px;
          overflow-y: auto;
        `}
      >
        {alerts.map((alert) => (
          <AlertRow
            key={alert.id}
            alert={alert}
            href={getAlertHref(alert.id)}
            testSubjPrefix="trailAlertPopoverRow"
            showRationale
            fullId
          />
        ))}
      </div>
    </EuiPopover>
  );
};
