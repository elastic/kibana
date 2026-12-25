/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLink,
  EuiScreenReaderOnly,
  EuiSkeletonRectangle,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { LinkProps } from '@kbn/security-solution-navigation/links';

import { aboveStretchedLinkCss, hoverActionCss, stretchedLinkCss } from '../overview_row_styles';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import type { SignalCardData, TileCountIssue } from '../../home/needs_attention_tiles/data';
import {
  COMPARISON_FAILURE_TOOLTIP,
  COMPARISON_UNAVAILABLE,
  formatTileNumber,
  getDeltaDescription,
  getNotEnoughHistoryTooltip,
  getTrendReversedBadgeColors,
  notEnoughHistory,
} from '../../needs_attention/signal_delta';
import {
  CHANGE_SKELETON_LABEL,
  COUNT_SKELETON_LABEL,
  NOT_AVAILABLE,
} from '../../needs_attention/translations';

const INVESTIGATE_IN_GRAPH = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.needsAttention.investigateInGraph',
  { defaultMessage: 'Investigate in risk graph' }
);

export type SignalStatus = 'pending' | 'unavailable' | 'ready';

const SHOW_IN_ALL_ENTITIES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.needsAttention.showInAllEntities',
  {
    defaultMessage: 'Show them in All entities',
  }
);

/** For a signal that settled without a count and without a reason: nothing could read its data. */
const NO_DATA_ISSUE: TileCountIssue = {
  kind: 'issue',
  cause: 'missing',
  icon: 'warning',
  text: i18n.translate('xpack.securitySolution.entityAnalytics.overview.needsAttention.noData', {
    defaultMessage: 'No data available',
  }),
  tooltip: i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.needsAttention.noDataTooltip',
    { defaultMessage: "We couldn't read any data for this metric." }
  ),
};

const getChangeTooltip = (window: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.needsAttention.changeTooltip', {
    defaultMessage: 'Change vs. previous {window}',
    values: { window },
  });

interface NeedsAttentionRowProps {
  card: SignalCardData;
  status: SignalStatus;
  hasEntities: boolean;
  timeRange: TimeRange;
  linkProps: LinkProps;
  onInvestigateInGraph?: () => void;
}

const IssueIndicator: React.FC<{ issue: NonNullable<SignalCardData['countIssue']> }> = ({
  issue,
}) => {
  const { euiTheme } = useEuiTheme();

  const tooltip = issue.kind === 'locked' ? issue.text : issue.tooltip;
  const title = issue.kind === 'locked' ? undefined : issue.text;
  const icon = issue.kind === 'locked' ? 'lock' : issue.icon;
  const iconColor =
    icon === 'error' ? euiTheme.colors.textDanger : icon === 'warning' ? 'warning' : 'subdued';

  return (
    <EuiIconTip
      type={icon}
      size="s"
      color={iconColor}
      aria-label={title ?? tooltip}
      title={title}
      content={tooltip}
    />
  );
};

const ChangeIndicator: React.FC<{ card: SignalCardData; timeRange: TimeRange }> = ({
  card,
  timeRange,
}) => {
  const { euiTheme } = useEuiTheme();
  const { delta, isDeltaLoading, isDeltaUnavailable, deltaFailure } = card;

  if (isDeltaLoading) {
    return (
      <EuiSkeletonRectangle
        width={32}
        height={16}
        borderRadius="m"
        contentAriaLabel={CHANGE_SKELETON_LABEL}
      />
    );
  }

  if (delta !== undefined) {
    const { textColor, icon } = getTrendReversedBadgeColors(delta, euiTheme);
    return (
      <EuiToolTip content={getChangeTooltip(timeRange)} disableScreenReaderOutput>
        <EuiText
          size="s"
          tabIndex={0}
          css={css`
            white-space: nowrap;
            color: ${delta === 0 ? euiTheme.colors.textSubdued : textColor};
          `}
        >
          <span aria-hidden="true">
            {delta === 0 ? '—' : `${icon} ${formatTileNumber(Math.abs(delta))}`}
          </span>
          <EuiScreenReaderOnly>
            <span>{getDeltaDescription(delta, false)}</span>
          </EuiScreenReaderOnly>
        </EuiText>
      </EuiToolTip>
    );
  }

  if (isDeltaUnavailable) {
    return (
      <IssueIndicator
        issue={{
          kind: 'issue',
          cause: 'missing',
          icon: 'warning',
          text: notEnoughHistory,
          tooltip: getNotEnoughHistoryTooltip(timeRange),
        }}
      />
    );
  }
  if (deltaFailure) {
    return (
      <IssueIndicator
        issue={{
          kind: 'issue',
          cause: 'failed',
          icon: 'error',
          text: COMPARISON_UNAVAILABLE,
          tooltip: COMPARISON_FAILURE_TOOLTIP[deltaFailure],
        }}
      />
    );
  }
  return null;
};

export const NeedsAttentionRow: React.FC<NeedsAttentionRowProps> = ({
  card,
  status,
  hasEntities,
  timeRange,
  linkProps,
  onInvestigateInGraph,
}) => {
  const { euiTheme } = useEuiTheme();
  const { onClick, href } = linkProps;

  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem>
          <EuiText size="s">
            {hasEntities ? (
              <EuiLink
                href={href}
                title={SHOW_IN_ALL_ENTITIES}
                onClick={onClick}
                css={stretchedLinkCss}
              >
                {card.title}
              </EuiLink>
            ) : (
              <span css={{ fontWeight: euiTheme.font.weight.medium }}>{card.title}</span>
            )}
          </EuiText>
          <EuiText size="xs" color="subdued">
            {card.description}
          </EuiText>
        </EuiFlexItem>
        {hasEntities && onInvestigateInGraph && (
          <EuiFlexItem grow={false} css={hoverActionCss}>
            <EuiToolTip content={INVESTIGATE_IN_GRAPH} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="graphApp"
                size="xs"
                color="text"
                aria-label={INVESTIGATE_IN_GRAPH}
                onClick={onInvestigateInGraph}
              />
            </EuiToolTip>
          </EuiFlexItem>
        )}
        {status === 'ready' && (
          <EuiFlexItem
            grow={false}
            css={[
              aboveStretchedLinkCss,
              css`
                min-inline-size: ${euiTheme.size.xl};
                text-align: end;
              `,
            ]}
          >
            <ChangeIndicator card={card} timeRange={timeRange} />
          </EuiFlexItem>
        )}
        {status === 'unavailable' && (
          <EuiFlexItem grow={false} css={aboveStretchedLinkCss}>
            <IssueIndicator issue={card.countIssue ?? NO_DATA_ISSUE} />
          </EuiFlexItem>
        )}
        <EuiFlexItem
          grow={false}
          css={css`
            min-inline-size: ${euiTheme.size.xl};
            text-align: end;
          `}
        >
          {status === 'pending' ? (
            <EuiSkeletonRectangle
              width={32}
              height={24}
              borderRadius="m"
              contentAriaLabel={COUNT_SKELETON_LABEL}
            />
          ) : status === 'unavailable' ? (
            <EuiText size="s" color="subdued">
              {NOT_AVAILABLE}
            </EuiText>
          ) : (
            <EuiText
              size="m"
              css={css`
                font-weight: ${euiTheme.font.weight.bold};
              `}
            >
              {formatTileNumber(card.value)}
            </EuiText>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
};
