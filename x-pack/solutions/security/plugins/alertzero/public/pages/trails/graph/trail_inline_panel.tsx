/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiHorizontalRule,
  EuiPanel,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { GRAPH_PANEL_CLOSE_LABEL, GRAPH_PANEL_READ_IN_SUMMARY } from '../translations';

/** Width of the panel: the single-column version of the Figma Display panel. */
const PANEL_WIDTH = 400;
/** A line of the panel keeps its height when the body is squeezed. */
const NO_SHRINK_STYLE = css`
  flex-shrink: 0;
`;

interface TrailInlinePanelProps {
  title: string;
  onClose: () => void;
  /** Adds a link that switches the flyout to the Summary tab, which words the same facts. */
  onShowSummary?: () => void;
  children: React.ReactNode;
}

/**
 * The panel over the top left of the graph canvas: a header with the title and a close button, a
 * line under it and a scrolling body. It takes the focus when it opens and closes with Escape.
 */
export const TrailInlinePanel: React.FC<TrailInlinePanelProps> = ({
  title,
  onClose,
  onShowSummary,
  children,
}) => {
  const { euiTheme } = useEuiTheme();
  const titleId = useGeneratedHtmlId({ prefix: 'trailInlinePanelTitle' });
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  return (
    <EuiPanel
      panelRef={panelRef}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      paddingSize="none"
      hasShadow
      hasBorder
      borderRadius="m"
      color="plain"
      data-test-subj="trailInlinePanel"
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      css={css`
        display: flex;
        flex-direction: column;
        /* The height is the room the canvas gives it (see TrailGraph): the body takes what is left. */
        min-height: 0;
        width: ${PANEL_WIDTH}px;
        max-width: 100%;
        box-sizing: border-box;
      `}
    >
      <div
        data-test-subj="trailInlinePanelHeader"
        css={css`
          display: flex;
          flex-shrink: 0;
          align-items: center;
          justify-content: space-between;
          gap: ${euiTheme.size.s};
          padding: ${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.base};
        `}
      >
        <EuiTitle size="xxs">
          <h2 id={titleId}>{title}</h2>
        </EuiTitle>
        <EuiToolTip content={GRAPH_PANEL_CLOSE_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="cross"
            color="text"
            size="s"
            aria-label={GRAPH_PANEL_CLOSE_LABEL}
            onClick={onClose}
            data-test-subj="trailInlinePanelClose"
          />
        </EuiToolTip>
      </div>
      <EuiHorizontalRule margin="none" css={NO_SHRINK_STYLE} />
      <div
        data-test-subj="trailInlinePanelBody"
        css={css`
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          padding: ${euiTheme.size.base};
        `}
      >
        {children}
      </div>
      {onShowSummary ? (
        <>
          <EuiHorizontalRule margin="none" css={NO_SHRINK_STYLE} />
          <div
            data-test-subj="trailInlinePanelFooter"
            css={css`
              flex-shrink: 0;
              padding: ${euiTheme.size.xs} ${euiTheme.size.s};
            `}
          >
            <EuiButtonEmpty
              size="xs"
              flush="left"
              onClick={onShowSummary}
              data-test-subj="trailInlinePanelReadInSummary"
            >
              {GRAPH_PANEL_READ_IN_SUMMARY}
            </EuiButtonEmpty>
          </div>
        </>
      ) : null}
    </EuiPanel>
  );
};
