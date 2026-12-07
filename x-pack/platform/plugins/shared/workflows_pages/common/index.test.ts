/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getWorkflowPageApiPath, parseWorkflowPagePath } from '.';

describe('parseWorkflowPagePath', () => {
  it('reads the workflow id, page id, and secret', () => {
    expect(parseWorkflowPagePath('/pages/wf%201/default/k/abc')).toEqual({
      workflowId: 'wf 1',
      pageId: 'default',
      secret: 'abc',
    });
  });

  it('accepts a trailing slash', () => {
    expect(parseWorkflowPagePath('/pages/wf/default/k/abc/')).toEqual(
      expect.objectContaining({ secret: 'abc' })
    );
  });

  it.each([
    ['another app', '/app/workflows'],
    ['a missing secret', '/pages/wf/default/k/'],
    ['an extra segment', '/pages/wf/default/k/abc/extra'],
    ['a malformed escape', '/pages/%E0%A4%A/default/k/abc'],
  ])('returns undefined for %s', (_, path) => {
    expect(parseWorkflowPagePath(path)).toBeUndefined();
  });
});

describe('getWorkflowPageApiPath', () => {
  it('encodes each segment', () => {
    expect(getWorkflowPageApiPath({ workflowId: 'wf/1', pageId: 'default', secret: 'a b' })).toBe(
      '/internal/workflows/pages/wf%2F1/default/k/a%20b'
    );
  });
});
