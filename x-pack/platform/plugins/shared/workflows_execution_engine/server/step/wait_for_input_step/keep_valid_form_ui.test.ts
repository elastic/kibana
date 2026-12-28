/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keepValidFormUi } from './keep_valid_form_ui';

describe('keepValidFormUi', () => {
  it('keeps what the form accepts and names what it leaves out', () => {
    const { ui, dropped } = keepValidFormUi({
      'ui:order': ['severity'],
      severity: { 'ui:widget': 'no-such-widget' },
    });

    expect(ui).toEqual({ 'ui:order': ['severity'] });
    expect(dropped).toEqual(['severity']);
  });

  it('drops a value that is not a mapping', () => {
    expect(keepValidFormUi('text')).toEqual({ ui: undefined, dropped: ['ui'] });
  });

  it('leaves out a key that could reach the prototype chain, and keeps the rest', () => {
    const { ui, dropped } = keepValidFormUi(
      JSON.parse('{"ui:order":["a"],"__proto__":{"x":1},"constructor":{"y":2}}')
    );

    expect(ui).toEqual({ 'ui:order': ['a'] });
    expect(Object.getPrototypeOf(ui)).toBe(Object.prototype);
    expect(dropped).toEqual(['__proto__', 'constructor']);
  });
});
