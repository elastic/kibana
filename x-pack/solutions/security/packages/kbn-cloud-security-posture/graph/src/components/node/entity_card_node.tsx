/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import styled from '@emotion/styled';
import { css } from '@emotion/react';
import { Handle, Position } from '@xyflow/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiScreenReaderOnly,
  EuiText,
  EuiTextColor,
  EuiTextTruncate,
  EuiTitle,
  EuiToolTip,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EuiThemeComputed } from '@elastic/eui';
import type { RiskLevel } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { NodeContainer, NodeShapeContainer, NodeButton, HandleStyleOverride } from './styles';
import { NodeExpandButton } from './node_expand_button';
import { ENTITY_CARD_HEADER_HEIGHT } from '../constants';
import { formatRiskScoreChangeSince, getRiskLevel, getRiskScoreColors } from './utils/risk_score';
import {
  GRAPH_ENTITY_NODE_ID,
  GRAPH_ENTITY_NODE_DETAILS_ID,
  GRAPH_ENTITY_NODE_LABEL_ID,
  GRAPH_ENTITY_NODE_RISK_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID,
  GRAPH_ENTITY_NODE_LAYERS_PANEL_ID,
  GRAPH_STACKED_SHAPE_ID,
  GRAPH_TAG_TEXT_ID,
  GRAPH_TAG_COUNT_ID,
} from '../test_ids';
import { EntityCardAiSummary } from './ai_summary/entity_card_ai_summary';
import { getDisplayedAiSummary } from './ai_summary/get_displayed_ai_summary';
import { getSpanIcon } from './get_span_icon';
import { getCountryFlag } from './country_flags/country_codes';
import { showStackedShape } from '../utils';
import { getEntityNodeWidth } from './utils/entity_node_width';
import type { EntityNodeViewModel, NodeProps, NodeToolbarItem } from '../types';
import {
  GraphDisplayOptionsContext,
  useGraphDisplayOptions,
} from '../graph/graph_display_options_context';

/** Converts an ISO 3166-1 alpha-2 country code to its flag emoji. */
const countryCodeToFlag = (code: string): string =>
  [...code.toUpperCase()].map((c) => String.fromCodePoint(c.charCodeAt(0) + 127397)).join('');

/** Maps known criticality level enum values to their translated display strings. */
const CRITICALITY_LEVEL_LABELS: Record<string, string> = {
  extreme_impact: i18n.translate(
    'securitySolutionPackages.csp.graph.entityNode.criticalityLevel.extremeImpact',
    { defaultMessage: 'Extreme impact' }
  ),
  high_impact: i18n.translate(
    'securitySolutionPackages.csp.graph.entityNode.criticalityLevel.highImpact',
    { defaultMessage: 'High impact' }
  ),
  medium_impact: i18n.translate(
    'securitySolutionPackages.csp.graph.entityNode.criticalityLevel.mediumImpact',
    { defaultMessage: 'Medium impact' }
  ),
  low_impact: i18n.translate(
    'securitySolutionPackages.csp.graph.entityNode.criticalityLevel.lowImpact',
    { defaultMessage: 'Low impact' }
  ),
};

/** Returns the translated display label for a criticality level enum value.
 * Falls back to sentence-casing the raw value for any unknown future levels. */
const formatCriticalityLevel = (value: string): string => {
  if (CRITICALITY_LEVEL_LABELS[value] !== undefined) {
    return CRITICALITY_LEVEL_LABELS[value];
  }
  const readable = value.replace(/_/g, ' ');
  return readable.charAt(0).toUpperCase() + readable.slice(1);
};

/** Formats a raw snake_case source name (e.g. "active_directory") to title case:
 * underscores become spaces and every word is capitalised. */
const formatSourceName = (value: string): string =>
  value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Shared corner radius (px) used for the card, icon box, and stacked ghost cards. */
const NODE_BORDER_RADIUS = 12;

/**
 * Outer wrapper — owns the border, border-radius, and selection shadow for both
 * the header row and the optional metadata panel below it.
 */
const EntityCardWrapper = styled.div<{
  euiTheme: EuiThemeComputed;
  cardWidth: number;
  shadow?: string;
}>`
  position: relative;
  display: flex;
  flex-direction: column;
  width: ${({ cardWidth }) => cardWidth}px;
  background: ${({ euiTheme }) => euiTheme.colors.backgroundBasePlain};
  border: ${({ euiTheme }) =>
    `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`};
  border-radius: ${NODE_BORDER_RADIUS}px;
  overflow: hidden;
  transition:
    border-color 0.2s ease,
    border-style 0.2s ease;

  /* Show dashed primary border on hover (interactive only) */
  .react-flow__node:not(.non-interactive) ${NodeShapeContainer}:hover & {
    border-color: ${({ euiTheme }) => euiTheme.colors.primary};
    border-style: dashed;
  }

  /* Show dashed primary border on keyboard focus (interactive only) */
  .react-flow__node:not(.non-interactive):focus:focus-visible & {
    border-color: ${({ euiTheme }) => euiTheme.colors.primary};
    border-style: dashed;
  }

  /* Shadow when selected */
  .react-flow__node:not(.non-interactive).selected & {
    ${({ shadow }) => shadow};
  }
  .react-flow__node:not(.non-interactive):active:not(.selected) & {
    ${({ shadow }) => shadow};
  }
`;

