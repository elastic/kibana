/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider, useEuiMaxBreakpoint } from '@elastic/eui';
import { APP_MAIN_CONTAINER_ID, APP_MAIN_SCROLL_CONTAINER_ID } from '../constants';
import { LayoutConfigProvider } from '../layout_config_context';
import { LayoutApplication } from './layout_application';

const BreakpointRuleProbe = () => {
  const rule = useEuiMaxBreakpoint('m');
  return <div data-test-subj="probe">{rule}</div>;
};

describe('LayoutApplication', () => {
  it('renders a plain div wrapper and viewport @media rules by default', () => {
    const { getByTestId } = render(
      <EuiProvider>
        <LayoutConfigProvider value={{ appearance: 'plain' }}>
          <LayoutApplication>
            <BreakpointRuleProbe />
          </LayoutApplication>
        </LayoutConfigProvider>
      </EuiProvider>
    );

    const container = document.getElementById(APP_MAIN_CONTAINER_ID);
    expect(container).not.toBeNull();
    expect(container?.hasAttribute('data-eui-breakpoint-container')).toBe(false);
    expect(document.getElementById(APP_MAIN_SCROLL_CONTAINER_ID)).not.toBeNull();
    expect(getByTestId('probe').textContent).toBe('@media only screen and (max-width: 767px)');
  });

  it('renders EuiBreakpointContainer on #app-main-container when responsiveAppArea is true', () => {
    const { getByTestId } = render(
      <EuiProvider>
        <LayoutConfigProvider value={{ appearance: 'plain', responsiveAppArea: true }}>
          <LayoutApplication>
            <BreakpointRuleProbe />
          </LayoutApplication>
        </LayoutConfigProvider>
      </EuiProvider>
    );

    const container = document.getElementById(APP_MAIN_CONTAINER_ID);
    const scrollContainer = document.getElementById(APP_MAIN_SCROLL_CONTAINER_ID);
    expect(container?.hasAttribute('data-eui-breakpoint-container')).toBe(true);
    expect(scrollContainer?.hasAttribute('data-eui-breakpoint-container')).toBe(false);
    expect(getByTestId('probe').textContent).toBe(
      '@container euiBreakpointContainer (width < 768px)'
    );
  });
});
