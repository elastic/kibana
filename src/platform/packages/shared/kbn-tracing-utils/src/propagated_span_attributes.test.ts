/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Span } from '@opentelemetry/api';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  getPropagatedSpanAttributes,
  withPropagatedSpanAttributes,
} from './propagated_span_attributes';

describe('propagatedSpanAttributes', () => {
  let cm: AsyncLocalStorageContextManager;

  beforeAll(() => {
    cm = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(cm);
  });

  afterAll(() => {
    cm.disable();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns undefined when no attributes were propagated', () => {
    expect(getPropagatedSpanAttributes(context.active())).toBeUndefined();
  });

  it('propagates attributes into nested and async contexts', async () => {
    const observed = await withPropagatedSpanAttributes(
      { 'kibana.plugin.id': 'fleet', 'kibana.plugin.lifecycle': 'start' },
      () =>
        Promise.resolve().then(() =>
          withPropagatedSpanAttributes({ 'custom.tag': 'inner' }, () =>
            getPropagatedSpanAttributes(context.active())
          )
        )
    );

    expect(observed).toEqual({
      'kibana.plugin.id': 'fleet',
      'kibana.plugin.lifecycle': 'start',
      'custom.tag': 'inner',
    });
  });

  it('expires attributes after ttlMs once the source span stops recording', () => {
    let recording = true;
    const sourceSpan = { isRecording: () => recording } as unknown as Span;
    let now = 1_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const capturedCtx = context.with(trace.setSpan(context.active(), sourceSpan), () =>
      withPropagatedSpanAttributes({ 'kibana.plugin.id': 'fleet' }, () => context.active(), {
        ttlMs: 5_000,
      })
    );

    now = 4_000;
    expect(getPropagatedSpanAttributes(capturedCtx)).toEqual({ 'kibana.plugin.id': 'fleet' });

    now = 10_000;
    expect(getPropagatedSpanAttributes(capturedCtx)).toEqual({ 'kibana.plugin.id': 'fleet' });

    recording = false;
    expect(getPropagatedSpanAttributes(capturedCtx)).toBeUndefined();
  });
});
