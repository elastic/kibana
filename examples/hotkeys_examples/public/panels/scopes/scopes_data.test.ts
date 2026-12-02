/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SCOPE_ORDER, describeActiveScopes, getActiveScopes } from './scopes_data';

describe('getActiveScopes', () => {
  it('is the scope and every scope around it, so going deeper never switches one off', () => {
    expect(getActiveScopes('global')).toEqual(['global']);
    expect(getActiveScopes('app')).toEqual(['global', 'app']);
    expect(getActiveScopes('context')).toEqual(['global', 'app', 'context']);
    expect(getActiveScopes('focus')).toEqual(['global', 'app', 'context', 'focus']);
  });

  it('keeps each answer inside the next one', () => {
    SCOPE_ORDER.slice(1).forEach((id, index) => {
      expect(getActiveScopes(id)).toEqual(
        expect.arrayContaining(getActiveScopes(SCOPE_ORDER[index]) as string[])
      );
    });
  });
});

describe('describeActiveScopes', () => {
  it('has nothing to add for the outermost scope', () => {
    const { alsoActive, sameKeys } = describeActiveScopes('global');

    expect(alsoActive).toContain('outermost');
    expect(sameKeys).toBeUndefined();
  });

  it('names the outer scopes that stay active, and says the innermost runs', () => {
    expect(describeActiveScopes('app').alsoActive).toMatch(/^Global hotkeys stay active/);
    expect(describeActiveScopes('context').alsoActive).toMatch(/^Global and App hotkeys/);
    expect(describeActiveScopes('focus').alsoActive).toMatch(/^Global, App and Context hotkeys/);
    expect(describeActiveScopes('context').sameKeys).toMatch(/^Context runs and the outer ones/);
  });
});
