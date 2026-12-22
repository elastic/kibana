/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PREVIEW_SHORTCUT_LABEL } from './preview_shortcut';
import {
  PREVIEW_BUTTON_CLASS,
  PREVIEWED_STEP_CLASS,
  STEP_AFTER_PREVIEW_CLASS,
} from './step_preview_decorations';
import { PREVIEW_HINT_CLASS } from './use_step_preview_hint';

// Monaco only takes a class name for the gutter, so the icon, an eye, has to come from CSS.
const EYE_ICON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill-rule='evenodd' d='M8 3C4.5 3 1.7 5.1.5 8c1.2 2.9 4 5 7.5 5s6.3-2.1 7.5-5C14.3 5.1 11.5 3 8 3Zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'/%3E%3C/svg%3E")`;

/** Styles for the preview button, the previewed step, the steps after it, and the first-time hint. */
export const useStepPreviewStyle = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(() => {
    const hint = i18n.translate('esqlEditor.stepPreview.hint', {
      defaultMessage: 'Press {shortcut} to preview the rows up to here',
      values: { shortcut: PREVIEW_SHORTCUT_LABEL },
    });

    return css`
      .${PREVIEW_BUTTON_CLASS} {
        cursor: pointer;
      }
      .${PREVIEW_BUTTON_CLASS}::before {
        content: '';
        position: absolute;
        inset: 0;
        background-color: ${euiTheme.colors.primary};
        mask: ${EYE_ICON} center / ${euiTheme.size.base} no-repeat;
      }
      .${PREVIEW_BUTTON_CLASS}:hover::before {
        background-color: ${euiTheme.colors.textPrimary};
      }
      .${PREVIEWED_STEP_CLASS} {
        background-color: ${euiTheme.colors.backgroundLightPrimary};
      }
      .${STEP_AFTER_PREVIEW_CLASS} {
        opacity: 0.4;
      }
      .${PREVIEW_HINT_CLASS}::after {
        content: ${JSON.stringify(hint)};
        margin-inline-start: ${euiTheme.size.m};
        opacity: 0.6;
        font-style: italic;
        pointer-events: none;
        color: ${euiTheme.colors.textSubdued};
      }
    `;
  }, [euiTheme]);
};
