/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useMemo } from 'react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import type { monaco } from '@kbn/code-editor';
import {
  buildHeatDecorations,
  HEAT_BADGE_CLASS,
  HEAT_STRIPE_CLASS,
  matchHeatToText,
} from './query_heat';
import type { EditorCommandHeat } from './query_heat';

/** Styles for the gutter stripe and the share at the end of a command. */
export const useQueryHeatStyle = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(() => {
    const levels = {
      hot: {
        stripe: euiTheme.colors.danger,
        text: euiTheme.colors.textDanger,
        background: euiTheme.colors.backgroundLightDanger,
      },
      warm: {
        stripe: euiTheme.colors.warning,
        text: euiTheme.colors.textWarning,
        background: euiTheme.colors.backgroundLightWarning,
      },
      cool: {
        stripe: euiTheme.colors.primary,
        text: euiTheme.colors.textPrimary,
        background: euiTheme.colors.backgroundLightPrimary,
      },
    };

    return css`
      .${HEAT_BADGE_CLASS} {
        cursor: help;
        margin-inline-start: ${euiTheme.size.m};
        padding: 0 ${euiTheme.size.xs};
        border-radius: ${euiTheme.border.radius.small};
        font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
        font-weight: ${euiTheme.font.weight.bold};
        font-style: normal;
      }
      ${Object.entries(levels).map(
        ([level, color]) => css`
          .${HEAT_STRIPE_CLASS}--${level} {
            background: linear-gradient(
              to right,
              transparent 6px,
              ${color.stripe} 6px,
              ${color.stripe} 10px,
              transparent 10px
            );
          }
          .${HEAT_BADGE_CLASS}--${level} {
            color: ${color.text};
            background-color: ${color.background};
          }
        `
      )}
    `;
  }, [euiTheme]);
};

interface UseQueryHeatParams {
  /** The editor that is mounted, which changes when the editor is mounted again. */
  editor?: monaco.editor.IStandaloneCodeEditor;
  heat?: EditorCommandHeat;
}

/**
 * Shows where a query spent its time next to its commands. The heat only describes the text it was
 * measured on, so it disappears as soon as the query is edited.
 */
export const useQueryHeat = ({ editor, heat }: UseQueryHeatParams) => {
  useEffect(() => {
    const model = editor?.getModel();
    if (!editor || !model || !heat) {
      return;
    }

    const collection = editor.createDecorationsCollection([]);
    const refresh = () => {
      const text = model.getValue();
      const entries = matchHeatToText(heat, text);
      collection.set(
        entries
          ? buildHeatDecorations({
              entries,
              text,
              positionAt: (offset) => model.getPositionAt(offset),
              getLineMaxColumn: (lineNumber) => model.getLineMaxColumn(lineNumber),
            })
          : []
      );
    };
    refresh();

    const contentDisposable = editor.onDidChangeModelContent(refresh);
    return () => {
      contentDisposable.dispose();
      collection.clear();
    };
  }, [editor, heat]);
};
