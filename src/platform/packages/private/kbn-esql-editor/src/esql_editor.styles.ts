/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiThemeComputed, UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { CodeEditorScope, KbnCodeEditorChromeOverrides } from '@kbn/code-editor';

export const EDITOR_INITIAL_HEIGHT = 80;
export const EDITOR_INITIAL_HEIGHT_INLINE_EDITING = 140;
export const EDITOR_MIN_HEIGHT = 40;
export const EDITOR_MAX_HEIGHT = 400;
// resizeable container initial height
// the resizable container is the container that holds the history component or the inline docs
// they are never open simultaneously
export const RESIZABLE_CONTAINER_INITIAL_HEIGHT = 190;

export const esqlEditorStyles = (
  euiTheme: EuiThemeComputed,
  editorHeight: number,
  editorIsInline: boolean,
  hasOutline: boolean
) => {
  return {
    // Border wraps the code surface and the footer. No overflow clip here:
    // footer popovers and the history panel must be able to extend outside the shell.
    outlineShell: {
      border: euiTheme.border.thin,
      borderRadius: euiTheme.border.radius.control,
    },
    editorContainer: {
      position: 'relative' as const,
      left: 0,
      right: 0,
      zIndex: 4,
      height: `${editorHeight}px`,
      border: 'none',
      // Top corners match the outline shell. The footer sits inside that shell, so the
      // bottom edge stays square. Clip Monaco so the fill follows the top radius;
      // suggestion widgets are portaled, so they stay outside this clip.
      borderTopLeftRadius: hasOutline ? euiTheme.border.radius.control : undefined,
      borderTopRightRadius: hasOutline ? euiTheme.border.radius.control : undefined,
      overflow: hasOutline ? ('hidden' as const) : undefined,
    },
    resizableContainer: {
      display: 'flex',
      width: '100%',
      alignItems: 'flex-start',
      borderBottom: 'none',
      overflow: 'hidden',
    },
    bottomContainer: {
      paddingLeft: euiTheme.size.xs,
      paddingRight: euiTheme.size.xs,
      paddingTop: editorIsInline ? euiTheme.size.s : euiTheme.size.xs,
      paddingBottom: editorIsInline ? euiTheme.size.s : euiTheme.size.xs,
      width: '100%',
      position: 'relative' as const,
      marginTop: 0,
      marginLeft: 0,
      marginBottom: 0,
      borderTop: hasOutline ? euiTheme.border.thin : 'none',
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    },
    historyContainer: {
      border: 'none',
      width: '100%',
      position: 'relative' as const,
      marginTop: 0,
      marginLeft: 0,
      marginBottom: 0,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    },
  };
};

/**
 * The ES|QL editor's chrome: colors Monaco reads from its `--vscode-*` custom properties, applied
 * to this editor's own nodes only (see `CodeEditor`'s `chromeOverrides`). Syntax highlighting is a
 * separate layer — the ES|QL language theme — and is not affected by anything here. The full list
 * of properties is at
 * https://github.com/microsoft/vscode/blob/main/build/lib/stylelint/vscode-known-variables.json.
 */
export const esqlEditorChromeOverrides: KbnCodeEditorChromeOverrides = ({ euiTheme }) => {
  const { colors } = euiTheme;

  const borderColor = colors.lightestShade || colors.borderBasePlain;
  const bgColor = colors.emptyShade || colors.backgroundBasePlain;
  // EUI types these as `string | number | undefined`; an undefined entry is dropped.
  const cssValue = (value: string | number | undefined) =>
    value === undefined ? undefined : String(value);

  return {
    '--vscode-cornerRadius-large': cssValue(euiTheme.border.radius.inline),
    '--vscode-shadow-lg': cssValue(euiTheme.shadows.l.down),
    '--vscode-editor-foreground': colors.textParagraph,
    '--vscode-editor-background': bgColor,
    '--vscode-editor-selectionHighlightBackground': borderColor,
    '--vscode-editor-selectionHighlightBorder': borderColor,
    '--vscode-editorLineNumber-foreground': colors.textDisabled,
    '--vscode-editorLineNumber-activeForeground': colors.textSubdued,
    '--vscode-editorHoverWidget-background': bgColor,
    '--vscode-editorSuggestWidget-foreground': colors.textParagraph,
    '--vscode-editorSuggestWidget-focusHighlightForeground': bgColor,
    '--vscode-editorSuggestWidget-highlightForeground': colors.primary,
    '--vscode-editorSuggestWidget-selectedBackground': colors.primary,
    '--vscode-editorSuggestWidget-selectedForeground': bgColor,
  };
};

