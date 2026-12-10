/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSessionDocId } from './session_doc_id';

const base = {
  namespace: 'gen-v3-on',
  source: 'claude_code',
  kind: 'conversation',
  nativeId: 's1',
} as const;

describe('getSessionDocId', () => {
  it('is the same for the same group, so a rewrite replaces the summary', () => {
    expect(getSessionDocId(base)).toBe(getSessionDocId({ ...base }));
  });

  it('differs by space, source, tenant and kind, so two groups with one native ID never collide', () => {
    const ids = new Set([
      getSessionDocId(base),
      getSessionDocId({ ...base, namespace: 'gen-v3-off' }),
      getSessionDocId({ ...base, source: 'cursor' }),
      getSessionDocId({ ...base, tenantId: 'org-1' }),
      getSessionDocId({ ...base, tenantId: 'org-2' }),
      getSessionDocId({ ...base, kind: 'endpoint_launch' }),
    ]);
    expect(ids.size).toBe(6);
  });

  it('keeps values from running into each other and is safe to use as an ID', () => {
    expect(getSessionDocId({ ...base, namespace: 'a', nativeId: 'b|c' })).not.toBe(
      getSessionDocId({ ...base, namespace: 'a|b', nativeId: 'c' })
    );
    expect(getSessionDocId({ ...base, nativeId: 'weird/../id with spaces' })).toMatch(
      /^[A-Za-z0-9_-]+$/
    );
  });
});
