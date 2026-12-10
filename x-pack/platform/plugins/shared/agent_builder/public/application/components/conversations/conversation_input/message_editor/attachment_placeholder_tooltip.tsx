/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EuiToolTip } from '@elastic/eui';
import type { EuiToolTipRef } from '@elastic/eui';
import {
  getTruncatedPlaceholderTarget,
  ATTACHMENT_PLACEHOLDER_ATTRIBUTE,
} from './attachment_placeholder';
import type { AttachmentPlaceholderTooltipTarget } from './attachment_placeholder';

const NO_RECT = { left: 0, top: 0, width: 0, height: 0 };

// Events after which a tooltip placed from the chip's old position would be stale: the pointer
// left, the chip was removed, or typing moved it.
const HIDE_EVENTS = ['mouseleave', 'mousedown', 'input', 'keydown'] as const;

export interface AttachmentPlaceholderTooltipProps {
  /** The editor that holds the attachment chips. */
  editorRef: React.RefObject<HTMLElement>;
}

/**
 * Shows the full name of a truncated attachment chip while it is hovered. The chip lives inside the
 * contenteditable and cannot be wrapped by a tooltip, so an invisible anchor is laid over it.
 */
export const AttachmentPlaceholderTooltip: React.FC<AttachmentPlaceholderTooltipProps> = ({
  editorRef,
}) => {
  const tooltipRef = useRef<EuiToolTipRef>(null);
  const [target, setTarget] = useState<AttachmentPlaceholderTooltipTarget | null>(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const hide = () => setTarget(null);
    const onMouseOver = (event: MouseEvent) => {
      const chip = (event.target as HTMLElement).closest?.<HTMLElement>(
        `[${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}]`
      );
      const next = chip ? getTruncatedPlaceholderTarget(chip) : null;
      // Moving between the parts of one chip fires several events; keep the same target.
      setTarget((current) => (current?.name === next?.name ? current : next));
    };

    editor.addEventListener('mouseover', onMouseOver);
    HIDE_EVENTS.forEach((type) => editor.addEventListener(type, hide));
    // `scroll` does not bubble: capture it to also catch the page or an ancestor scrolling.
    window.addEventListener('scroll', hide, true);
    return () => {
      editor.removeEventListener('mouseover', onMouseOver);
      HIDE_EVENTS.forEach((type) => editor.removeEventListener(type, hide));
      window.removeEventListener('scroll', hide, true);
    };
  }, [editorRef]);

  useEffect(() => {
    if (target) {
      tooltipRef.current?.showToolTip();
    } else {
      tooltipRef.current?.hideToolTip();
    }
  }, [target]);

  // Portaled to the body: `position: fixed` is relative to the viewport only when no ancestor has a
  // `transform`, `filter` or `contain`, which is the case inside the flyout.
  return createPortal(
    <EuiToolTip
      ref={tooltipRef}
      content={target?.name}
      disableScreenReaderOutput
      anchorProps={{
        style: { position: 'fixed', pointerEvents: 'none', ...(target?.rect ?? NO_RECT) },
      }}
    >
      <span aria-hidden="true" tabIndex={-1} />
    </EuiToolTip>,
    document.body
  );
};
