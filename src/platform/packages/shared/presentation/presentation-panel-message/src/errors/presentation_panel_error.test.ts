/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { PresentationPanelError, isPresentationPanelError } from './presentation_panel_error';
import { resolvePanelMessage } from '../resolve_panel_message';

const panelMessage = { severity: 'warning', title: 'Custom title', body: 'Custom body' } as const;

describe('PresentationPanelError', () => {
  test('carries its panel message and cause', () => {
    const cause = new Error('original');
    const error = new PresentationPanelError(panelMessage, { cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.panelMessage).toBe(panelMessage);
    expect(error.cause).toBe(cause);
  });

  test('isPresentationPanelError only matches PresentationPanelError', () => {
    expect(isPresentationPanelError(new PresentationPanelError(panelMessage))).toBe(true);
    expect(isPresentationPanelError(new Error('nope'))).toBe(false);
    expect(isPresentationPanelError(undefined)).toBe(false);
  });

  test("resolvePanelMessage returns the error's own message before the mappers", () => {
    const error = new PresentationPanelError(panelMessage, {
      cause: new SavedObjectNotFound({ type: 'index-pattern', id: 'missing-dv' }),
    });
    expect(resolvePanelMessage(error)).toBe(panelMessage);
  });
});