/**
 * The 60px header row: icon | name+tag | risk badge.
 */
const EntityCardHeader = ({ children }: { children: React.ReactNode }) => (
  <EuiFlexGroup
    direction="row"
    alignItems="center"
    gutterSize="none"
    responsive={false}
    css={css`
      height: ${ENTITY_CARD_HEADER_HEIGHT}px;
      padding: 0 12px;
      gap: 8px;
      flex-wrap: nowrap;
    `}
  >
    {children}
  </EuiFlexGroup>
);

/** Size of the inset icon box inside the header. */
const ICON_BOX_SIZE = 40;

/**
 * Outer wrapper — owns the border, border-radius, and selection shadow for both
 * the header row and the optional metadata panel below it.
 */
const IconBox = styled.div<{ bgColor: string }>`
  position: relative;
  width: ${ICON_BOX_SIZE}px;
  min-width: ${ICON_BOX_SIZE}px;
  height: ${ICON_BOX_SIZE}px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: ${({ bgColor }) => bgColor};
  border-radius: ${NODE_BORDER_RADIUS}px;
  flex-shrink: 0;
`;

/**
 * Centre section — entity name (bold) + type subtitle.
 */
const EntityInfo = styled.div`
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
  min-width: 0;
`;

/**
 * Metadata panel — rendered below the header, always visible. Laid out as a 2-column grid.
 */
const EntityCardMetadata = styled.div<{ euiTheme: EuiThemeComputed }>`
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-top: ${({ euiTheme }) =>
    `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`};
`;

/** Capsule badge showing the entity count for grouped nodes. Capped at "99+". */
const CountBadge = ({
  children,
  'data-test-subj': dataTestSubj,
}: {
  children: React.ReactNode;
  'data-test-subj'?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiBadge
      data-test-subj={dataTestSubj}
      color={euiTheme.colors.backgroundBaseSubdued}
      css={css`
        flex-shrink: 0;
        white-space: nowrap;
        border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
      `}
    >
      <EuiText
        size="xs"
        css={css`
          font-weight: ${euiTheme.font.weight.semiBold};
          color: ${euiTheme.colors.textSubdued};
        `}
      >
        {children}
      </EuiText>
    </EuiBadge>
  );
};

/**
 * Single metadata cell — label above value.
 */
const MetadataItem = styled.div<{ euiTheme: EuiThemeComputed }>`
  display: flex;
  flex-direction: column;
  padding: ${({ euiTheme }) => euiTheme.size.m};
  gap: ${({ euiTheme }) => euiTheme.size.xxs};
  /* Prevent grid items from overflowing their 1fr column — required for
     text truncation inside flex children to work. */
  min-width: 0;
  overflow: hidden;
  /* Don't stretch to the tallest cell in the row. Each cell is only as tall
     as its own content, preventing the neighbour's multi-line value from
     pushing this cell's value to the bottom via EUI's flex-grow defaults. */
  align-self: flex-start;
`;

/**
 * Stacked card — peeking out from the bottom of the main card to convey that
 * this node represents more than one entity (count > 1). Two copies are
 * rendered, each scaled down and offset downward from the bottom edge.
 */
const StackedCard = styled.div<{
  euiTheme: EuiThemeComputed;
  bgColor: string;
  bottomOffset: number;
  scale: number;
  cardWidth: number;
}>`
  position: absolute;
  width: ${({ cardWidth }) => cardWidth}px;
  height: ${ENTITY_CARD_HEADER_HEIGHT}px;
  left: 0;
  bottom: ${({ bottomOffset }) => -bottomOffset}px;
  background: ${({ bgColor }) => bgColor};
  border: ${({ euiTheme }) =>
    `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`};
  border-radius: ${NODE_BORDER_RADIUS}px;
  transform: scale(${({ scale }) => scale});
  transform-origin: center bottom;
  z-index: -1;
`;

/**
 * Returns the EUI severity color for a raw criticality level string.
 * Mirrors the mapping used by `AssetCriticalityBadge` in security_solution
 * (which we cannot import from here).
 */
const getCriticalityColor = (level: string, euiTheme: EuiThemeComputed): string => {
  const { danger, risk, warning, neutral, unknown } = euiTheme.colors.severity;
  const map: Record<string, string> = {
    extreme_impact: danger,
    high_impact: risk,
    medium_impact: warning,
    low_impact: neutral,
  };
  return map[level] ?? (unknown as string);
};

const ASSET_CRITICALITY_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.assetCriticality',
  { defaultMessage: 'Asset criticality' }
);

const SOURCE_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.source',
  { defaultMessage: 'Source' }
);

const SOURCES_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.sourcesOverflow',
  { defaultMessage: 'Additional sources' }
);

/**
 * Shows the first formatted source value as plain text and collapses any
 * remaining values into a hollow "+N" badge whose tooltip lists them.
 */
