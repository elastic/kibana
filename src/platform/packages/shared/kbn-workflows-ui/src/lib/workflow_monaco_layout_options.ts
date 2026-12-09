/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { transparentize } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import chroma from 'chroma-js';
import type { KbnCodeEditorChromeOverrides, monaco } from '@kbn/code-editor';

/** Shared Monaco layout defaults for workflow YAML surfaces (editor + read-only previews). */
export const WORKFLOW_MONACO_LAYOUT_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  minimap: { enabled: false },
  automaticLayout: true,
  lineNumbers: 'on',
  glyphMargin: true,
  scrollBeyondLastLine: false,
  folding: true,
  showFoldingControls: 'mouseover',
  tabSize: 2,
  lineNumbersMinChars: 2,
  insertSpaces: true,
  fontSize: 14,
  lineHeight: 23,
  renderWhitespace: 'none',
  roundedSelection: false,
  guides: { indentation: true },
  wordWrap: 'on',
  wordWrapColumn: 80,
  wrappingIndent: 'indent',
  padding: {
    top: 24,
    bottom: 16,
  },
};

/** Read-only editors need explicit squiggle + hover options; Monaco defaults hide them when readOnly. */
export const getWorkflowValidationDisplayOptions = (
  highlightValidationErrors: boolean
): monaco.editor.IEditorOptions => ({
  renderValidationDecorations: highlightValidationErrors ? 'on' : 'off',
  hover: { enabled: highlightValidationErrors ? 'on' : 'off' },
});

/**
 * The selection colour of the workflows editors. Ten percent of the primary colour reads on a
 * light surface, but is nearly invisible on a dark one, so it is stronger there.
 */
export const getWorkflowsEditorSelectionColor = (
  euiTheme: UseEuiTheme['euiTheme'],
  colorMode: UseEuiTheme['colorMode']
): string =>
  chroma(transparentize(euiTheme.colors.primary, colorMode === 'DARK' ? 0.3 : 0.1)).hex();

/**
 * Per-instance chrome for workflows Monaco editors: widget surfaces, gutter, selection and diff
 * colours, applied as inline CSS custom properties on the editor's own DOM nodes. It never touches
 * the global Monaco theme, so other editors on the page are unaffected.
 *
 * Should be passed to `CodeEditor` via `chromeOverrides`, or to `applyKbnCodeEditorChromeOverrides` for
 * editors created with `monaco.editor.create*` directly.
 *
 * Syntax (token) colors are a different layer: they come from the language's registered theme
 * resolver and cannot be changed here.
 */
export const workflowsEditorChromeOverrides: KbnCodeEditorChromeOverrides = ({
  euiTheme,
  colorMode,
}) => ({
  'list.hoverForeground': euiTheme.colors.textPrimary,
  'list.hoverBackground': euiTheme.colors.backgroundBaseInteractiveSelect,
  'editorSuggestWidget.foreground': euiTheme.colors.textParagraph,
  'editorSuggestWidget.background': euiTheme.colors.backgroundBasePlain,
  'editorSuggestWidget.selectedForeground': euiTheme.colors.textPrimary,
  'editorSuggestWidget.selectedBackground': euiTheme.colors.backgroundBaseInteractiveSelect,
  'editorSuggestWidget.focusHighlightForeground': euiTheme.colors.primary,
  'editorSuggestWidget.border': euiTheme.colors.borderBaseSubdued,
  // Code action (quick fix) widget: same surface and row colors as the suggest widget
  'list.focusForeground': euiTheme.colors.textPrimary,
  'list.focusBackground': euiTheme.colors.backgroundBaseInteractiveSelect,
  'list.activeSelectionForeground': euiTheme.colors.textPrimary,
  'list.activeSelectionBackground': euiTheme.colors.backgroundBaseInteractiveSelect,
  'editorWidget.foreground': euiTheme.colors.textParagraph,
  'editorWidget.background': euiTheme.colors.backgroundBasePlain,
  'editorWidget.border': euiTheme.colors.borderBaseSubdued,
  'editorHoverWidget.foreground': euiTheme.colors.textParagraph,
  'editorHoverWidget.background': euiTheme.colors.backgroundBasePlain,
  'editorHoverWidget.border': euiTheme.colors.borderBaseSubdued,
  // Subtle highlight for hover - 0.15 alpha means 15% opacity
  'editor.hoverHighlightBackground': chroma(transparentize(euiTheme.colors.primary, 0.15)).hex(),
  'editorLineNumber.foreground': euiTheme.colors.textSubdued,
  'editorLineNumber.activeForeground': euiTheme.colors.textSubdued,
  'editorIndentGuide.background1': euiTheme.colors.backgroundLightText,
  'editorIndentGuide.activeBackground1': euiTheme.colors.borderBaseDisabled,
  // Transparent backgrounds, they are set by the styles of the editor container behind.
  'editor.background': 'transparent',
  'editor.selectionBackground': getWorkflowsEditorSelectionColor(euiTheme, colorMode),
  'editor.wordHighlightTextBackground': chroma(transparentize(euiTheme.colors.primary, 0.1)).hex(),
  'editor.wordHighlightBackground': chroma(transparentize(euiTheme.colors.primary, 0.1)).hex(),
  'editor.wordHighlightStrongBackground': chroma(
    transparentize(euiTheme.colors.primary, 0.1)
  ).hex(),
  'editorGutter.background': 'transparent',
  'editorGutter.foldingControlForeground': euiTheme.colors.textSubdued,
  'diffEditor.unchangedRegionBackground': 'transparent',
  'diffEditor.unchangedRegionForeground': euiTheme.colors.textSubdued,
});
