/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { takesMemories } from './memory';

describe('takesMemories', () => {
  const dreaming = { enabled: true, facts: [{ type: 'preference' }] };

  it('takes memories for an AI index that is not managed and has dreaming turned on', () => {
    expect(takesMemories({ managed: false, dreaming })).toBe(true);
  });

  it('does not take memories without dreaming turned on', () => {
    expect(takesMemories({ managed: false })).toBe(false);
    expect(takesMemories({ managed: false, dreaming: { ...dreaming, enabled: false } })).toBe(
      false
    );
    expect(takesMemories({ managed: false, dreaming: { enabled: true } })).toBe(false);
  });

  it('does not take memories for a managed AI index', () => {
    expect(takesMemories({ managed: true, dreaming })).toBe(false);
  });
});
