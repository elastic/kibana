/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { AttachmentLoadingSkeleton } from './attachment_loading_skeleton';

let colors: ReturnType<typeof useEuiTheme>['euiTheme']['colors'];
const ThemeProbe: React.FC = () => {
  const { euiTheme } = useEuiTheme();
  colors = euiTheme.colors;
  return null;
};

describe('AttachmentLoadingSkeleton', () => {
  it('uses the plain header background, like the loaded attachment header', () => {
    const { container } = render(
      <EuiProvider>
        <ThemeProbe />
        <AttachmentLoadingSkeleton />
      </EuiProvider>
    );

    expect(container.querySelector('.euiSplitPanel__inner')).toHaveStyle({
      backgroundColor: colors.backgroundBasePlain,
    });
  });
});
