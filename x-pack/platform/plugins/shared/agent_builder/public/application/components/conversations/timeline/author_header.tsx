/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiIcon, EuiToolTip, useEuiFontSize, useEuiTheme } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { ConversationOriginType, type ConversationRoundOrigin } from '@kbn/agent-builder-common';
import moment from 'moment';

const labels = {
  agentBadge: i18n.translate('xpack.agentBuilder.authorHeader.agentBadge', {
    defaultMessage: 'Agent',
  }),
  viaSlack: i18n.translate('xpack.agentBuilder.authorHeader.viaSlack', {
    defaultMessage: 'via Slack',
  }),
  today: (time: string) =>
    i18n.translate('xpack.agentBuilder.authorHeader.timeToday', {
      defaultMessage: 'Today at {time}',
      values: { time },
    }),
  yesterday: (time: string) =>
    i18n.translate('xpack.agentBuilder.authorHeader.timeYesterday', {
      defaultMessage: 'Yesterday at {time}',
      values: { time },
    }),
  otherDay: (date: string, time: string) =>
    i18n.translate('xpack.agentBuilder.authorHeader.timeOtherDay', {
      defaultMessage: '{date} at {time}',
      values: { date, time },
    }),
};

/**
 * Formats a message time as "Today at 10:48 AM", "Yesterday at 10:48 AM" or "Nov 29th at 04:32 PM",
 * with the year added for another year. Locales with a 24-hour clock keep it.
 */
export const formatMessageTime = (startedAt: string): string => {
  const m = moment(startedAt).locale(i18n.getLocale());
  const uses12HourClock = /a/i.test(m.localeData().longDateFormat('LT'));
  const time = uses12HourClock ? m.format('hh:mm A') : m.format('LT');
  if (m.isSame(moment(), 'day')) return labels.today(time);
  if (m.isSame(moment().subtract(1, 'day'), 'day')) return labels.yesterday(time);
  const date = m.isSame(moment(), 'year') ? m.format('MMM Do') : m.format('ll');
  return labels.otherDay(date, time);
};

const AuthorName: React.FC<{ name?: string; isActive: boolean }> = ({ name, isActive }) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('s');

  return (
    <span
      css={css`
        font-size: ${fontSize};
        line-height: ${lineHeight};
        font-weight: ${euiTheme.font.weight.medium};
        color: ${isActive ? euiTheme.colors.textParagraph : euiTheme.colors.textSubdued};
      `}
    >
      {name}
    </span>
  );
};

const authorDetailItemStyles = ({ euiTheme }: UseEuiTheme, fontSize: string, lineHeight: string) =>
  css`
    display: inline-flex;
    align-items: center;
    gap: ${euiTheme.size.xs};
    font-size: ${fontSize};
    line-height: ${lineHeight};
    color: ${euiTheme.colors.textSubdued};
  `;

const AuthorSeparator: React.FC = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <span
      css={css`
        color: ${euiTheme.colors.textSubdued};
      `}
    >
      &middot;
    </span>
  );
};

const AgentBadge: React.FC = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiBadge
      color="hollow"
      iconType="productAgent"
      css={css`
        background-color: ${euiTheme.colors.backgroundLightAssistance};
        color: ${euiTheme.colors.backgroundFilledAssistance};
        border: none;
        box-shadow: none;
      `}
    >
      {labels.agentBadge}
    </EuiBadge>
  );
};

const AuthorOrigin: React.FC<{ origin: ConversationRoundOrigin }> = ({ origin }) => {
  const euiThemeContext = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('xs');

  return (
    <span css={authorDetailItemStyles(euiThemeContext, fontSize, lineHeight)}>
      {origin.type === ConversationOriginType.Slack && (
        <>
          <EuiIcon type="logoSlack" size="s" aria-hidden={true} />
          {labels.viaSlack}
        </>
      )}
    </span>
  );
};

const AuthorLabel: React.FC<{ label: string }> = ({ label }) => {
  const euiThemeContext = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('xs');

  return <span css={authorDetailItemStyles(euiThemeContext, fontSize, lineHeight)}>{label}</span>;
};

const AuthorTime: React.FC<{ startedAt: string }> = ({ startedAt }) => {
  const euiThemeContext = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('xs');
  const m = moment(startedAt).locale(i18n.getLocale());
  const displayTime = m.format('LT');
  const fullDateTime = m.format('LLL');

  return (
    <EuiToolTip content={fullDateTime}>
      <span css={authorDetailItemStyles(euiThemeContext, fontSize, lineHeight)} tabIndex={0}>
        {displayTime}
      </span>
    </EuiToolTip>
  );
};

/** The time of a message, shown in its footer row; the tooltip has the full date. */
export const MessageTime: React.FC<{ startedAt: string }> = ({ startedAt }) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('xs');

  return (
    <EuiToolTip content={moment(startedAt).locale(i18n.getLocale()).format('LLL')}>
      <time
        dateTime={startedAt}
        tabIndex={0}
        css={css`
          font-size: ${fontSize};
          line-height: ${lineHeight};
          color: ${euiTheme.colors.textDisabled};
          white-space: nowrap;
        `}
      >
        {formatMessageTime(startedAt)}
      </time>
    </EuiToolTip>
  );
};

interface AuthorHeaderProps {
  name?: string;
  showAgentBadge?: boolean;
  label?: string;
  origin?: ConversationRoundOrigin;
  /** When omitted, no time is shown: the message shows it in its own footer row. */
  startedAt?: string;
  /** Darkens the name, for example while the message is hovered. */
  isActive?: boolean;
}

export const AuthorHeader: React.FC<AuthorHeaderProps> = ({
  name,
  showAgentBadge = false,
  label,
  origin,
  startedAt,
  isActive = false,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      css={css`
        min-block-size: ${euiTheme.size.l};
        display: flex;
        align-items: center;
      `}
    >
      <span
        css={css`
          display: inline-flex;
          align-items: center;
          gap: ${euiTheme.size.xs};
          flex-wrap: wrap;
        `}
      >
        {[
          name && (
            <React.Fragment key="name">
              <AuthorName name={name} isActive={isActive} />
              {showAgentBadge && <AgentBadge />}
            </React.Fragment>
          ),
          label && <AuthorLabel key="label" label={label} />,
          origin && <AuthorOrigin key="origin" origin={origin} />,
          startedAt && <AuthorTime key="time" startedAt={startedAt} />,
        ]
          .filter(Boolean)
          .map((part, index) => (
            <React.Fragment key={index}>
              {index > 0 && <AuthorSeparator />}
              {part}
            </React.Fragment>
          ))}
      </span>
    </div>
  );
};
