/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ZOOM_CSS_VARIABLE } from '../../../constants';
import { toLabelLength } from '../../../helpers';
import { ShapeLabel } from './shape_label';

const renderShapeLabel = (props: React.ComponentProps<typeof ShapeLabel>) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ShapeLabel {...props} />
      </I18nProvider>
    </EuiProvider>
  );

const getLabelGroup = (name: string): HTMLElement => {
  const group = screen.getByText(name).parentElement?.parentElement;
  if (!group) {
    throw new Error(`Label group for "${name}" not found`);
  }
  return group;
};

describe('ShapeLabel', () => {
  it('renders the name and count', () => {
    renderShapeLabel({
      label: 'Facts',
      count: 12,
      fontScale: 's',
      maxWidth: toLabelLength(160),
      isAriaHidden: false,
    });

    expect(screen.getByText('Facts')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('omits the count when undefined', () => {
    renderShapeLabel({
      label: 'Facts',
      count: undefined,
      fontScale: 's',
      maxWidth: toLabelLength(160),
      isAriaHidden: false,
    });

    expect(screen.getByText('Facts')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('counter-scales the label and sizes max-width in flow units', () => {
    renderShapeLabel({
      label: 'Facts',
      count: 12,
      fontScale: 's',
      maxWidth: toLabelLength(160),
      isAriaHidden: false,
    });

    const group = getLabelGroup('Facts');
    expect(group).toHaveStyle({
      transform: `scale(calc(1 / var(${ZOOM_CSS_VARIABLE}))) translateX(-50%)`,
      transformOrigin: '0 0',
      maxWidth: `calc(160px * var(${ZOOM_CSS_VARIABLE}))`,
    });
    expect(window.getComputedStyle(group).fontSize).not.toContain('calc');
  });

  it('applies max-width from callers', () => {
    const maxWidth = `max(${toLabelLength(40)}, 16em)`;
    renderShapeLabel({
      label: 'Facts',
      count: undefined,
      fontScale: 's',
      maxWidth,
      isAriaHidden: false,
    });

    const group = getLabelGroup('Facts');
    expect(group).toHaveStyle({ maxWidth });
  });

  it('truncates the name on an element that is not a flex container', () => {
    renderShapeLabel({
      label: 'A very long label',
      count: undefined,
      fontScale: 's',
      maxWidth: toLabelLength(160),
      isAriaHidden: false,
    });

    const name = screen.getByText('A very long label');
    expect(name).toHaveStyle({ textOverflow: 'ellipsis', overflow: 'hidden' });
    expect(name).not.toHaveStyle({ display: 'flex' });
  });

  it('capitalizes the name only when asked', () => {
    const { unmount } = renderShapeLabel({
      label: 'learning goal',
      count: undefined,
      fontScale: 'xs',
      maxWidth: toLabelLength(160),
      isCapitalized: true,
      isAriaHidden: false,
    });
    expect(screen.getByText('learning goal')).toHaveStyle({ textTransform: 'capitalize' });
    unmount();

    renderShapeLabel({
      label: 'a KI title',
      count: undefined,
      fontScale: 'xs',
      maxWidth: toLabelLength(160),
      isAriaHidden: false,
    });
    expect(screen.getByText('a KI title')).not.toHaveStyle({ textTransform: 'capitalize' });
  });

  it('sets aria-hidden when the shape is a button', () => {
    renderShapeLabel({
      label: 'Facts',
      count: 5,
      fontScale: 's',
      maxWidth: toLabelLength(160),
      isAriaHidden: true,
    });

    const label = screen.getByText('Facts').closest('[aria-hidden="true"]');
    expect(label).toBeInTheDocument();
  });
});
