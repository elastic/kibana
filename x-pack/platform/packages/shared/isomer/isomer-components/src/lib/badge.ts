/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StyleHandle } from '@elastic/distillate';
import { isomerDistillery } from '@kbn/isomer-theme';

export const BADGE_COLORS = [
  'hollow',
  'subdued',
  'neutral',
  'primary',
  'success',
  'warning',
  'risk',
  'danger',
  'active',
] as const;

export type BadgeColor = (typeof BADGE_COLORS)[number];

/** Slack cannot colour text, so a badge's text there follows a circle of its colour. */
export const SLACK_BADGE_EMOJI: Record<BadgeColor, string> = {
  hollow: '',
  subdued: '',
  neutral: '⚪',
  primary: '🔵',
  success: '🟢',
  warning: '🟡',
  risk: '🟠',
  danger: '🔴',
  active: '🟣',
};

export const slackBadgeText = (text: string, badge: BadgeColor | undefined): string =>
  badge && SLACK_BADGE_EMOJI[badge] ? `${SLACK_BADGE_EMOJI[badge]} ${text}` : text;

const { handles } = isomerDistillery.createStyleModule(
  'componentsBadge',
  ({ css, tokens: { border, color, font, size } }) => ({
    badge: css`
      display: inline-block;
      box-sizing: border-box;
      max-width: 100%;
      margin-inline-end: ${size.xs};
      padding: 0 calc(${size.s} - ${border.width.thin});
      border: ${border.width.thin} solid transparent;
      border-radius: ${size.l};
      font-weight: ${font.weight.medium};
      line-height: calc(${font.lineHeight.xs} + 2 * ${border.width.thin});
      overflow-wrap: anywhere;
    `,
    hollow: css`
      border-color: ${color.border.plain};
      color: ${color.text.heading};
    `,
    subdued: css`
      background: ${color.background.light.text};
      color: ${color.text.paragraph};
    `,
    neutral: css`
      background: ${color.background.light.neutral};
      color: ${color.text.neutral};
    `,
    primary: css`
      background: ${color.background.light.primary};
      color: ${color.text.primary};
    `,
    success: css`
      background: ${color.background.light.success};
      color: ${color.text.success};
    `,
    warning: css`
      background: ${color.background.light.warning};
      color: ${color.text.warning};
    `,
    risk: css`
      background: ${color.background.light.risk};
      color: ${color.text.risk};
    `,
    danger: css`
      background: ${color.background.light.danger};
      color: ${color.text.danger};
    `,
    active: css`
      background: linear-gradient(
        90deg,
        ${color.background.light.primary},
        ${color.background.light.assistance}
      );
      color: ${color.text.assistance};
    `,
  })
);

export const badgeHandles = (badge: BadgeColor): StyleHandle[] => [handles.badge, handles[badge]];
