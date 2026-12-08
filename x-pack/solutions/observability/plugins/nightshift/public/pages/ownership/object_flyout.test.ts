/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatRef, objectPath, parseRef } from './object_flyout';

describe('object references in the URL', () => {
  it('round-trips a team, a service and an entry whose id has a colon', () => {
    for (const ref of [
      { kind: 'team' as const, id: 'cp-hosted-infra' },
      { kind: 'service' as const, id: 'aws-infra' },
      { kind: 'entry' as const, id: 'page:wiki_runbook_1' },
    ]) {
      expect(parseRef(formatRef(ref))).toEqual(ref);
    }
  });

  it('ignores what is not an object', () => {
    expect(parseRef(null)).toBeUndefined();
    expect(parseRef('aws-infra')).toBeUndefined();
    expect(parseRef('dashboard:x')).toBeUndefined();
    expect(parseRef('service:')).toBeUndefined();
  });

  it("knows each object's own place", () => {
    expect(objectPath({ kind: 'team', id: 'sre' })).toBe('/teams?team=sre');
    expect(objectPath({ kind: 'service', id: 'cart' })).toBe('/services?service=cart');
    expect(objectPath({ kind: 'entry', id: 'page:rb_1' })).toBe('/knowledge/wiki?page=rb_1');
    expect(objectPath({ kind: 'entry', id: 'memory:m1' })).toBe('/knowledge/wiki?memory=m1');
  });
});
