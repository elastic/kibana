/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bucketReferenceKind } from './bucket_reference_kind';

describe('bucketReferenceKind', () => {
  it.each([
    ['steps.fetch.output.items', 'steps'],
    ['steps.fetch', 'steps'],
    ['inputs.api_key', 'inputs'],
    ['consts.endpoint', 'consts'],
    ['event.alerts[0].rule.name', 'event'],
    ['execution.id', 'execution'],
    ['workflow.name', 'workflow'],
    ['foreach.item', 'foreach'],
    ['variables.count', 'variables'],
  ])('buckets %s as %s', (path, kind) => {
    expect(bucketReferenceKind(path)).toBe(kind);
  });

  it('reads the root from an indexed path', () => {
    expect(bucketReferenceKind('steps[0]')).toBe('steps');
  });

  it('buckets an unknown root as other, without echoing it', () => {
    expect(bucketReferenceKind('acme_secret_thing.value')).toBe('other');
    expect(bucketReferenceKind('')).toBe('other');
    expect(bucketReferenceKind('stepsfoo.bar')).toBe('other');
  });
});