const SourcesCell = memo<{ sources: string[] }>(({ sources }) => {
  const formatted = sources.map(formatSourceName);
  const [first, ...rest] = formatted;

  return (
    <EuiFlexGroup
      gutterSize="none"
      alignItems="center"
      responsive={false}
      css={{ width: '100%', gap: '4px' }}
    >
      <EuiFlexItem css={{ flex: '0 1 auto', minWidth: 0 }}>
        <EuiToolTip position="top" content={first}>
          <EuiText size="xs" tabIndex={0}>
            <p
              css={{
                margin: 0,
                fontWeight: 'inherit',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {first}
            </p>
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
      {rest.length > 0 && (
        <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
          <EuiToolTip
            position="top"
            title={SOURCES_OVERFLOW_TOOLTIP_TITLE}
            content={rest.join(', ')}
          >
            <EuiBadge color="hollow" tabIndex={0}>{`+${rest.length}`}</EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
});
SourcesCell.displayName = 'SourcesCell';

/** Displayed in the entity name slot when the node has no label (e.g. unenriched grouped node). */
const ENTITY_LABEL_PLACEHOLDER = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.labelPlaceholder',
  { defaultMessage: 'N/A' }
);

const IP_ADDRESS_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.ipAddress',
  { defaultMessage: 'IP address' }
);

const GEOLOCATION_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.geolocation',
  { defaultMessage: 'Geolocation' }
);

const SUB_TYPE_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.subType',
  { defaultMessage: 'Sub type' }
);

const IPS_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.ipsOverflow',
  { defaultMessage: 'Additional IP addresses' }
);

const GEO_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.metadata.geoOverflow',
  { defaultMessage: 'Additional locations' }
);

