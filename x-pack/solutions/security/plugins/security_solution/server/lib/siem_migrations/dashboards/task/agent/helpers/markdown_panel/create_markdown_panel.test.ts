/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParsedPanel } from '../../../../../../../../common/siem_migrations/parsers/types';
import { createMarkdownPanel } from './create_markdown_panel';

describe('createMarkdownPanel', () => {
  const parsedPanel = {
    id: 'panel-1',
    title: 'Failed logins',
    viz_type: 'markdown',
    position: { x: 1, y: 2, w: 3, h: 4 },
  } as unknown as ParsedPanel;

  it('keeps the panel title, content and grid position', () => {
    expect(createMarkdownPanel('hello', parsedPanel)).toEqual({
      id: 'panel-1',
      type: 'markdown',
      grid: { x: 1, y: 2, w: 3, h: 4 },
      config: { title: 'Failed logins', content: 'hello' },
    });
  });
});
