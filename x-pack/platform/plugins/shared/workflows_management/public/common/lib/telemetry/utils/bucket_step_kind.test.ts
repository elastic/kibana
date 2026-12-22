/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bucketStepKind } from './bucket_step_kind';

describe('bucketStepKind', () => {
  const isCustom = (type: string) =>
    ['cases.createCase', 'my_plugin.step', 'my_plugin.event'].includes(type);

  it.each([
    'if',
    'foreach',
    'while',
    'switch',
    'parallel',
    'wait',
    'data.set',
    'loop.break',
    'console',
    'workflow.execute',
  ])('sends the built-in step type %s as is', (type) => {
    expect(bucketStepKind(type, isCustom)).toBe(type);
  });

  it.each(['manual', 'scheduled', 'alert'])('sends the built-in trigger type %s as is', (type) => {
    expect(bucketStepKind(type, isCustom)).toBe(type);
  });

  it.each(['elasticsearch.search', 'elasticsearch.indices.create', 'elasticsearch'])(
    'buckets %s as elasticsearch',
    (type) => {
      expect(bucketStepKind(type, isCustom)).toBe('elasticsearch');
    }
  );

  it.each(['kibana.createCase', 'kibana.SetAlertsStatus', 'kibana'])(
    'buckets %s as kibana',
    (type) => {
      expect(bucketStepKind(type, isCustom)).toBe('kibana');
    }
  );

  it('buckets a type another plugin registered as custom, without its id', () => {
    expect(bucketStepKind('my_plugin.step', isCustom)).toBe('custom');
    expect(bucketStepKind('cases.createCase', isCustom)).toBe('custom');
  });

  it.each(['slack', 'slack.postMessage', '.slack', 'webhook.post', 'http', 'my-private-connector'])(
    'buckets the connector step %s as connector, without its id',
    (type) => {
      expect(bucketStepKind(type, isCustom)).toBe('connector');
    }
  );

  it('does not treat a connector whose name starts like a built-in as that built-in', () => {
    expect(bucketStepKind('iffy.send', isCustom)).toBe('connector');
    expect(bucketStepKind('kibanana.send', isCustom)).toBe('connector');
    expect(bucketStepKind('elasticsearchish', isCustom)).toBe('connector');
  });

  it('buckets a custom trigger the lookup knows as custom, without its id', () => {
    expect(bucketStepKind('my_plugin.event', isCustom)).toBe('custom');
  });

  it('defaults to connector when no custom lookup is given', () => {
    expect(bucketStepKind('my_plugin.step')).toBe('connector');
  });

  it('never returns more than a built-in id or a category', () => {
    const allowed =
      /^(if|foreach|while|switch|parallel|wait|data\.set|console|elasticsearch|kibana|custom|connector)$/;
    for (const type of ['if', 'slack.postMessage', 'kibana.x', 'my_plugin.step', 'foo.bar.baz']) {
      expect(bucketStepKind(type, isCustom)).toMatch(allowed);
    }
  });
});
