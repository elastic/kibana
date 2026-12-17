/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, transparentize } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { FigureShape } from './shape_figure';
import { ShapeFigure } from './shape_figure';

const SHAPE_ELEMENT_TEST_SUBJ = 'contextShapeFigureElement';

const PRESET_ALPHAS: Record<FigureShape, { backgroundAlpha: number; borderAlpha: number }> = {
  circle: { backgroundAlpha: 0.06, borderAlpha: 0.55 },
  diamond: { backgroundAlpha: 0.14, borderAlpha: 0.75 },
};

const renderShapeFigure = (props: React.ComponentProps<typeof ShapeFigure>) =>
  render(
    <EuiProvider>
      <ShapeFigure {...props} />
    </EuiProvider>
  );

const getShapeRoot = (shapeElement: HTMLElement): HTMLElement => {
  const { parentElement } = shapeElement;
  if (parentElement === null) {
    throw new Error('Expected shape element to have a root parent');
  }
  return parentElement;
};

describe('ShapeFigure', () => {
  it('renders a button with aria-label when isInteractive', () => {
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: true,
      'aria-label': 'Test shape',
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    expect(screen.getByRole('button', { name: 'Test shape' })).toBe(
      screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ)
    );
  });

  it('renders a div without a button when not interactive', () => {
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: false,
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    expect(screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ).tagName).toBe('DIV');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each<FigureShape>(['circle', 'diamond'])(
    'applies preset geometry and transparentized colors for %s',
    (shape) => {
      const color = '#336699';
      const borderWidth = '2px';
      const { backgroundAlpha, borderAlpha } = PRESET_ALPHAS[shape];

      renderShapeFigure({
        shape,
        color,
        borderWidth,
        'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
      });

      const shapeElement = screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ);
      const expectedBackground = transparentize(color, backgroundAlpha);
      const expectedBorderColor = transparentize(color, borderAlpha);

      if (shape === 'circle') {
        expect(shapeElement).toHaveStyle({
          borderRadius: '50%',
          backgroundColor: expectedBackground,
        });
      } else {
        expect(shapeElement).toHaveStyle({
          transform: 'rotate(45deg)',
          backgroundColor: expectedBackground,
        });
      }

      expect(shapeElement).toHaveStyle({
        boxShadow: `inset 0 0 0 ${borderWidth} ${expectedBorderColor}`,
      });
    }
  );

  it('uses borderAlpha and backgroundAlpha overrides instead of shape presets', () => {
    const color = '#112233';
    const borderWidth = '1px';
    const borderAlpha = 0.2;
    const backgroundAlpha = 0.4;

    renderShapeFigure({
      shape: 'circle',
      color,
      borderWidth,
      borderAlpha,
      backgroundAlpha,
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    const shapeElement = screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ);
    expect(shapeElement).toHaveStyle({
      backgroundColor: transparentize(color, backgroundAlpha),
      boxShadow: `inset 0 0 0 ${borderWidth} ${transparentize(color, borderAlpha)}`,
    });
  });

  it('sets root width and height from the size prop', () => {
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      size: '18px',
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    const root = getShapeRoot(screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ));
    expect(root).toHaveStyle({ width: '18px', height: '18px' });
  });

  it('sets aria-hidden on the root sizing wrapper', () => {
    renderShapeFigure({
      shape: 'diamond',
      color: '#000',
      borderWidth: '1px',
      'aria-hidden': true,
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    const shapeElement = screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ);
    const root = getShapeRoot(shapeElement);

    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(shapeElement.closest('[aria-hidden="true"]')).toBe(root);
  });

  it.each([
    { isInteractive: true, ariaLabel: 'Interactive figure' },
    { isInteractive: false },
  ] as const)(
    'places data-test-subj on the shape element when isInteractive is $isInteractive',
    ({ isInteractive, ...rest }) => {
      renderShapeFigure({
        shape: 'circle',
        color: '#000',
        borderWidth: '1px',
        isInteractive,
        ...(isInteractive ? { 'aria-label': rest.ariaLabel } : {}),
        'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
      });

      expect(screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ)).toBeInTheDocument();
    }
  );

  it('does not forward aria-describedby or focus handlers on the non-interactive div', async () => {
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    const user = userEvent.setup();
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: false,
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
      'aria-describedby': 'hover-card-id',
      onFocus,
      onBlur,
    });

    expect(screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ)).not.toHaveAttribute('aria-describedby');
    await user.tab();
    expect(onFocus).not.toHaveBeenCalled();
    expect(onBlur).not.toHaveBeenCalled();
  });
});
