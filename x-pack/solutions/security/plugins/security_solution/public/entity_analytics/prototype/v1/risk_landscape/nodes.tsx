/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import moment from 'moment';
import type { NodeProps } from '@xyflow/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiTextTruncate,
  EuiToolTip,
  transparentize,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useGraphDisplayOptions } from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import {
  ALERT_ROWS,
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

export const ATTACK_ROWS = 2;
/** The corner radius of the spotlight's cards. */
const HERO_RADIUS = 12;
export const ALERT_ITEM_HEIGHT = 40;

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

// ---------- Group cards: alerts and attacks ----------

const GroupHeader: React.FC<{ icon: string; color: string; label: string }> = ({
  icon,
  color,
  label,
}) => {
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
        <EuiText size="xs" css={{ fontWeight: euiTheme.font.weight.bold }}>
          {label}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const GroupFooter: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div css={{ padding: `${euiTheme.size.s} ${euiTheme.size.m}`, borderTop: euiTheme.border.thin }}>
      <EuiText size="xs">{children}</EuiText>
    </div>
  );
};

export type AlertsNodeV1Data = AlertsNodeData & { toolbarItems: NodeToolbarAction[] };

/** The entity's alerts by rule. The count is part of the title; hover actions expand them. */
export const AlertsNodeV1 = memo(({ data }: NodeProps) => {
  const { total, groups, href, onClick, toolbarItems } = data as AlertsNodeV1Data;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  const worst = groups[0]?.severity ?? 'low';
  return (
    <NodeHoverToolbar items={toolbarItems}>
      <div
        className="nodrag nopan"
        data-test-subj="eaSpotlightAlerts"
        css={[cardCss, css({ width: CARD_WIDTH })]}
      >
        <GroupHeader
          icon="warning"
          color={euiTheme.colors.severity[SEVERITY_COLOR[worst]]}
          label={plural(total, 'Alert', 'Alerts')}
        />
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
                  <EuiHealth
                    color={euiTheme.colors.severity[SEVERITY_COLOR[group.severity]]}
                    textSize="xs"
                  >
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
        <GroupFooter>
          <EuiLink href={href} onClick={onClick} data-test-subj="eaSpotlightViewAlerts">
            {total === 1 ? 'View alert' : `View all ${total} alerts`}
          </EuiLink>
        </GroupFooter>
        <Handles source />
      </div>
    </NodeHoverToolbar>
  );
});
AlertsNodeV1.displayName = 'AlertsNodeV1';

export interface AttacksNodeData extends Record<string, unknown> {
  attacks: SpotlightAttack[];
  href: string;
}

/** The attacks the entity is part of, after the original prototype's Attack discoveries card. */
export const AttacksNode = memo(({ data }: NodeProps) => {
  const { attacks, href } = data as AttacksNodeData;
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
      <div
        css={{
          display: 'flex',
          flexDirection: 'column',
          gap: euiTheme.size.s,
          padding: `0 ${euiTheme.size.m} ${euiTheme.size.s}`,
        }}
      >
        {attacks.slice(0, ATTACK_ROWS).map((attack) => (
          <div key={attack.id} css={{ minWidth: 0 }}>
            <EuiText size="xs" css={{ fontWeight: euiTheme.font.weight.medium }}>
              <EuiTextTruncate text={attack.title} />
            </EuiText>
            <EuiText size="xs" color="subdued">
              {`${plural(attack.alerts, 'alert', 'alerts')} · latest ${moment(attack.latest).format(
                'MMM D'
              )}`}
            </EuiText>
          </div>
        ))}
      </div>
      <GroupFooter>
        <EuiLink href={href} data-test-subj="eaSpotlightViewAttacks">
          {attacks.length === 1 ? 'View attack' : `View all ${attacks.length} attacks`}
        </EuiLink>
      </GroupFooter>
      <Handles />
    </div>
  );
});
AttacksNode.displayName = 'AttacksNode';

// ---------- One alert, when the alerts are expanded ----------

export interface AlertItemNodeData extends Record<string, unknown> {
  rule: string;
  severity: AlertSeverity;
  timestamp?: string;
  onOpen: () => void;
}

export const AlertItemNode = memo(({ data }: NodeProps) => {
  const { rule, severity, timestamp, onOpen } = data as AlertItemNodeData;
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  return (
    <div
      className="nodrag nopan"
      data-test-subj="eaSpotlightAlertItem"
      role="button"
      tabIndex={0}
      title={`${rule} — ${severity} severity`}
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
          width: ${CARD_WIDTH}px;
          height: ${ALERT_ITEM_HEIGHT}px;
          padding: 0 ${euiTheme.size.m};
          cursor: pointer;
          &:hover,
          &:focus-visible {
            border-color: ${euiTheme.colors.primary};
          }
        `,
      ]}
    >
      <EuiFlexItem css={{ minWidth: 0 }}>
        <EuiHealth color={euiTheme.colors.severity[SEVERITY_COLOR[severity]]} textSize="xs">
          <EuiTextTruncate text={rule} width={timestamp ? 170 : 240} />
        </EuiHealth>
      </EuiFlexItem>
      {timestamp && (
        <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
          {moment(timestamp).fromNow()}
        </EuiText>
      )}
      <Handles />
    </div>
  );
});
AlertItemNode.displayName = 'AlertItemNode';
