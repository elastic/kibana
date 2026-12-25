/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createTabItem } from './create_tab_item';

describe('createTabItem', () => {
  it('should create a tab with default label when no tabs exist', () => {
    const result = createTabItem();
    expect(result.label).toBe('Untitled');
  });

  it('should create a tab with default label when no tabs with default label exist', () => {
    const tabs = [
      { id: 'tab1', label: 'Custom Label' },
      { id: 'tab2', label: 'Another Tab' },
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled');
  });

  it('should create a tab with number 2 when one default tab exists', () => {
    const tabs = [{ id: 'tab1', label: 'Untitled' }];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 2');
  });

  it('should create a tab with incremented number when multiple default tabs exist', () => {
    const tabs = [
      { id: 'tab1', label: 'Untitled' },
      { id: 'tab2', label: 'Untitled 2' },
      { id: 'tab3', label: 'Untitled 5' },
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 6');
  });

  it('should ignore non-matching tab labels', () => {
    const tabs = [
      { id: 'tab1', label: 'Untitled' },
      { id: 'tab2', label: 'Almost Untitled 2' },
      { id: 'tab3', label: 'UntitledX' },
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 2');
  });
});