/** Shows the first IP with a hollow "+N" overflow badge for the rest. */
const IpsCell = memo<{
  ips: string[];
  onIpClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}>(({ ips, onIpClick }) => {
  const [first, ...rest] = ips;
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} css={{ width: '100%' }}>
      <EuiFlexItem css={{ flex: '0 1 auto', minWidth: 0 }}>
        {onIpClick ? (
          <EuiButtonEmpty
            size="xs"
            color="text"
            flush="both"
            onClick={onIpClick}
            css={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '100%',
            }}
          >
            {first}
          </EuiButtonEmpty>
        ) : (
          <EuiToolTip position="top" content={first}>
            <EuiText size="xs" tabIndex={0}>
              <p
                css={{
                  margin: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {first}
              </p>
            </EuiText>
          </EuiToolTip>
        )}
      </EuiFlexItem>
      {rest.length > 0 && (
        <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
          {onIpClick ? (
            <EuiBadge
              color="hollow"
              tabIndex={0}
              onClick={onIpClick}
              onClickAriaLabel={IPS_OVERFLOW_TOOLTIP_TITLE}
            >
              {`+${rest.length}`}
            </EuiBadge>
          ) : (
            <EuiToolTip position="top" title={IPS_OVERFLOW_TOOLTIP_TITLE} content={rest.join(', ')}>
              <EuiBadge color="hollow" tabIndex={0}>{`+${rest.length}`}</EuiBadge>
            </EuiToolTip>
          )}
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
});
IpsCell.displayName = 'IpsCell';

/** Shows the first flag emoji with a hollow "+N" overflow badge for the rest. */
const GeoCell = memo<{ countryCodes: string[] }>(({ countryCodes }) => {
  const formatted = countryCodes
    .filter((code) => getCountryFlag(code) !== null)
    .map(countryCodeToFlag);
  const [first, ...rest] = formatted;
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} css={{ width: '100%' }}>
      <EuiFlexItem grow={false}>
        <EuiText size="xs">
          <p css={{ margin: 0 }}>{first}</p>
        </EuiText>
      </EuiFlexItem>
      {rest.length > 0 && (
        <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
          <EuiToolTip
            position="top"
            title={GEO_OVERFLOW_TOOLTIP_TITLE}
            content={formatted.join(' ')}
          >
            <EuiBadge color="hollow" tabIndex={0}>{`+${rest.length}`}</EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
});
GeoCell.displayName = 'GeoCell';

/**
 * 2×2 grid of EuiHealth dot + "count level" entries for the asset criticality
 * distribution shown in the grouped-node layers panel.
 */
const CriticalityDistribution = memo<{
  levels: Array<{ level: string; count: number }>;
  euiTheme: EuiThemeComputed;
}>(({ levels, euiTheme }) => (
  <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
    {levels.map(({ level, count }) => (
      <EuiFlexItem key={level} grow={false}>
        <EuiHealth color={getCriticalityColor(level, euiTheme)} textSize="xs">
          {`${count} ${formatCriticalityLevel(level)}`}
        </EuiHealth>
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
));
CriticalityDistribution.displayName = 'CriticalityDistribution';

/** Renders an em-dash placeholder used when a metadata value is absent. */
const DashValue = memo<{ euiTheme: EuiThemeComputed }>(({ euiTheme }) => (
  <EuiText size="xs">
    <p
      css={css`
        margin: 0;
        font-weight: ${euiTheme.font.weight.semiBold};
      `}
    >
      {'—'}
    </p>
  </EuiText>
));
DashValue.displayName = 'DashValue';

/** Bold small label rendered above a metadata value. */
const MetadataLabel = ({ children }: { children: React.ReactNode }) => (
  <EuiText size="xs">
    <strong>{children}</strong>
  </EuiText>
);

/** Metadata panel for single-entity nodes (full redesign). */
const SingleEntityMetadataPanel = memo<{
  ips?: string[];
  countryCodes?: string[];
  sources?: string[];
  subType?: string;
  assetCriticality?: Array<{ level: string; count: number }>;
  euiTheme: EuiThemeComputed;
  onIpClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}>(({ ips, countryCodes, sources, subType, assetCriticality, euiTheme, onIpClick }) => {
  const { entity: opts } = useGraphDisplayOptions();
  return (
    <>
      {/* Sub Type — hidden when toggled off */}
      {opts.subType && (
        <MetadataItem euiTheme={euiTheme}>
          <MetadataLabel>{SUB_TYPE_LABEL}</MetadataLabel>
          {subType ? <EuiText size="xs">{subType}</EuiText> : <DashValue euiTheme={euiTheme} />}
        </MetadataItem>
      )}
      {/* Data Source — hidden when toggled off */}
      {opts.dataSource && (
        <MetadataItem euiTheme={euiTheme}>
          <MetadataLabel>{SOURCE_LABEL}</MetadataLabel>
          {sources?.length ? <SourcesCell sources={sources} /> : <DashValue euiTheme={euiTheme} />}
        </MetadataItem>
      )}
      {/* IP Address — hidden when toggled off */}
      {opts.ipAddress && (
        <MetadataItem euiTheme={euiTheme}>
          <MetadataLabel>{IP_ADDRESS_LABEL}</MetadataLabel>
          {ips?.length ? (
            <IpsCell ips={ips} onIpClick={onIpClick} />
          ) : (
            <DashValue euiTheme={euiTheme} />
          )}
        </MetadataItem>
      )}
      {/* Geolocation — hidden when toggled off */}
      {opts.geolocation && (
        <MetadataItem euiTheme={euiTheme}>
          <MetadataLabel>{GEOLOCATION_LABEL}</MetadataLabel>
          {countryCodes?.length ? (
            <GeoCell countryCodes={countryCodes} />
          ) : (
            <DashValue euiTheme={euiTheme} />
          )}
        </MetadataItem>
      )}
      {/* Asset Criticality — hidden when toggled off */}
      {opts.assetCriticality && (
        <MetadataItem euiTheme={euiTheme}>
          <MetadataLabel>{ASSET_CRITICALITY_LABEL}</MetadataLabel>
          {assetCriticality?.length ? (
            <EuiHealth
              color={getCriticalityColor(assetCriticality[0].level, euiTheme)}
              textSize="xs"
            >
              {formatCriticalityLevel(assetCriticality[0].level)}
            </EuiHealth>
          ) : (
            <DashValue euiTheme={euiTheme} />
          )}
        </MetadataItem>
      )}
    </>
  );
});
SingleEntityMetadataPanel.displayName = 'SingleEntityMetadataPanel';

interface RiskBadgeEntry {
  display: string;
  colors: ReturnType<typeof getRiskScoreColors> | null;
}

/** Formats a risk score with two decimals, e.g. "74.50". */
const formatRiskScore = (score: number): string => (Math.round(score * 100) / 100).toFixed(2);

/** Derives one or two risk badge entries from a raw risk score.
 * Single nodes return one badge. Grouped nodes (min !== max) return two badges —
 * one for the min score and one for the max — each with its own severity color.
 */
const computeRiskBadges = (
  riskScore: EntityNodeViewModel['riskScore'],
  euiTheme: EuiThemeComputed
): RiskBadgeEntry[] => {
  const max = riskScore?.max ?? null;
  const min = riskScore?.min ?? null;

  if (max == null) {
    return [{ display: 'N/A', colors: null }];
  }

  const maxColors = getRiskScoreColors(euiTheme, getRiskLevel(max));

  if (min != null && min !== max) {
    const minColors = getRiskScoreColors(euiTheme, getRiskLevel(min));
    return [
      { display: formatRiskScore(min), colors: minColors },
      { display: formatRiskScore(max), colors: maxColors },
    ];
  }

  return [{ display: formatRiskScore(max), colors: maxColors }];
};

const RISK_SCORE_LABEL = i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskScore', {
  defaultMessage: 'Risk score',
});

const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  Unknown: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.unknown', {
    defaultMessage: 'Unknown',
  }),
  Low: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.low', {
    defaultMessage: 'Low',
  }),
  Moderate: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.moderate', {
    defaultMessage: 'Moderate',
  }),
  High: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.high', {
    defaultMessage: 'High',
  }),
  Critical: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.critical', {
    defaultMessage: 'Critical',
  }),
};

const RISK_SCORE_INCREASED_BY = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.riskScoreChange.increasedBy',
  { defaultMessage: 'Increased by' }
);

const RISK_SCORE_DECREASED_BY = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.riskScoreChange.decreasedBy',
  { defaultMessage: 'Decreased by' }
);

const RISK_SCORE_UNCHANGED = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.riskScoreChange.unchanged',
  { defaultMessage: 'Unchanged' }
);

