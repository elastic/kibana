/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { useResizeObserver } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { computeStageFit, stageTransform } from '../model/stage_fit';
import type { Size } from '../model/stage_fit';
import { STAGE_ARIA_LABEL } from '../translations';
import { stageStyles } from './stage_styles';

export interface PlayerStageProps {
  /** Size of the recorded viewport; the page is shown unscaled until it is known. */
  viewport?: Size;
  /** Receives the element rrweb renders into. */
  onRootChange: (root: HTMLDivElement | null) => void;
  /**
   * Called when the viewer clicks the recording. The stage lays a transparent layer over the
   * recorded page for it, so a click lands on the stage whatever the page underneath does.
   */
  onClick?: () => void;
  /** Drawn over the recording; takes no part in clicks. */
  children?: ReactNode;
  'data-test-subj'?: string;
}

/**
 * Scales the recorded viewport to fit the available space, centred, and never above its own size.
 * The element handed to `onRootChange` is the one rrweb renders into.
 */
export const PlayerStage = ({
  viewport,
  onRootChange,
  onClick,
  children,
  'data-test-subj': dataTestSubj = 'sessionReplayStage',
}: PlayerStageProps) => {
  const styles = useMemoCss(stageStyles);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const containerSize = useResizeObserver(container);
  const fit = viewport ? computeStageFit({ container: containerSize, viewport }) : undefined;

  return (
    <div
      ref={setContainer}
      css={[styles.frame, styles.fill]}
      role="region"
      aria-label={STAGE_ARIA_LABEL}
      data-test-subj={dataTestSubj}
    >
      <div
        ref={onRootChange}
        css={styles.viewport}
        style={
          viewport && fit
            ? {
                width: viewport.width,
                height: viewport.height,
                transform: stageTransform(fit),
              }
            : { width: '100%', height: '100%' }
        }
        data-test-subj={`${dataTestSubj}Root`}
      />
      {onClick && (
        // Mouse-only convenience: the controls and their keyboard shortcuts stay the accessible way.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div
          css={styles.clickLayer}
          onClick={onClick}
          data-test-subj={`${dataTestSubj}ClickLayer`}
        />
      )}
      {children}
    </div>
  );
};
