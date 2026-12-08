/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ComponentProps } from 'react';
import { css } from '@emotion/react';
import { EuiComponentDefaultsProvider } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { PlayerControls } from './player_controls';
import type { PlayerControlsProps } from './player_controls';
import { Timeline } from './timeline';
import type { TimelineProps } from './timeline';

const styles = {
  bar: ({ euiTheme }: UseEuiTheme) => css`
    flex: 0 0 auto;
    padding-block: ${euiTheme.size.xs} ${euiTheme.size.s};
    background: ${euiTheme.colors.backgroundBasePlain};
    border-top: ${euiTheme.border.thin};
  `,
};

export interface PlayerControlsBarProps {
  timeline: TimelineProps;
  controls: PlayerControlsProps;
}

/** The timeline and the controls under it, kept together so they can share one fullscreen scope. */
export const PlayerControlsBar = ({ timeline, controls }: PlayerControlsBarProps) => {
  const { bar } = useMemoCss(styles);
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  /**
   * Only the fullscreen element and its descendants are visible while fullscreen, so tooltips and
   * popovers, which EUI appends to the document body, are placed inside the player instead.
   */
  const portalDefaults: ComponentProps<typeof EuiComponentDefaultsProvider>['componentDefaults'] =
    controls.fullscreen?.isFullscreen && element
      ? { EuiPortal: { insert: { sibling: element, position: 'after' } } }
      : {};

  return (
    <EuiComponentDefaultsProvider componentDefaults={portalDefaults}>
      <div ref={setElement} css={bar}>
        <Timeline {...timeline} />
        <PlayerControls {...controls} />
      </div>
    </EuiComponentDefaultsProvider>
  );
};
