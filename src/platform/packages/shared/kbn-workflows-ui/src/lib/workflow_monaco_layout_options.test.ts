/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UseEuiTheme } from '@elastic/eui';
import {
  getWorkflowsEditorSelectionColor,
  workflowsEditorChromeOverrides,
} from './workflow_monaco_layout_options';

describe('workflows editor selection colour', () => {
  const euiTheme = { colors: { primary: '#0b64dd' } } as UseEuiTheme['euiTheme'];

  it('is ten percent of the primary colour on a light surface', () => {
    expect(getWorkflowsEditorSelectionColor(euiTheme, 'LIGHT')).toBe('#0b64dd1a');
  });

  it('is stronger on a dark surface, where ten percent is nearly invisible', () => {
    expect(getWorkflowsEditorSelectionColor(euiTheme, 'DARK')).toBe('#0b64dd4d');
  });

  it('is the colour the editor chrome selects with', () => {
    const chrome = (colorMode: UseEuiTheme['colorMode']) =>
      workflowsEditorChromeOverrides({
        euiTheme,
        colorMode,
      } as UseEuiTheme);
    expect(chrome('LIGHT')['editor.selectionBackground']).toBe('#0b64dd1a');
    expect(chrome('DARK')['editor.selectionBackground']).toBe('#0b64dd4d');
  });
});
