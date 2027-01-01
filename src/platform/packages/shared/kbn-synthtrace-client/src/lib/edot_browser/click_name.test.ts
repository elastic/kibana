/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolveEdotBrowserClickName } from './click_name';

describe('resolveEdotBrowserClickName', () => {
  it('prefers data-otel-action over every other name', () => {
    expect(
      resolveEdotBrowserClickName({
        otelAttributes: { action: 'checkout-start' },
        ariaLabel: 'Pay',
        text: 'Pay now',
        title: 'Pay',
        cssSelector: '#pay',
      })
    ).toEqual({ name: 'checkout-start', source: 'attribute' });
  });

  it('caps a data-otel-action at 128 characters', () => {
    const resolved = resolveEdotBrowserClickName({ otelAttributes: { action: 'a'.repeat(300) } });

    expect(resolved?.name).toHaveLength(128);
    expect(resolved?.source).toBe('attribute');
  });

  it('prefers the aria-label over the text and the title', () => {
    expect(
      resolveEdotBrowserClickName({ ariaLabel: 'Close dialog', text: 'x', title: 'Close' })
    ).toEqual({ name: 'Close dialog', source: 'label' });
  });

  it('prefers the text over the title', () => {
    expect(resolveEdotBrowserClickName({ text: 'Place order', title: 'Order' })).toEqual({
      name: 'Place order',
      source: 'text',
    });
  });

  it('uses the title as a label when there is no text', () => {
    expect(resolveEdotBrowserClickName({ title: 'Open menu', cssSelector: '#menu' })).toEqual({
      name: 'Open menu',
      source: 'label',
    });
  });

  it('collapses whitespace and cuts a long label to 64 characters', () => {
    expect(resolveEdotBrowserClickName({ text: '  Add \n to   cart ' })?.name).toBe('Add to cart');

    const long = resolveEdotBrowserClickName({ text: 'b'.repeat(200) });
    expect(long?.name).toBe(`${'b'.repeat(63)}\u2026`);
    expect(long?.name).toHaveLength(64);
  });

  it('skips a blank label, text and data-otel-action', () => {
    expect(
      resolveEdotBrowserClickName({
        otelAttributes: { action: ' ' },
        ariaLabel: ' ',
        text: '',
        cssSelector: 'nav > a',
      })
    ).toEqual({ name: 'nav > a', source: 'selector' });
  });

  it('falls back to the selector, and has no name without one', () => {
    expect(resolveEdotBrowserClickName({ cssSelector: 'div.card' })).toEqual({
      name: 'div.card',
      source: 'selector',
    });
    expect(resolveEdotBrowserClickName({})).toBeUndefined();
  });
});
