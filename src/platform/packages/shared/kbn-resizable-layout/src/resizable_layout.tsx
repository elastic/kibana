/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React, { useRef } from 'react';
import { PanelsResizable } from './panels_resizable';
import { PanelsStatic } from './panels_static';
import { RestoreFocusOnModeChange } from './restore_focus_on_mode_change';
import type { ResizableLayoutDirection, ResizableLayoutOrder } from '../types';
import { ResizableLayoutMode } from '../types';

export interface ResizableLayoutProps {
  /**
   * Class name for the layout container
   */
  className?: string;
  /**
   * The current layout mode
   */
  mode: ResizableLayoutMode;
  /**
   * The current layout direction
   */
  direction: ResizableLayoutDirection;
  /**
   * Current size of the fixed panel in pixels
   */
  fixedPanelSize: number | 'max-content';
  /**
   * Minimum size of the fixed panel in pixels
   */
  minFixedPanelSize: number;
  /**
   * Minimum size of the flex panel in pixels
   */
  minFlexPanelSize: number;
  /**
   * The fixed panel
   */
  fixedPanel: ReactNode;
  /**
   * The flex panel
   */
  flexPanel: ReactNode;
  /**
   * The side to render the fixed panel.
   */
  fixedPanelOrder?: ResizableLayoutOrder;
  /**
   * Class name for the resize button
   */
  resizeButtonClassName?: string;
  /**
   * Test subject for the layout container
   */
  ['data-test-subj']?: string;
  /**
   * Callback when the fixed panel size changes, receives the new size in pixels
   */
  onFixedPanelSizeChange?: (fixedPanelSize: number) => void;
}

const staticModes = [ResizableLayoutMode.Single, ResizableLayoutMode.Static];

export const ResizableLayout = ({
  className,
  mode,
  direction,
  fixedPanelSize,
  minFixedPanelSize,
  minFlexPanelSize,
  fixedPanel,
  flexPanel,
  fixedPanelOrder,
  resizeButtonClassName,
  ['data-test-subj']: dataTestSubj,
  onFixedPanelSizeChange,
}: ResizableLayoutProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const panelsProps = { className, fixedPanel, flexPanel, containerRef };

  return (
    <RestoreFocusOnModeChange mode={mode} containerRef={containerRef}>
      {staticModes.includes(mode) ? (
        <PanelsStatic
          direction={direction}
          hideFixedPanel={mode === ResizableLayoutMode.Single}
          {...panelsProps}
        />
      ) : (
        <PanelsResizable
          direction={direction}
          fixedPanelSize={fixedPanelSize}
          minFixedPanelSize={minFixedPanelSize}
          minFlexPanelSize={minFlexPanelSize}
          fixedPanelOrder={fixedPanelOrder}
          resizeButtonClassName={resizeButtonClassName}
          data-test-subj={dataTestSubj}
          onFixedPanelSizeChange={onFixedPanelSizeChange}
          {...panelsProps}
        />
      )}
    </RestoreFocusOnModeChange>
  );
};
