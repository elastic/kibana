/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import moment from 'moment';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiText,
  EuiTextTruncate,
  EuiToolTip,
  transparentize,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { HandleStyleOverride } from '@kbn/cloud-security-posture-graph/src/components/node/styles';
import {
  EntityCardMetadata,
  SingleEntityMetadataPanel,
} from '@kbn/cloud-security-posture-graph/src/components/node/entity_card_node';
import {
  DEFAULT_GRAPH_DISPLAY_OPTIONS,
  GraphDisplayOptionsContext,
  type GraphDisplayOptions,
} from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import { RiskScoreLevel } from '../../components/severity/common';
import { EntityIconByType } from '../../components/entity_store/entity_icon_by_type';
import { getCriticalityLevelColor } from '../../components/asset_criticality/asset_criticality_badge';
import { CRITICALITY_LEVEL_TITLE } from '../../components/asset_criticality/translations';
import type { EntityType } from '../../../../common/entity_analytics/types';
import { ChangeIndicator, getRiskLevelColor } from '../overview/overview_parts';
import type { RiskContribution, SpotlightEntity } from './landscape_data';
import type { AlertRuleGroup, AlertSeverity } from './use_entity_alert_groups';

export const HERO_WIDTH = 400;
export const CARD_WIDTH = 300;
const RADIUS = 12;

const TYPE_LABEL: Record<string, string> = { user: 'User', host: 'Host', service: 'Service' };

export const useCardCss = () => {
  const { euiTheme } = useEuiTheme();
  return css`
    position: relative;
    background: ${euiTheme.colors.backgroundBasePlain};
    border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
    border-radius: ${RADIUS}px;
    overflow: hidden;
  `;
};

export const IconBox: React.FC<{ children: React.ReactNode; color?: string; size?: number }> = ({
  children,
  color,
  size = 40,
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      css={css`
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: ${size}px;
        height: ${size}px;
        border-radius: ${RADIUS}px;
        background: ${color ?? euiTheme.colors.backgroundBaseSubdued};
      `}
    >
      {children}
    </div>
  );
};

export const Handles: React.FC<{ source?: boolean }> = ({ source }) => (
  <>
    <Handle
      type="target"
      position={Position.Left}
      id="in"
      isConnectable={false}
      style={HandleStyleOverride}
    />
    {source && (
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        isConnectable={false}
        style={HandleStyleOverride}
      />
    )}
  </>
);

// ---------- The spotlighted entity ----------

export interface HeroNodeData extends Record<string, unknown> {
  entity: SpotlightEntity;
  reasons: string[];
  contributions: RiskContribution[];
  summary: string;
  isSummaryLoading: boolean;
  isPinned: boolean;
  isReviewed: boolean;
  onOpen: () => void;
  onInvestigate: () => void;
  /** Replaces the filled "Investigate" (in Timeline) button. v.1 has "Investigate activity". */
  investigateButton?: { label: string; iconType: string; fill: boolean; onClick: () => void };
  onTogglePin: () => void;
  /** v.1 has the pin among the node's hover actions instead of on the card. */
  hidePinButton?: boolean;
  onToggleReviewed: () => void;
  /** Draw the card flat, without the shadow under it. */
  hideShadow?: boolean;
  /** Name only the entity's type under its name, without its data sources. */
  hideSources?: boolean;
  /** What the score is called; "Resolved group risk" or "Risk score" unless given. */
  riskLabel?: string;
  /**
   * Replaces the facts under the summary (asset criticality, watchlists, first and last seen)
   * with the metadata of the Graph's entity cards, all of it, in their layout.
   */
  metadata?: HeroMetadata;
}

export interface HeroMetadata {
  subType?: string;
  sources?: string[];
  ips?: string[];
  countryCodes?: string[];
  assetCriticality?: Array<{ level: string; count: number }>;
  watchlists?: string[];
}

/** The spotlighted entity's card shows every entity layer, whatever the Layers panel has on. */
const ALL_ENTITY_LAYERS: GraphDisplayOptions = {
  ...DEFAULT_GRAPH_DISPLAY_OPTIONS,
  entity: { ...DEFAULT_GRAPH_DISPLAY_OPTIONS.entity, watchlists: true },
};

