/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiThemeProvider, useEuiTheme } from '@elastic/eui';
import type { EuiCodeBlockProps } from '@elastic/eui';

export type PlainCodeBlockProps = EuiCodeBlockProps & {
  transparentBackground?: never;
};

/**
 * `EuiCodeBlock` with a plain background. This includes the Copy and Expand buttons and the
 * full screen view.
 */
export const PlainCodeBlock = (props: PlainCodeBlockProps): React.ReactElement => {
  const { euiTheme, colorMode } = useEuiTheme();

  // `transparentBackground` does not work here: EUI paints the Copy and Expand buttons and the
  // full screen view separately. They all use `components.codeBackground`. Borealis computes it
  // from `colors.backgroundBaseHighlighted`, so we change that color, only for this block.
  // High contrast mode ignores top-level color changes, so it needs its own override.
  const colors = {
    [colorMode]: { backgroundBaseHighlighted: euiTheme.colors.backgroundBasePlain },
  };

  return (
    <EuiThemeProvider
      modify={{ colors, overrides: { HCM: { colors } } }}
      wrapperProps={{ cloneElement: true }}
    >
      <EuiCodeBlock {...props} />
    </EuiThemeProvider>
  );
};
