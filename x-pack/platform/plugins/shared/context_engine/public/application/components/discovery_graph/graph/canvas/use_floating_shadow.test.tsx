/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { useFloatingShadow } from './use_floating_shadow';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>{children}</EuiProvider>
);

describe('useFloatingShadow', () => {
  it('returns a non-empty shadow style containing box-shadow', () => {
    const { result } = renderHook(() => useFloatingShadow(), { wrapper });

    expect(result.current.length).toBeGreaterThan(0);
    expect(result.current).toContain('box-shadow');
  });
});
