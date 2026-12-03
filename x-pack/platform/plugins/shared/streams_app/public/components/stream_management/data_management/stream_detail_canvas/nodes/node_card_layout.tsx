/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, EuiToolTip, euiTextTruncate, useEuiTheme, type IconType } from '@elastic/eui';
import { NodeIconBox } from './node_icon_box';
import { DESTINATION_SIGNALS } from '../../../../streams_layout/destinations/destination_models';
import { DESTINATION_SIGNAL_LABELS } from '../../../../streams_layout/destinations/destination_type_config';
import type { DestinationSignal } from '../../../../streams_layout/destinations/types';

interface NodeCardLayoutProps {
  title: string;
  /** A short line under the name, such as the type of a source or the index count of a destination. */
  caption?: string;
  captionTestSubj?: string;
  /** The description, which follows the signals on the same lines. */
  subtitle?: string;
  /** A short line of its own under the signals and the description, such as `No source`. */
  notice?: string;
  noticeTestSubj?: string;
  iconType?: IconType;
  signals?: readonly DestinationSignal[];
  signalBadgeTestSubj: string;
  subtitleTestSubj?: string;
  /** The stats footer of the node. */
  children?: React.ReactNode;
}

const SEPARATOR = ' · ';

const truncatedStyle = css`
  ${euiTextTruncate()}
`;

/** The most lines the signals and the description take together, before they are cut. */
const SUMMARY_MAX_LINES = 2;

/**
 * The anatomy that source and destination cards share: the icon and the name, with an optional
 * caption under the name, then the signals as text with the description after them, an optional
 * notice on its own line, and the stats footer, with a small gap between them. A long name is cut
 * to one line and the signals with the description to `SUMMARY_MAX_LINES`, with the full text on
 * hover, so a card never outgrows the height that `canvas_constants.ts` reserves for it.
 */
export function NodeCardLayout({
  title,
  caption,
  captionTestSubj,
  subtitle,
  notice,
  noticeTestSubj,
  iconType,
  signals,
  signalBadgeTestSubj,
  subtitleTestSubj,
  children,
}: NodeCardLayoutProps) {
  const { euiTheme } = useEuiTheme();
  // Always in the same order, whatever order the node data lists them in.
  const orderedSignals = DESTINATION_SIGNALS.filter((signal) => signals?.includes(signal));
  const hasSummary = orderedSignals.length > 0 || Boolean(subtitle);
  const summary = (
    <EuiText
      size="xs"
      tabIndex={subtitle ? 0 : undefined}
      css={css`
        display: -webkit-box;
        -webkit-line-clamp: ${SUMMARY_MAX_LINES};
        -webkit-box-orient: vertical;
        overflow: hidden;
        overflow-wrap: anywhere;
      `}
      data-test-subj="streamsCanvasNodeSummary"
    >
      <span
        css={css`
          font-weight: ${euiTheme.font.weight.semiBold};
        `}
        data-test-subj="streamsCanvasNodeSignals"
      >
        {orderedSignals.map((signal, index) => (
          <React.Fragment key={signal}>
            {index > 0 ? SEPARATOR : null}
            <span data-test-subj={signalBadgeTestSubj}>{DESTINATION_SIGNAL_LABELS[signal]}</span>
          </React.Fragment>
        ))}
      </span>
      {orderedSignals.length > 0 && subtitle ? SEPARATOR : null}
      {subtitle ? (
        <span
          css={css`
            color: ${euiTheme.colors.textSubdued};
          `}
          data-test-subj={subtitleTestSubj}
        >
          {subtitle}
        </span>
      ) : null}
    </EuiText>
  );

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
      {hasSummary ? (
        subtitle ? (
          <EuiToolTip content={subtitle} display="block">
            {summary}
          </EuiToolTip>
        ) : (
          summary
        )
      ) : null}
      {notice ? (
        <EuiText size="xs" color="subdued" css={truncatedStyle} data-test-subj={noticeTestSubj}>
          {notice}
        </EuiText>
      ) : null}
      {children}
    </div>
  );
}
