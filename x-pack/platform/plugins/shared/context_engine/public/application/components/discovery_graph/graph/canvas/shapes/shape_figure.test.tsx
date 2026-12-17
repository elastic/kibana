/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, transparentize } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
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

  it('forwards a distinct aria-label on interactive diamond shapes', () => {
    renderShapeFigure({
      shape: 'diamond',
      color: '#111',
      borderWidth: '2px',
      isInteractive: true,
      'aria-label': 'Diamond node',
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
    });

    expect(screen.getByRole('button', { name: 'Diamond node' })).toBeInTheDocument();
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

  it('forwards mouse enter and leave on the interactive button', () => {
    const onMouseEnter = jest.fn();
    const onMouseLeave = jest.fn();
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: true,
      'aria-label': 'Hover shape',
      onMouseEnter,
      onMouseLeave,
    });

    const button = screen.getByRole('button', { name: 'Hover shape' });
    fireEvent.mouseEnter(button);
    fireEvent.mouseLeave(button);
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
    expect(onMouseLeave).toHaveBeenCalledTimes(1);
  });

  it('forwards mouse enter and leave on the non-interactive div', () => {
    const onMouseEnter = jest.fn();
    const onMouseLeave = jest.fn();
    renderShapeFigure({
      shape: 'diamond',
      color: '#000',
      borderWidth: '1px',
      isInteractive: false,
      'data-test-subj': SHAPE_ELEMENT_TEST_SUBJ,
      onMouseEnter,
      onMouseLeave,
    });

    const shapeDiv = screen.getByTestId(SHAPE_ELEMENT_TEST_SUBJ);
    fireEvent.mouseEnter(shapeDiv);
    fireEvent.mouseLeave(shapeDiv);
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
    expect(onMouseLeave).toHaveBeenCalledTimes(1);
  });

  it('forwards focus, blur, and aria-describedby on the interactive button', async () => {
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    const user = userEvent.setup();
    renderShapeFigure({
      shape: 'circle',
      color: '#000',
      borderWidth: '1px',
      isInteractive: true,
      'aria-label': 'Focus shape',
      'aria-describedby': 'hover-card-id',
      onFocus,
      onBlur,
    });

    const button = screen.getByRole('button', { name: 'Focus shape' });
    expect(button).toHaveAttribute('aria-describedby', 'hover-card-id');

    await user.tab();
    expect(button).toHaveFocus();
    expect(onFocus).toHaveBeenCalledTimes(1);

    await user.tab();
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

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