const getRiskScoreChangeSinceLabel = (since: string): string =>
  i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskScoreChange.since', {
    defaultMessage: 'since {since}',
    values: { since },
  });

/** Risk level badge with a coloured dot, e.g. "● Critical". */
const RiskLevelBadge = memo<{ level: RiskLevel; euiTheme: EuiThemeComputed }>(
  ({ level, euiTheme }) => {
    const { background, text } = getRiskScoreColors(euiTheme, level);
    return (
      <EuiBadge
        data-test-subj={GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID}
        color={background}
        css={css`
          flex-shrink: 0;
          white-space: nowrap;
        `}
      >
        <EuiTextColor
          color={text}
          css={css`
            font-weight: ${euiTheme.font.weight.medium};
          `}
        >
          <EuiIcon
            type="dot"
            size="s"
            color={text}
            aria-hidden={true}
            css={css`
              margin-right: ${euiTheme.size.xs};
            `}
          />
          {RISK_LEVEL_LABELS[level]}
        </EuiTextColor>
      </EuiBadge>
    );
  }
);
RiskLevelBadge.displayName = 'RiskLevelBadge';

/** Risk score change since its first score in the graph's time range, e.g. "↑ 24.0 since Dec 18". */
const RiskScoreChange = memo<{ change: number; since?: string }>(({ change, since }) => {
  // Compare the displayed (rounded) value so a change shown as 0.0 isn't flagged as a rise or drop.
  const delta = Number(change.toFixed(1));
  const sinceLabel = since ? ` ${getRiskScoreChangeSinceLabel(since)}` : '';
  const noWrapCss = css`
    white-space: nowrap;
  `;

  if (delta === 0) {
    return (
      <EuiText
        size="s"
        color="subdued"
        data-test-subj={GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID}
        css={noWrapCss}
      >
        <EuiScreenReaderOnly>
          <span>{RISK_SCORE_UNCHANGED}</span>
        </EuiScreenReaderOnly>
        <span aria-hidden={true}>{'= 0.0'}</span>
        {sinceLabel}
      </EuiText>
    );
  }

  const isIncrease = delta > 0;
  // The arrow is decorative, so screen readers get the direction as text.
  return (
    <EuiText size="s" data-test-subj={GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID} css={noWrapCss}>
      <EuiTextColor
        color={isIncrease ? 'danger' : 'success'}
        data-test-subj={GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID}
      >
        <EuiScreenReaderOnly>
          <span>{isIncrease ? RISK_SCORE_INCREASED_BY : RISK_SCORE_DECREASED_BY}</span>
        </EuiScreenReaderOnly>
        <span aria-hidden={true}>{isIncrease ? '↑' : '↓'}</span>
        {` ${Math.abs(delta).toFixed(1)}`}
      </EuiTextColor>
      <EuiTextColor color="subdued">{sinceLabel}</EuiTextColor>
    </EuiText>
  );
});
RiskScoreChange.displayName = 'RiskScoreChange';

interface SingleEntityRisk {
  score: number;
  level: RiskLevel;
  change?: number;
  changeSince?: string;
}

/**
 * Returns the risk shown in the risk score section of the origin entity or of an origin event's
 * actor, or undefined for any other node and in the non-interactive preview. Actors carry no
 * `isOrigin`; the server sends the risk level or change only for them and the origin.
 */
const getSingleEntityRisk = (
  { count, riskScore, documentsData, interactive }: EntityNodeViewModel,
  isOrigin: boolean
): SingleEntityRisk | undefined => {
  const score = riskScore?.max;
  const entity = documentsData?.[0]?.entity;
  const hasRiskDetails = entity?.riskLevel != null || entity?.riskScoreChange != null;
  if (!interactive || !(isOrigin || hasRiskDetails) || showStackedShape(count) || score == null) {
    return undefined;
  }
  const change = entity?.riskScoreChange;
  const since = entity?.riskScoreChangeSince;
  return {
    score,
    level: entity?.riskLevel ?? getRiskLevel(score),
    change,
    changeSince: change != null && since ? formatRiskScoreChangeSince(since) : undefined,
  };
};

/**
 * "Risk score" section below the header: large score, level badge and change. Without bottom
 * padding when the AI summary panel follows, so the panel's own margin is the only gap.
 */
