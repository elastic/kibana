/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { ActionsMenuIcon } from './actions_menu_icon';

describe('ActionsMenuIcon', () => {
  it('masks an SVG data URL so the glyph takes the given color', () => {
    render(
      <ActionsMenuIcon
        type="data:image/svg+xml;base64,PHN2Zy8+"
        size="m"
        color="#00ff00"
        aria-hidden={true}
      />
    );

    const icon = screen.getByTestId('actionsMenuMaskedIcon');
    expect(icon).toHaveStyleRule('background-color', '#00ff00');
    expect(icon).toHaveStyleRule('mask-image', "url('data:image/svg+xml;base64,PHN2Zy8+')");
  });

  it('renders EUI icon names with EuiIcon', () => {
    render(<ActionsMenuIcon type="clock" size="m" aria-hidden={true} />);

    expect(screen.queryByTestId('actionsMenuMaskedIcon')).toBeNull();
  });
});
