/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { EuiIcon, EuiToolTip } from '@elastic/eui';
import type { UserMessageTextStyles } from './use_user_message_text_styles';

export interface AttachmentBadgeProps {
  name: string;
  iconType: 'image' | 'document';
  styles: Pick<UserMessageTextStyles, 'attachmentBadgeWrapper' | 'attachmentBadgeInner'>;
  onHoverAttachment?: (name: string | null) => void;
}

/** Inline attachment badge. Its tooltip shows the full name only when the label is truncated. */
export const AttachmentBadge: React.FC<AttachmentBadgeProps> = ({
  name,
  iconType,
  styles,
  onHoverAttachment,
}) => {
  const [isTruncated, setIsTruncated] = useState(false);

  const labelRef = useRef<HTMLSpanElement>(null);

  const measureTruncation = () => {
    const label = labelRef.current;
    if (label) setIsTruncated(label.scrollWidth > label.clientWidth);
  };

  useLayoutEffect(measureTruncation, [name]);

  const handleMouseEnter = () => {
    measureTruncation();
    onHoverAttachment?.(name);
  };

  return (
    <EuiToolTip content={isTruncated ? name : undefined} disableScreenReaderOutput>
      <span
        css={styles.attachmentBadgeWrapper}
        tabIndex={0}
        onMouseEnter={handleMouseEnter}
        onFocus={measureTruncation}
        onMouseLeave={() => onHoverAttachment?.(null)}
      >
        <EuiIcon type={iconType} size="s" aria-hidden={true} />
        <span ref={labelRef} className="attachment-badge-label" css={styles.attachmentBadgeInner}>
          {name}
        </span>
      </span>
    </EuiToolTip>
  );
};
