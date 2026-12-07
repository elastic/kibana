/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getLegacyPanelReplacementRegistry } from './registry';

describe('legacy panel replacement registry', () => {
  test('returns the replacement registered for a vis type', () => {
    const registry = getLegacyPanelReplacementRegistry();
    const replacement = { to: 'vega', replace: () => undefined };

    registry.registerLegacyPanelReplacement('vega', replacement);

    expect(registry.getLegacyPanelReplacement('vega')).toBe(replacement);
    expect(registry.getLegacyPanelReplacement('markdown')).toBeUndefined();
  });

  test('rejects a second replacement for the same vis type', () => {
    const registry = getLegacyPanelReplacementRegistry();

    registry.registerLegacyPanelReplacement('vega', { to: 'vega', replace: () => undefined });

    expect(() =>
      registry.registerLegacyPanelReplacement('vega', { to: 'other', replace: () => undefined })
    ).toThrowErrorMatchingInlineSnapshot(
      `"Legacy panel replacement for vis type \\"vega\\" is already registered."`
    );
  });
});
