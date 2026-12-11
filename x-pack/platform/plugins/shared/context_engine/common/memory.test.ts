/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { takesMemories } from './memory';

describe('takesMemories', () => {
  const dreaming = { enabled: true, facts: [{ type: 'preference' }] };

  it('takes memories for an AI index with dreaming turned on', () => {
    expect(takesMemories({ dreaming })).toBe(true);
  });

  it('does not take memories without dreaming turned on', () => {
    expect(takesMemories({})).toBe(false);
    expect(takesMemories({ dreaming: { ...dreaming, enabled: false } })).toBe(false);
    expect(takesMemories({ dreaming: { enabled: true } })).toBe(false);
  });

  it('takes memories for a managed AI index with dreaming turned on', () => {
    const managedAiIndex = { managed: true, dreaming };

    expect(takesMemories(managedAiIndex)).toBe(true);
  });
});
