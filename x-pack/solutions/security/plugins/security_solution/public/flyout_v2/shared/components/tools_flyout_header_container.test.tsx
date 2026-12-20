/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { css } from '@emotion/react';
import { ToolsFlyoutHeaderContainer } from './tools_flyout_header_container';

const renderHeader = (ui: React.ReactElement) => render(<EuiProvider>{ui}</EuiProvider>);

describe('<ToolsFlyoutHeaderContainer />', () => {
  it('renders its children in a flyout header', () => {
    const { getByTestId } = renderHeader(
      <ToolsFlyoutHeaderContainer hasBorder data-test-subj="header">
        <span>{'Analyzer'}</span>
      </ToolsFlyoutHeaderContainer>
    );

    expect(getByTestId('header')).toHaveTextContent('Analyzer');
    expect(getByTestId('header').tagName).toBe('DIV');
  });

  it('has the highlighted background', () => {
    const { getByTestId } = renderHeader(
      <ToolsFlyoutHeaderContainer data-test-subj="header">{'Analyzer'}</ToolsFlyoutHeaderContainer>
    );

    expect(getByTestId('header')).toHaveStyleRule('background-color', expect.any(String));
  });

  it('keeps the styles of the caller', () => {
    const { getByTestId } = renderHeader(
      <ToolsFlyoutHeaderContainer
        data-test-subj="header"
        css={css`
          padding-block: 4px;
        `}
      >
        {'Analyzer'}
      </ToolsFlyoutHeaderContainer>
    );

    expect(getByTestId('header')).toHaveStyleRule('padding-block', '4px');
    expect(getByTestId('header')).toHaveStyleRule('background-color', expect.any(String));
  });
});
