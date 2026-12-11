/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { transparentize } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { CAPTION_ARIA_LABEL } from '../translations';

const styles = {
  caption: ({ euiTheme }: UseEuiTheme) => css`
    position: absolute;
    left: 50%;
    bottom: ${euiTheme.size.l};
    max-inline-size: calc(100% - ${euiTheme.size.xl});
    padding: ${euiTheme.size.xs} ${euiTheme.size.m};
    border-radius: ${euiTheme.border.radius.medium};
    background-color: ${transparentize(euiTheme.colors.plainDark, 0.8)};
    color: ${euiTheme.colors.plainLight};
    font-size: ${euiTheme.size.base};
    text-align: center;
    overflow-wrap: anywhere;
    pointer-events: none;
    transform: translateX(-50%);
  `,
};

export interface AnnotationCaptionProps {
  text: string;
}

/**
 * The text of a `caption` annotation over the lower part of the recording. It takes no pointer
 * events, so the stage's click-to-play still works under it, and it is announced politely.
 */
export const AnnotationCaption = ({ text }: AnnotationCaptionProps) => {
  const captionStyles = useMemoCss(styles);
  return (
    <div
      css={captionStyles.caption}
      role="status"
      aria-label={CAPTION_ARIA_LABEL}
      data-test-subj="sessionReplayCaption"
    >
      {text}
    </div>
  );
};
