/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import { EuiToolTip } from '@elastic/eui';
import type { EuiToolTipRef } from '@elastic/eui';
import { getTruncatedPlaceholderTarget, IMAGE_PLACEHOLDER_ATTRIBUTE } from './image_placeholder';
import type { ImagePlaceholderTooltipTarget } from './image_placeholder';

const NO_RECT = { left: 0, top: 0, width: 0, height: 0 };

// Events after which a tooltip placed from the chip's old position would be stale: the pointer
// left, the chip was removed, typing moved it, or the editor scrolled.
const HIDE_EVENTS = ['mouseleave', 'mousedown', 'input', 'keydown', 'scroll'] as const;

export interface ImagePlaceholderTooltipProps {
  /** The editor that holds the image chips. */
  editorRef: React.RefObject<HTMLElement>;
}

/**
 * Shows the full name of a truncated image chip while it is hovered. The chip lives inside the
 * contenteditable and cannot be wrapped by a tooltip, so an invisible anchor is laid over it.
 */
export const ImagePlaceholderTooltip: React.FC<ImagePlaceholderTooltipProps> = ({ editorRef }) => {
  const tooltipRef = useRef<EuiToolTipRef>(null);
  const [target, setTarget] = useState<ImagePlaceholderTooltipTarget | null>(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const hide = () => setTarget(null);
    const onMouseOver = (event: MouseEvent) => {
      const chip = (event.target as HTMLElement).closest?.<HTMLElement>(
        `[${IMAGE_PLACEHOLDER_ATTRIBUTE}]`
      );
      const next = chip ? getTruncatedPlaceholderTarget(chip) : null;
      // Moving between the parts of one chip fires several events; keep the same target.
      setTarget((current) => (current?.name === next?.name ? current : next));
    };

    editor.addEventListener('mouseover', onMouseOver);
    HIDE_EVENTS.forEach((type) => editor.addEventListener(type, hide));
    return () => {
      editor.removeEventListener('mouseover', onMouseOver);
      HIDE_EVENTS.forEach((type) => editor.removeEventListener(type, hide));
    };
  }, [editorRef]);

  useEffect(() => {
    if (target) {
      tooltipRef.current?.showToolTip();
    } else {
      tooltipRef.current?.hideToolTip();
    }
  }, [target]);

  return (
    <EuiToolTip
      ref={tooltipRef}
      content={target?.name}
      disableScreenReaderOutput
      anchorProps={{
        style: { position: 'fixed', pointerEvents: 'none', ...(target?.rect ?? NO_RECT) },
      }}
    >
      <span aria-hidden="true" tabIndex={-1} />
    </EuiToolTip>
  );
};