const RiskScoreSection = memo<{
  risk: SingleEntityRisk;
  isFollowedByAiSummary: boolean;
  euiTheme: EuiThemeComputed;
}>(({ risk: { score, level, change, changeSince }, isFollowedByAiSummary, euiTheme }) => (
  <div
    data-test-subj={GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID}
    css={css`
      padding: ${euiTheme.size.s} ${euiTheme.size.m} ${isFollowedByAiSummary ? 0 : euiTheme.size.m};
      border-top: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
    `}
  >
    <EuiText size="xs" color="subdued">
      {RISK_SCORE_LABEL}
    </EuiText>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <EuiTitle size="m">
          <span data-test-subj={GRAPH_ENTITY_NODE_RISK_SCORE_ID}>{formatRiskScore(score)}</span>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <RiskLevelBadge level={level} euiTheme={euiTheme} />
      </EuiFlexItem>
      {change != null && (
        <EuiFlexItem grow={false}>
          <RiskScoreChange change={change} since={changeSince} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  </div>
));
RiskScoreSection.displayName = 'RiskScoreSection';

/** Returns the display string for a grouped node's entity count badge. */
const getCountDisplay = (count: number | undefined): string =>
  count != null && count > 99 ? '99+' : String(count ?? '');

interface EntityCardHeaderContentProps {
  icon?: string;
  color?: EntityNodeViewModel['color'];
  label?: string;
  tag?: string;
  isGrouped: boolean;
  isOrigin: boolean;
  countDisplay: string;
  riskBadges: RiskBadgeEntry[];
  iconBgColor: string;
  euiTheme: EuiThemeComputed;
}

/** Renders the icon, count badge, entity name/tag, and risk score badge(s) inside the header row. */
const EntityCardHeaderContent: React.FC<EntityCardHeaderContentProps> = ({
  icon,
  color,
  label,
  tag,
  isGrouped,
  isOrigin,
  countDisplay,
  riskBadges,
  iconBgColor,
  euiTheme,
}) => (
  <>
    <IconBox bgColor={iconBgColor}>
      {icon && (
        <EuiIcon
          type={getSpanIcon(icon) ?? icon}
          size="m"
          color={color ?? 'primary'}
          aria-hidden={true}
        />
      )}
    </IconBox>

    {isGrouped && <CountBadge data-test-subj={GRAPH_TAG_COUNT_ID}>{countDisplay}</CountBadge>}

    <EntityInfo data-test-subj={GRAPH_ENTITY_NODE_DETAILS_ID}>
      {isGrouped ? (
        <EuiText size="xs">
          <EuiTextTruncate
            text={label || ENTITY_LABEL_PLACEHOLDER}
            truncation="end"
            css={css`
              font-weight: ${euiTheme.font.weight.bold};
              line-height: ${euiTheme.size.l};
            `}
          >
            {(truncated) => truncated}
          </EuiTextTruncate>
        </EuiText>
      ) : (
        <>
          <EuiText size={isOrigin ? 's' : 'xs'} data-test-subj={GRAPH_ENTITY_NODE_LABEL_ID}>
            <EuiTextTruncate
              text={label || ENTITY_LABEL_PLACEHOLDER}
              truncation="end"
              css={css`
                font-weight: ${euiTheme.font.weight.bold};
                line-height: ${euiTheme.size.l};
              `}
            >
              {(truncated) => truncated}
            </EuiTextTruncate>
          </EuiText>
          {tag && (
            <EuiText size="xs" color="subdued">
              <p
                data-test-subj={GRAPH_TAG_TEXT_ID}
                css={css`
                  overflow: hidden;
                  text-overflow: ellipsis;
                  white-space: nowrap;
                  margin: 0;
                `}
              >
                {tag}
              </p>
            </EuiText>
          )}
        </>
      )}
    </EntityInfo>

    {/* Right: risk score badge(s) — min+max for grouped nodes, N/A for unscored ones */}
    {riskBadges.length > 0 && (
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="xs" responsive={false} alignItems="center" wrap={false}>
          {riskBadges.map((badge, idx) => (
            <>
              {idx > 0 && (
                <EuiFlexItem key={`sep-${idx}`} grow={false}>
                  <EuiText size="xs" color="subdued">
                    {'-'}
                  </EuiText>
                </EuiFlexItem>
              )}
              <EuiFlexItem key={idx} grow={false}>
                <EuiBadge
                  data-test-subj={GRAPH_ENTITY_NODE_RISK_BADGE_ID}
                  color={badge.colors?.background ?? euiTheme.colors.backgroundBaseSubdued}
                  css={css`
                    flex-shrink: 0;
                    white-space: nowrap;
                  `}
                >
                  <EuiText
                    size="xs"
                    css={css`
                      font-weight: ${euiTheme.font.weight.semiBold};
                      color: ${badge.colors?.text ?? euiTheme.colors.textSubdued};
                    `}
                  >
                    {badge.display}
                  </EuiText>
                </EuiBadge>
              </EuiFlexItem>
            </>
          ))}
        </EuiFlexGroup>
      </EuiFlexItem>
    )}
  </>
);

interface ToolbarButtonRowProps {
  items: NodeToolbarItem[];
  isHovered: boolean;
  onMouseEnter: () => void;
  onMouseLeave: (e: React.MouseEvent) => void;
  /** Applied via the `style` prop — use for runtime-computed values (e.g. zoom scale). */
  style?: React.CSSProperties;
  /** Additional Emotion CSS merged into the wrapper div (e.g. absolute positioning for grouped nodes). */
  extraCss?: ReturnType<typeof css>;
}

/** Shared toolbar button row used by both single and grouped entity nodes. */
const ToolbarButtonRow: React.FC<ToolbarButtonRowProps> = ({
  items,
  isHovered,
  onMouseEnter,
  onMouseLeave,
  style,
  extraCss,
}) => {
  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={style}
      css={[
        css`
          display: flex;
          align-items: center;
          gap: 2px;
          opacity: ${isHovered ? 1 : 0};
          pointer-events: ${isHovered ? 'auto' : 'none'};
          transition: opacity 150ms ease;
          /* Show toolbar when any child receives keyboard focus */
          &:focus-within {
            opacity: 1;
            pointer-events: auto;
          }
        `,
        extraCss,
      ]}
    >
      {items.map((item, idx) => (
        <EuiToolTip
          key={idx}
          content={item.toolTipText ?? item.label}
          data-test-subj={item.toolTipTestSubj}
          disableScreenReaderOutput={!item.toolTipText}
        >
          <EuiButtonIcon
            data-test-subj={item.testSubject}
            iconType={item.iconType}
            iconSize="m"
            color="text"
            size="s"
            aria-label={item.label}
            disabled={item.disabled}
            onClick={item.onClick}
          />
        </EuiToolTip>
      ))}
    </div>
  );
};

/**
 * Horizontal card node rendered for every entity node. Always renders the full
 * card with header and metadata panel.
 */
export const EntityCardNode = memo<NodeProps>((props: NodeProps) => {
  const {
    color,
    icon,
    label,
    tag,
    count,
    ips,
    countryCodes,
    riskScore,
    assetCriticality,
    documentsData,
    interactive,
    expandButtonClick,
    toolbarItemsFn,
    nodeClick,
    ipClickHandler,
  } = props.data as EntityNodeViewModel;
  const isOrigin = Boolean((props.data as Record<string, unknown>).isOrigin);

  const { euiTheme } = useEuiTheme();
  const shadow = useEuiShadow('m');
  const globalOpts = useGraphDisplayOptions();
  // Hover state for toolbar visibility.
  // A generous hide-delay keeps the toolbar alive while the mouse travels from
  // the card into the toolbar, which lives in a separate DOM subtree (portal).
  const [isHovered, setIsHovered] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToolbar = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setIsHovered(true);
  }, []);
  const hideToolbar = useCallback(() => {
    hideTimerRef.current = setTimeout(() => setIsHovered(false), 300);
  }, []);
  // When the cursor leaves the toolbar portal div, only start the hide timer if
  // it is NOT moving into the NodeContainer — otherwise cursor approaching from
  // the top would instantly trigger a mouseLeave as it passed through the
  // overlap zone between the portal and NodeContainer's top edge.
  const handleToolbarMouseLeave = useCallback(
    (e: React.MouseEvent) => {
      if (containerRef.current?.contains(e.relatedTarget as Node)) return;
      hideToolbar();
    },
    [hideToolbar]
  );

  // No useMemo: toolbarItemsFn reads filter-active state imperatively at call time.
  // The node only re-renders (and this runs) when nodes = useMemo in GraphInvestigation
  // recomputes — on graph-data or filter changes via the searchFilters dep.
  const toolbarItems: NodeToolbarItem[] = toolbarItemsFn ? toolbarItemsFn(props) : [];

  const isGrouped = showStackedShape(count);
  const countDisplay = getCountDisplay(count);

  // Risk score: one badge for single nodes, two badges (min + max) for grouped nodes.
  const riskBadges = computeRiskBadges(riskScore, euiTheme);

  const singleEntityRisk = getSingleEntityRisk(props.data as EntityNodeViewModel, isOrigin);
  const cardWidth = getEntityNodeWidth(props.data as EntityNodeViewModel);

  // Sub type: taken from the first document's entity (only meaningful for single nodes).
  const subType = documentsData?.[0]?.entity?.sub_type ?? undefined;

  // Sources: aggregate from all documentsData entries (grouped nodes have many), deduped.
  const entitySources = useMemo<string[] | undefined>(() => {
    if (!documentsData?.length) return undefined;
    const seen = new Set<string>();
    const all: string[] = [];
    for (const doc of documentsData) {
      for (const src of doc?.entity?.sources ?? []) {
        if (!seen.has(src)) {
          seen.add(src);
          all.push(src);
        }
      }
    }
    return all.length ? all : undefined;
  }, [documentsData]);

  return (
    <NodeContainer
      ref={containerRef}
      data-test-subj={GRAPH_ENTITY_NODE_ID}
      onMouseEnter={showToolbar}
      onMouseLeave={hideToolbar}
      css={css`
        width: ${cardWidth}px;
      `}
    >
      {/* The entity card is shorter than the full NODE_HEIGHT reservation.
          justify-content: center vertically centres the card in the container
          so top: 50% on the handles lands at the card's true visual centre —
          the same dagreNode.y where relationship/event nodes are placed. */}
      <NodeShapeContainer
        css={css`
          width: ${cardWidth}px;
          display: flex;
          flex-direction: column;
          justify-content: center;
        `}
      >
        {/* Relative wrapper — stacked cards peek from the bottom of EntityCardWrapper */}
        <div
          css={css`
            position: relative;
          `}
        >
          {/* Toolbar: anchored to the card's own top edge via position:absolute +
              bottom:100% on this relative wrapper. The offset clears the origin
              highlight ring (inset -size.s) plus a size.xs gap, and is applied to
              every node so the toolbar position never shifts.  This avoids
              using ReactFlow's NodeToolbar portal (which positions relative to
              the full 240px NodeShapeContainer, not the card). */}
          {interactive && (toolbarItems.length > 0 || !isGrouped) && (
            <ToolbarButtonRow
              items={toolbarItems}
              isHovered={isHovered}
              onMouseEnter={showToolbar}
              onMouseLeave={handleToolbarMouseLeave}
              extraCss={css`
                position: absolute;
                bottom: calc(100% + ${euiTheme.size.s} + ${euiTheme.size.xs});
                left: 50%;
                transform: translateX(-50%);
                z-index: ${euiTheme.levels.content};
              `}
            />
          )}
          <EntityCardWrapper euiTheme={euiTheme} cardWidth={cardWidth} shadow={shadow}>
            {/* Header row: icon | [count] | name/tag | risk badge */}
            <EntityCardHeader>
              <EntityCardHeaderContent
                icon={icon}
                color={color}
                label={label}
                tag={tag}
                isGrouped={isGrouped}
                isOrigin={isOrigin}
                countDisplay={countDisplay}
                riskBadges={singleEntityRisk ? [] : riskBadges}
                iconBgColor={euiTheme.colors.backgroundBaseSubdued}
                euiTheme={euiTheme}
              />
            </EntityCardHeader>

            {singleEntityRisk && (
              <RiskScoreSection
                risk={singleEntityRisk}
                isFollowedByAiSummary={
                  getDisplayedAiSummary({ interactive, count, documentsData }) != null
                }
                euiTheme={euiTheme}
              />
            )}

            {/* AI summary panel — same visibility rules as the metadata panel */}
            <EntityCardAiSummary
              node={{ interactive, count, documentsData }}
              toolbarItems={toolbarItems}
            />

            {/* Metadata panel — hidden in preview (non-interactive) mode and for grouped nodes */}
            {interactive && !isGrouped && (
              <GraphDisplayOptionsContext.Provider value={globalOpts}>
                <EntityCardMetadata
                  data-test-subj={GRAPH_ENTITY_NODE_LAYERS_PANEL_ID}
                  euiTheme={euiTheme}
                >
                  <SingleEntityMetadataPanel
                    ips={ips}
                    countryCodes={countryCodes}
                    sources={entitySources}
                    subType={subType}
                    assetCriticality={assetCriticality}
                    euiTheme={euiTheme}
                    onIpClick={
                      ipClickHandler as
                        | ((e: React.MouseEvent<HTMLButtonElement>) => void)
                        | undefined
                    }
                  />
                </EntityCardMetadata>
              </GraphDisplayOptionsContext.Provider>
            )}
          </EntityCardWrapper>

          {/* Origin highlight — solid blue ring with a gap outside the card edge,
              placed as a sibling of EntityCardWrapper so overflow:hidden doesn't clip it */}
          {isOrigin && globalOpts.highlightOrigin && (
            <div
              aria-hidden="true"
              css={css`
                position: absolute;
                inset: -${euiTheme.size.s};
                border-radius: calc(${NODE_BORDER_RADIUS}px + ${euiTheme.size.s});
                border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.primary};
                pointer-events: none;
              `}
            />
          )}

          {/* Single stacked card peeking from the bottom edge — always shown for grouped nodes */}
          {showStackedShape(count) && (
            <StackedCard
              data-test-subj={GRAPH_STACKED_SHAPE_ID}
              euiTheme={euiTheme}
              bgColor={euiTheme.colors.backgroundBasePlain}
              bottomOffset={8}
              scale={0.95}
              cardWidth={cardWidth}
            />
          )}

          {interactive && (
            <>
              {/* Cover only the header row so the button does not steal mouse events
                  from the metadata panel (which has its own interactive elements) or
                  from nodes that are vertically adjacent to the expanded card body.
                  Positioned inside the card wrapper div (position: relative) so y=0
                  refers to the card top, not the NodeShapeContainer top. */}
              <NodeButton
                width={cardWidth}
                height={ENTITY_CARD_HEADER_HEIGHT}
                onClick={(e) => nodeClick?.(e, props)}
              />
              {/* Only for consumers without a toolbar: a wired toolbar with no items means the
                   node has no actions (e.g. Unknown targets). */}
              {!toolbarItemsFn && (
                <NodeExpandButton
                  color={color}
                  onClick={(e, unToggleCallback) => expandButtonClick?.(e, props, unToggleCallback)}
                  x={`${cardWidth - NodeExpandButton.ExpandButtonSize}px`}
                  y={`${(ENTITY_CARD_HEADER_HEIGHT - NodeExpandButton.ExpandButtonSize) / 2}px`}
                />
              )}
            </>
          )}
        </div>

        {/* Handles sit at top: 50% of NodeShapeContainer. Because the container
            grows to the card's content height, top: 50% lands at the card's
            visual centre = dagreNode.y, the same point where relationship/event
            nodes are positioned by the layout algorithm. */}
        <Handle
          type="target"
          isConnectable={false}
          position={Position.Left}
          id="in"
          style={HandleStyleOverride}
        />
        <Handle
          type="source"
          isConnectable={false}
          position={Position.Right}
          id="out"
          style={HandleStyleOverride}
        />
      </NodeShapeContainer>
    </NodeContainer>
  );
});

EntityCardNode.displayName = 'EntityCardNode';
