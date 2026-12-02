/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiText,
  EuiToolTip,
  euiTextTruncate,
  useEuiFontSize,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { NodeIconBox } from './node_icon_box';
import { DESTINATION_SIGNALS } from '../../../../streams_layout/destinations/destination_models';
import { DESTINATION_SIGNAL_LABELS } from '../../../../streams_layout/destinations/destination_type_config';
import type { DestinationSignal } from '../../../../streams_layout/destinations/types';

interface NodeCardLayoutProps {
  title: string;
  /** A short line under the name, such as the type of a source or the index count of a destination. */
  caption?: string;
  captionTestSubj?: string;
  subtitle?: string;
  /** Whether the card has a subtitle row, which keeps its height when empty. Defaults to `true`. */
  hasSubtitleRow?: boolean;
  iconType?: IconType;
  signals?: readonly DestinationSignal[];
  signalBadgeTestSubj: string;
  subtitleTestSubj?: string;
  /** The stats footer of the node. */
  children?: React.ReactNode;
}

const truncatedStyle = css`
  ${euiTextTruncate()}
`;

/**
 * The anatomy that source and destination cards share: the icon and the name, with an optional
 * caption under the name, the signals, the subtitle, and then the stats footer, with a small gap
 * between them. Each row keeps its height when it is empty, and a long name or subtitle is cut to
 * one line, so a card never changes size with its content. The heights in `canvas_constants.ts`
 * depend on these rows.
 */
export function NodeCardLayout({
  title,
  caption,
  captionTestSubj,
  subtitle,
  hasSubtitleRow = true,
  iconType,
  signals,
  signalBadgeTestSubj,
  subtitleTestSubj,
  children,
}: NodeCardLayoutProps) {
  const { euiTheme } = useEuiTheme();
  const { lineHeight: subtitleLineHeight } = useEuiFontSize('xs');
  // Always in the same order, whatever order the node data lists them in.
  const orderedSignals = DESTINATION_SIGNALS.filter((signal) => signals?.includes(signal));

  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.xs};
      `}
    >
      <div
        css={css`
          display: flex;
          align-items: center;
          gap: ${euiTheme.size.s};
        `}
      >
        {iconType ? <NodeIconBox iconType={iconType} dataTestSubj="streamsCanvasNodeIcon" /> : null}
        <div
          css={css`
            flex: 1 1 auto;
            min-width: 0;
          `}
        >
          <EuiToolTip content={title} display="block">
            <EuiText
              size="m"
              tabIndex={0}
              css={[
                truncatedStyle,
                css`
                  color: ${euiTheme.colors.textHeading};
                  font-weight: ${euiTheme.font.weight.semiBold};
                `,
              ]}
              data-test-subj="streamsCanvasNodeTitle"
            >
              {title}
            </EuiText>
          </EuiToolTip>
          {caption ? (
            <EuiText
              size="xs"
              color="subdued"
              css={truncatedStyle}
              data-test-subj={captionTestSubj}
            >
              {caption}
            </EuiText>
          ) : null}
        </div>
      </div>
      <div
        data-test-subj="streamsCanvasNodeSignals"
        css={css`
          display: flex;
          align-items: center;
          flex-wrap: nowrap;
          overflow: hidden;
          height: ${euiTheme.size.l};
        `}
      >
        {orderedSignals.map((signal) => (
          <EuiBadge
            key={signal}
            color="hollow"
            data-test-subj={signalBadgeTestSubj}
            // Lets the badges shorten their labels, rather than be cut off, if they ever outgrow the row.
            css={css`
              min-width: 0;
            `}
          >
            {DESTINATION_SIGNAL_LABELS[signal]}
          </EuiBadge>
        ))}
      </div>
      {hasSubtitleRow ? (
        <div
          css={css`
            height: ${subtitleLineHeight};
          `}
        >
          {subtitle ? (
            <EuiToolTip content={subtitle} display="block">
              <EuiText
                size="xs"
                color="subdued"
                tabIndex={0}
                css={truncatedStyle}
                data-test-subj={subtitleTestSubj}
              >
                {subtitle}
              </EuiText>
            </EuiToolTip>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
