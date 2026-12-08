/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { EuiIcon, EuiToolTip } from '@elastic/eui';
import type { UserMessageTextStyles } from './use_user_message_text_styles';

export interface ImageBadgeProps {
  name: string;
  styles: Pick<UserMessageTextStyles, 'imageBadgeWrapper' | 'imageBadgeInner'>;
  onHoverImage?: (name: string | null) => void;
}

/** Inline image badge. Its tooltip shows the full name only when the label is truncated. */
export const ImageBadge: React.FC<ImageBadgeProps> = ({ name, styles, onHoverImage }) => {
  const [isTruncated, setIsTruncated] = useState(false);

  const labelRef = useRef<HTMLSpanElement>(null);

  const measureTruncation = () => {
    const label = labelRef.current;
    if (label) setIsTruncated(label.scrollWidth > label.clientWidth);
  };

  useLayoutEffect(measureTruncation, [name]);

  const handleMouseEnter = () => {
    measureTruncation();
    onHoverImage?.(name);
  };

  return (
    <EuiToolTip content={isTruncated ? name : undefined} disableScreenReaderOutput>
      <span
        css={styles.imageBadgeWrapper}
        tabIndex={0}
        onMouseEnter={handleMouseEnter}
        onFocus={measureTruncation}
        onMouseLeave={() => onHoverImage?.(null)}
      >
        <EuiIcon type="image" size="s" aria-hidden={true} />
        <span ref={labelRef} className="image-badge-label" css={styles.imageBadgeInner}>
          {name}
        </span>
      </span>
    </EuiToolTip>
  );
};