/**
 * The ES|QL editor's structural styles: things Monaco exposes no colour property for (hiding,
 * z-index, spacing, radius on widgets). Every selector starts from the scope `CodeEditor` hands
 * over, so the rules reach this editor's inline nodes and its portaled widgets, and nothing else.
 */
export const getEditorScopedStyles = (theme: UseEuiTheme<{}>, scope: CodeEditorScope) => {
  const { colors } = theme.euiTheme;

  return css`
    // Monaco paints the current line from a rule it generates with the colour already resolved,
    // so the lineHighlight CSS variables never reach it and chromeOverrides cannot set them.
    // These rules are scoped to this editor and more specific than the ones Monaco generates.
    ${scope.editor} .monaco-editor.focused .view-overlays .current-line {
      background-color: ${colors.lightestShade || colors.borderBasePlain};
    }

    ${scope.editor} .monaco-editor .view-overlays .current-line-exact {
      border-color: ${colors.lightestShade || colors.borderBasePlain};
    }

    ${scope.overflowWidgets} .suggest-details .scrollbar {
      display: none;
    }

    ${scope.editor} .monaco-hover,
    ${scope.overflowWidgets} .monaco-hover {
      line-height: 1.5rem;
      border-radius: ${theme.euiTheme.border.radius.medium};
      box-shadow: ${theme.euiTheme.shadows.l.down};
      z-index: ${theme.euiTheme.levels.flyout};
    }

    // Fixes inline suggestions hover styles and only
    ${scope.editor} .monaco-hover:has(.inlineSuggestionsHints),
    ${scope.overflowWidgets} .monaco-hover:has(.inlineSuggestionsHints) {
      height: auto;
      width: auto;
      overflow-y: hidden;
      a {
        color: ${theme.euiTheme.colors.textParagraph};
      }
      .inlineSuggestionStatusBarItemLabel {
        font-size: 10px;
        display: flex;
        align-items: center;
        color: ${theme.euiTheme.colors.textParagraph};
      }
      .slider {
        display: none;
      }
      .keybinding {
        opacity: 1;
      }
      .monaco-keybinding-key {
        background-color: ${theme.euiTheme.colors.backgroundBaseSubdued};
        box-shadow: none;
        border: 1px solid ${theme.euiTheme.colors.borderBasePlain};
      }
      .codicon-toolbar-more {
        opacity: 0;
      }
      .codicon-inline-suggestion-hints-next {
        margin-right: ${theme.euiTheme.size.xs};
      }
      .codicon-inline-suggestion-hints-previous,
      .codicon-inline-suggestion-hints-next {
        color: ${theme.euiTheme.colors.textParagraph};
      }
    }

    /* Hide View Problem action, it's always the first action */
    ${scope.editor} .monaco-hover .hover-row.status-bar .actions > .action-container:nth-of-type(1),
    ${scope.overflowWidgets} .monaco-hover .hover-row.status-bar .actions > .action-container:nth-of-type(1) {
      display: none;
    }

    ${scope.editor} .action-widget,
    ${scope.overflowWidgets} .action-widget {
      min-width: calc(${theme.euiTheme.size.xl} * 6);
    }

    ${scope.overflowWidgets} .suggest-widget,
    ${scope.overflowWidgets} .suggest-details-container {
      // Suggestions must be rendered above flyouts
      z-index: ${theme.euiTheme.levels.toast};
    }

    ${scope.overflowWidgets} .suggest-widget.message {
      display: none;
    }

    ${scope.overflowWidgets} .suggest-details-container {
      background-color: ${theme.euiTheme.colors.backgroundBasePlain};
      line-height: 1.5rem;
      border-radius: ${theme.euiTheme.border.radius.inline};
      box-shadow: ${theme.euiTheme.shadows.l.down};
    }

    ${scope.overflowWidgets} .suggest-details {
      padding-left: ${theme.euiTheme.size.m};
      padding-right: ${theme.euiTheme.size.m};
      text-align: justify;
    }

    ${scope.overflowWidgets} .monaco-list .monaco-scrollable-element .monaco-list-row.focused {
      border-radius: ${theme.euiTheme.border.radius.medium};
    }

    // fixes the bug with the broken suggestion details https://github.com/elastic/kibana/issues/217998
    ${scope.overflowWidgets} .suggest-details > .monaco-scrollable-element > .body > .header > .type {
      white-space: normal;
    }

    ${scope.overflowWidgets} .suggest-details .rendered-markdown h1 {
      display: block;
      margin-top: ${theme.euiTheme.size.m};
      font-size: ${theme.euiTheme.size.base};
      font-weight: ${theme.euiTheme.font.weight.bold};
    }

    ${scope.overflowWidgets} .suggest-details [data-code] {
      overflow-x: auto;
    }
  `;
};