const Section: React.FC<{ children: React.ReactNode; padding?: string }> = ({
  children,
  padding,
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      css={css`
        padding: ${padding ?? `${euiTheme.size.m} ${euiTheme.size.base}`};
        border-top: ${euiTheme.border.thin};
      `}
    >
      {children}
    </div>
  );
};

const MetaItem: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div css={{ minWidth: 0 }}>
    <EuiText size="xs" color="subdued">
      {label}
    </EuiText>
    <EuiText size="xs" css={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden' }}>
      {children}
    </EuiText>
  </div>
);

export const HeroNode = memo(({ data }: NodeProps) => {
  const {
    entity,
    reasons,
    contributions,
    summary,
    isSummaryLoading,
    isPinned,
    isReviewed,
    onOpen,
    onInvestigate,
    investigateButton,
    onTogglePin,
    hidePinButton,
    onToggleReviewed,
    hideShadow,
    hideSources,
    riskLabel,
    metadata,
  } = data as HeroNodeData;
  const { euiTheme } = useEuiTheme();
  const shadow = useEuiShadow('m');
  const cardCss = useCardCss();
  const levelColor = getRiskLevelColor(euiTheme, entity.level);
  const total = contributions.reduce((sum, { value }) => sum + value, 0) || 1;
  const shades = [1, 0.55, 0.28];
  const resolved = entity.records.length > 1;
  const tag = [TYPE_LABEL[entity.type], hideSources ? '' : entity.sources.join(', ')]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightHero"
      role="button"
      tabIndex={0}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest('button, a')) onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) onOpen();
      }}
      css={[
        cardCss,
        css`
          width: ${HERO_WIDTH}px;
          cursor: pointer;
          ${hideShadow ? '' : shadow};
          &:hover .eaSpotlightHero__pin,
          &:focus-within .eaSpotlightHero__pin {
            opacity: 1;
          }
        `,
      ]}
    >
      <EuiFlexGroup
        gutterSize="m"
        alignItems="center"
        responsive={false}
        css={{ padding: `${euiTheme.size.base} ${euiTheme.size.m} ${euiTheme.size.m} ${euiTheme.size.base}` }}
      >
        <IconBox size={48}>
          <EuiIcon type={EntityIconByType[entity.type as EntityType]} size="l" color="primary" />
        </IconBox>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiText css={{ fontSize: 18, lineHeight: '24px', fontWeight: euiTheme.font.weight.bold }}>
            <EuiTextTruncate text={entity.name} />
          </EuiText>
          <EuiText size="xs" color="subdued">
            <EuiTextTruncate text={tag} />
          </EuiText>
        </EuiFlexItem>
        {!hidePinButton && (
          <EuiToolTip content={isPinned ? 'Unpin from side menu' : 'Pin to side menu'}>
            <EuiButtonIcon
              className="eaSpotlightHero__pin"
              css={{ opacity: isPinned ? 1 : 0 }}
              iconType={isPinned ? 'pinFilled' : 'pin'}
              color={isPinned ? 'primary' : 'text'}
              aria-pressed={isPinned}
              aria-label={isPinned ? 'Unpin from side menu' : 'Pin to side menu'}
              onClick={onTogglePin}
            />
          </EuiToolTip>
        )}
      </EuiFlexGroup>

      {(isReviewed || reasons.length > 0) && (
        <EuiFlexGroup
          gutterSize="xs"
          wrap
          responsive={false}
          css={{ padding: `0 ${euiTheme.size.base} ${euiTheme.size.m}` }}
        >
          {isReviewed && (
            <EuiBadge color="success" iconType="check">
              {'Reviewed'}
            </EuiBadge>
          )}
          {reasons.map((reason) => (
            <EuiBadge key={reason} color="hollow">
              {reason}
            </EuiBadge>
          ))}
        </EuiFlexGroup>
      )}

      <Section>
        <EuiText size="xs" color="subdued">
          {riskLabel ?? (resolved ? 'Resolved group risk' : 'Risk score')}
        </EuiText>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <span
            css={{
              fontSize: 32,
              lineHeight: '40px',
              fontWeight: euiTheme.font.weight.bold,
              color: euiTheme.colors.textHeading,
            }}
          >
            {entity.level === 'Unknown' ? '—' : entity.risk.toFixed(2)}
          </span>
          <RiskScoreLevel severity={entity.level} />
          {Math.abs(entity.delta24h) >= 0.05 && (
            <EuiText size="xs" color="subdued">
              <ChangeIndicator value={entity.delta24h} title="Since yesterday" decimals={1} />
              {' in 24h'}
            </EuiText>
          )}
        </EuiFlexGroup>
        {contributions.length > 0 && (
          <>
            <div
              aria-label="Risk contributions"
              css={{
                display: 'flex',
                gap: 2,
                height: 6,
                borderRadius: 3,
                overflow: 'hidden',
                marginTop: euiTheme.size.s,
              }}
            >
              {contributions.map(({ id, label, value }, i) => (
                <EuiToolTip
                  key={id}
                  content={`${label}: ${value.toFixed(1)}`}
                  anchorProps={{ style: { display: 'block', flex: `${value / total} 1 0`, minWidth: 4 } }}
                >
                  <span
                    css={{
                      display: 'block',
                      height: 6,
                      background: transparentize(levelColor, shades[i]),
                    }}
                  />
                </EuiToolTip>
              ))}
            </div>
            <EuiFlexGroup gutterSize="m" wrap responsive={false} css={{ marginTop: euiTheme.size.s }}>
              {contributions.map(({ id, label, value }, i) => (
                <EuiText key={id} size="xs" color="subdued" css={{ fontSize: 11 }}>
                  <span
                    css={{
                      display: 'inline-block',
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      marginRight: 5,
                      background: transparentize(levelColor, shades[i]),
                    }}
                  />
                  {`${label} `}
                  <strong css={{ color: euiTheme.colors.textHeading }}>
                    {id === 'alerts' ? value.toFixed(1) : `+${value.toFixed(1)}`}
                  </strong>
                </EuiText>
              ))}
            </EuiFlexGroup>
          </>
        )}
      </Section>

      <div
        aria-label="AI summary"
        css={{
          margin: `0 ${euiTheme.size.base} ${euiTheme.size.m}`,
          padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
          borderRadius: euiTheme.border.radius.medium,
          background: euiTheme.colors.backgroundBaseAssistance,
          border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseAssistance}`,
        }}
      >
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiIcon type="sparkles" size="s" color={euiTheme.colors.textAssistance} />
          <EuiText size="xs" css={{ color: euiTheme.colors.textAssistance, fontWeight: 600 }}>
            {'AI summary'}
          </EuiText>
        </EuiFlexGroup>
        {isSummaryLoading ? (
          <EuiLoadingSpinner size="s" css={{ marginTop: euiTheme.size.xs }} />
        ) : (
          <EuiText size="xs" css={{ marginTop: euiTheme.size.xs, lineHeight: '18px' }}>
            {summary}
          </EuiText>
        )}
      </div>

      {metadata ? (
        <GraphDisplayOptionsContext.Provider value={ALL_ENTITY_LAYERS}>
          <EntityCardMetadata
            euiTheme={euiTheme}
            data-test-subj="eaSpotlightHeroMetadata"
            // The cells start where the rest of the card's content does.
            css={{
              borderTop: euiTheme.border.thin,
              '& > div': { paddingInline: euiTheme.size.base },
            }}
          >
            <SingleEntityMetadataPanel {...metadata} euiTheme={euiTheme} />
          </EntityCardMetadata>
        </GraphDisplayOptionsContext.Provider>
      ) : (
      <Section>
        <div css={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: euiTheme.size.s }}>
          <MetaItem label="Asset criticality">
            {entity.criticality === 'unassigned' ? (
              <EuiText size="xs" color="subdued">
                {'Unassigned'}
              </EuiText>
            ) : (
              <EuiHealth color={getCriticalityLevelColor(euiTheme, entity.criticality)} textSize="xs">
                {CRITICALITY_LEVEL_TITLE[entity.criticality]}
              </EuiHealth>
            )}
          </MetaItem>
          <MetaItem label="Watchlists">
            {entity.watchlists.length ? (
              entity.watchlists.join(', ')
            ) : (
              <EuiText size="xs" color="subdued">
                {'None'}
              </EuiText>
            )}
          </MetaItem>
          <MetaItem label="First seen">{moment(entity.firstSeen).fromNow()}</MetaItem>
          <MetaItem label="Last seen">{moment(entity.lastSeen).fromNow()}</MetaItem>
        </div>
      </Section>
      )}

      <Section>
        <div css={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: euiTheme.size.s }}>
          <EuiButton
            size="s"
            color={isReviewed ? 'success' : 'text'}
            iconType={isReviewed ? 'checkCircleFill' : 'checkCircle'}
            aria-pressed={isReviewed}
            onClick={onToggleReviewed}
            data-test-subj="eaSpotlightReview"
          >
            {isReviewed ? 'Reviewed' : 'Mark as reviewed'}
          </EuiButton>
          <EuiButton
            size="s"
            fill={investigateButton?.fill ?? true}
            iconType={investigateButton?.iconType ?? 'timeline'}
            onClick={investigateButton?.onClick ?? onInvestigate}
            data-test-subj="eaSpotlightInvestigate"
          >
            {investigateButton?.label ?? 'Investigate'}
          </EuiButton>
        </div>
      </Section>
      <Handles source />
    </div>
  );
});
HeroNode.displayName = 'HeroNode';

// ---------- Alerts of the spotlighted entity ----------

export interface AlertsNodeData extends Record<string, unknown> {
  total: number;
  groups: AlertRuleGroup[];
  href: string;
  onClick: (event: React.MouseEvent) => void;
}

export const SEVERITY_COLOR: Record<AlertSeverity, 'danger' | 'risk' | 'warning' | 'neutral'> = {
  critical: 'danger',
  high: 'risk',
  medium: 'warning',
  low: 'neutral',
};

export const ALERT_ROWS = 3;

export const AlertsNode = memo(({ data }: NodeProps) => {
  const { total, groups, href, onClick } = data as AlertsNodeData;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  const worst = groups[0]?.severity ?? 'low';
  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightAlerts"
      css={[cardCss, css({ width: CARD_WIDTH })]}
    >
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        css={{ height: 60, padding: `0 ${euiTheme.size.m}` }}
      >
        <IconBox
          color={transparentize(euiTheme.colors.severity[SEVERITY_COLOR[worst]], 0.16)}
        >
          <EuiIcon type="warning" color={euiTheme.colors.severity[SEVERITY_COLOR[worst]]} />
        </IconBox>
        <EuiFlexItem>
          <EuiText size="xs" css={{ fontWeight: euiTheme.font.weight.bold }}>
            {'Alerts'}
          </EuiText>
        </EuiFlexItem>
        <EuiBadge color="hollow">{total}</EuiBadge>
      </EuiFlexGroup>
      <div
        css={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: `0 ${euiTheme.size.m} ${euiTheme.size.s}`,
        }}
      >
        {groups.slice(0, ALERT_ROWS).map((group) => (
          <EuiFlexGroup key={group.name} gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem css={{ minWidth: 0 }}>
              <EuiToolTip content={`${group.severity} severity`}>
                <EuiHealth color={euiTheme.colors.severity[SEVERITY_COLOR[group.severity]]} textSize="xs">
                  <EuiTextTruncate text={group.name} width={210} />
                </EuiHealth>
              </EuiToolTip>
            </EuiFlexItem>
            <EuiText size="xs" color="subdued">
              {group.count}
            </EuiText>
          </EuiFlexGroup>
        ))}
      </div>
      <div css={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}`, borderTop: euiTheme.border.thin }}>
        <EuiText size="xs">
          <EuiLink href={href} onClick={onClick} data-test-subj="eaSpotlightViewAlerts">
            {total === 1 ? 'View alert' : `View all ${total} alerts`}
          </EuiLink>
        </EuiText>
      </div>
      <Handles />
    </div>
  );
});
AlertsNode.displayName = 'AlertsNode';

// ---------- Column titles ----------

export const ColumnLabelNode = memo(({ data }: NodeProps) => (
  <EuiText size="xs" color="subdued" css={{ width: CARD_WIDTH }}>
    {(data as { label: string }).label}
  </EuiText>
));
ColumnLabelNode.displayName = 'ColumnLabelNode';
