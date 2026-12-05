/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import moment from 'moment';
import type { NodeProps } from '@xyflow/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiTextTruncate,
  EuiToolTip,
  transparentize,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { DistributionBar } from '@kbn/security-solution-distribution-bar';
import { AlertZeroIcon } from '@kbn/security-solution-navigation';
import { useGraphDisplayOptions } from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import {
  CARD_WIDTH,
  Handles,
  HeroNode,
  IconBox,
  SEVERITY_COLOR,
  useCardCss,
  type AlertsNodeData,
  type HeroNodeData,
} from '../../../pages/risk_landscape/spotlight_nodes';
import type { AlertSeverity } from '../../../pages/risk_landscape/use_entity_alert_groups';
import type { SpotlightAttack } from './attacks_data';
import { NodeHoverToolbar, type NodeToolbarAction } from './node_toolbar';

/** The corner radius of the spotlight's cards. */
const HERO_RADIUS = 12;
/** As tall as the Graph's entity card with its layers off: a row of 60px and its borders. */
export const ALERT_ITEM_HEIGHT = 62;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// ---------- The spotlighted entity, with the Graph's hover actions ----------

export type HeroNodeV1Data = HeroNodeData & { toolbarItems: NodeToolbarAction[] };

/** The spotlighted entity is where the graph starts: the Graph's ring for "Highlight starting point". */
const StartingPointRing: React.FC = () => {
  const { euiTheme } = useEuiTheme();
  const { highlightOrigin } = useGraphDisplayOptions();
  return highlightOrigin ? (
    <div
      aria-hidden="true"
      data-test-subj="eaSpotlightStartingPoint"
      css={{
        position: 'absolute',
        inset: `-${euiTheme.size.s}`,
        borderRadius: `calc(${HERO_RADIUS}px + ${euiTheme.size.s})`,
        border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.primary}`,
        pointerEvents: 'none',
      }}
    />
  ) : null;
};

export const HeroNodeV1 = memo((props: NodeProps) => (
  <NodeHoverToolbar items={(props.data as HeroNodeV1Data).toolbarItems}>
    <HeroNode {...props} />
    <StartingPointRing />
  </NodeHoverToolbar>
));
HeroNodeV1.displayName = 'HeroNodeV1';

// ---------- Group cards: alerts, attacks and investigations ----------

/** The same as the bars of the Overview's Watchlists and Asset criticality. */
const DISTRIBUTION_BAR_WIDTH = 144;

const SEVERITIES: AlertSeverity[] = ['critical', 'high', 'medium', 'low'];
const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** A group card is its header alone: what it groups and how many, with a summary on the right. */
const GroupHeader: React.FC<{
  icon: IconType;
  color: string;
  label: string;
  children?: React.ReactNode;
}> = ({ icon, color, label, children }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      css={{ height: 60, padding: `0 ${euiTheme.size.m}` }}
    >
      <IconBox color={transparentize(color, 0.16)}>
        <EuiIcon type={icon} color={color} aria-hidden />
      </IconBox>
      <EuiFlexItem>
        <EuiText size="xs" css={{ fontWeight: euiTheme.font.weight.bold, whiteSpace: 'nowrap' }}>
          {label}
        </EuiText>
      </EuiFlexItem>
      {children}
    </EuiFlexGroup>
  );
};

/**
 * Alerts by severity in the distribution bar of the Overview's Watchlists and Asset criticality,
 * in the severity colours. Hovering a part shows its count and severity.
 */
const SeverityDistributionBar: React.FC<{ counts: Partial<Record<AlertSeverity, number>> }> = ({
  counts,
}) => {
  const { euiTheme } = useEuiTheme();
  const stats = useMemo(
    () =>
      SEVERITIES.map((severity) => ({
        key: severity,
        label: SEVERITY_LABEL[severity],
        color: euiTheme.colors.severity[SEVERITY_COLOR[severity]],
        count: counts[severity] ?? 0,
      })).filter(({ count }) => count > 0),
    [counts, euiTheme]
  );
  return (
    <div
      css={{
        flex: `0 0 ${DISTRIBUTION_BAR_WIDTH}px`,
        // Only the bar's parts react to the pointer, not the space their labels show up in.
        '[data-test-subj^="eaSpotlightAlertSeverities__"] > div': { pointerEvents: 'none' },
      }}
    >
      <DistributionBar stats={stats} hideLastTooltip data-test-subj="eaSpotlightAlertSeverities" />
    </div>
  );
};

export type AlertsNodeV1Data = AlertsNodeData & {
  toolbarItems: NodeToolbarAction[];
  /** How many of the alerts have each severity. */
  severityCounts: Partial<Record<AlertSeverity, number>>;
};

/**
 * The entity's alerts: how many, and how severe. Hover actions expand them into single alerts.
 */
export const AlertsNodeV1 = memo(({ data }: NodeProps) => {
  const { total, groups, severityCounts, toolbarItems } = data as AlertsNodeV1Data;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  const worst = groups[0]?.severity ?? 'low';
  return (
    <NodeHoverToolbar items={toolbarItems}>
      <div
        className="nodrag nopan"
        data-test-subj="eaSpotlightAlerts"
        // The labels of the bar's parts show up over the card's edge.
        css={[cardCss, css({ width: CARD_WIDTH, overflow: 'visible' })]}
      >
        <GroupHeader
          icon="warning"
          color={euiTheme.colors.severity[SEVERITY_COLOR[worst]]}
          label={plural(total, 'Alert', 'Alerts')}
        >
          <SeverityDistributionBar counts={severityCounts} />
        </GroupHeader>
        <Handles source />
      </div>
    </NodeHoverToolbar>
  );
});
AlertsNodeV1.displayName = 'AlertsNodeV1';

export interface AttacksNodeData extends Record<string, unknown> {
  attacks: SpotlightAttack[];
}

/** The attacks the entity is part of: how many. */
export const AttacksNode = memo(({ data }: NodeProps) => {
  const { attacks } = data as AttacksNodeData;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightAttacks"
      css={[cardCss, css({ width: CARD_WIDTH })]}
    >
      <GroupHeader
        icon="bolt"
        color={euiTheme.colors.severity.danger}
        label={plural(attacks.length, 'Attack', 'Attacks')}
      />
      <Handles />
    </div>
  );
});
AttacksNode.displayName = 'AttacksNode';

export interface InvestigationsNodeData extends Record<string, unknown> {
  count: number;
}

/** The AlertZero investigations the entity is part of: how many, and nothing else yet. */
export const InvestigationsNode = memo(({ data }: NodeProps) => {
  const { count } = data as InvestigationsNodeData;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightInvestigations"
      css={[cardCss, css({ width: CARD_WIDTH })]}
    >
      <GroupHeader
        icon={AlertZeroIcon}
        color={euiTheme.colors.severity.danger}
        label={plural(count, 'Investigation', 'Investigations')}
      />
      <Handles />
    </div>
  );
});
InvestigationsNode.displayName = 'InvestigationsNode';

// ---------- One alert, when the alerts are expanded ----------

export interface AlertItemNodeData extends Record<string, unknown> {
  rule: string;
  severity: AlertSeverity;
  timestamp?: string;
  onOpen: () => void;
}

/**
 * One alert, laid out as the Graph's entity card: the icon of the Alerts card, always red, the
 * alert's rule as the entity's name, "Alert" and when it happened as its type, and a dot of the
 * alert's severity where the risk score goes: the dot alone tells the severity. Hover and focus as the entity card; a click opens the alert.
 */
export const AlertItemNode = memo(({ data }: NodeProps) => {
  const { rule, severity, timestamp, onOpen } = data as AlertItemNodeData;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  const color = euiTheme.colors.severity[SEVERITY_COLOR[severity]];
  const severityLabel = `${SEVERITY_LABEL[severity]} severity`;
  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightAlertItem"
      role="button"
      tabIndex={0}
      aria-label={`${rule}, ${severityLabel}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onOpen();
      }}
      css={[
        cardCss,
        css`
          display: flex;
          align-items: center;
          gap: ${euiTheme.size.s};
          box-sizing: border-box;
          width: ${CARD_WIDTH}px;
          height: ${ALERT_ITEM_HEIGHT}px;
          padding: 0 ${euiTheme.size.m};
          cursor: pointer;
          transition: border-color 0.2s ease, border-style 0.2s ease;
          &:hover,
          &:focus-visible {
            border-color: ${euiTheme.colors.primary};
            border-style: dashed;
          }
        `,
      ]}
    >
      <IconBox color={transparentize(euiTheme.colors.severity.danger, 0.16)}>
        <EuiIcon type="warning" color={euiTheme.colors.severity.danger} aria-hidden />
      </IconBox>
      <div
        css={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        <EuiText size="xs" title={rule}>
          <EuiTextTruncate
            text={rule}
            truncation="end"
            css={{ fontWeight: euiTheme.font.weight.bold, lineHeight: euiTheme.size.l }}
          />
        </EuiText>
        <EuiText
          size="xs"
          color="subdued"
          className="eui-textTruncate"
          title={timestamp && moment(timestamp).format('MMM D, YYYY @ HH:mm:ss')}
          data-test-subj="eaSpotlightAlertItemTag"
        >
          {timestamp ? `Alert · ${moment(timestamp).fromNow()}` : 'Alert'}
        </EuiText>
      </div>
      <EuiToolTip content={severityLabel}>
        <EuiIcon
          type="dot"
          color={color}
          aria-label={severityLabel}
          data-test-subj="eaSpotlightAlertItemSeverity"
        />
      </EuiToolTip>
      <Handles />
    </div>
  );
});
AlertItemNode.displayName = 'AlertItemNode';
