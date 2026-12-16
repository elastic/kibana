/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getNextNamespaceCustomizationEnabledFor } from './namespace_customization';

describe('getNextNamespaceCustomizationEnabledFor', () => {
  it('adds the namespace when opting in, keeping the others', () => {
    expect(getNextNamespaceCustomizationEnabledFor(['dev'], 'prod', true)).toEqual(['dev', 'prod']);
  });

  it('removes the namespace when opting out', () => {
    expect(getNextNamespaceCustomizationEnabledFor(['dev', 'prod'], 'prod', false)).toEqual([
      'dev',
    ]);
  });

  it('trims the namespace', () => {
    expect(getNextNamespaceCustomizationEnabledFor([], ' prod ', true)).toEqual(['prod']);
  });

  it.each([
    ['already opted in', ['prod'], 'prod', true],
    ['already opted out', ['dev'], 'prod', false],
    ['an empty namespace', ['dev'], '  ', true],
    ['no namespace', ['dev'], undefined, true],
  ])('returns undefined for %s', (_, enabledFor, namespace, enabled) => {
    expect(
      getNextNamespaceCustomizationEnabledFor(
        enabledFor as string[],
        namespace as string | undefined,
        enabled as boolean
      )
    ).toBeUndefined();
  });
});
