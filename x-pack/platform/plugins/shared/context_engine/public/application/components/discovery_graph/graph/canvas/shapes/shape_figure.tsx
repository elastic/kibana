/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize } from '@elastic/eui';
import { css, type CSSObject } from '@emotion/react';
import React, { type FocusEventHandler, type MouseEventHandler } from 'react';
import type { NodeShape } from '../../levels';

export type FigureShape = Exclude<NodeShape, 'dot'>;

export const isFigureShape = (shape: NodeShape): shape is FigureShape => shape !== 'dot';

interface ShapePreset {
  backgroundAlpha: number;
  hoverBackgroundAlpha: number;
  borderAlpha: number;
  geometry: CSSObject;
}

const SHAPE_PRESETS: Record<FigureShape, ShapePreset> = {
  circle: {
    backgroundAlpha: 0.06,
    hoverBackgroundAlpha: 0.12,
    borderAlpha: 0.55,
    geometry: {
      width: '100%',
      height: '100%',
      borderRadius: '50%',
    },
  },
  diamond: {
    backgroundAlpha: 0.14,
    hoverBackgroundAlpha: 0.26,
    borderAlpha: 0.75,
    // A square rotated 45deg whose corners touch the node box.
    geometry: {
      position: 'absolute',
      inset: 0,
      margin: 'auto',
      width: `${Math.SQRT1_2 * 100}%`,
      height: `${Math.SQRT1_2 * 100}%`,
      transform: 'rotate(45deg)',
    },
  },
};

export interface ShapeFigureProps {
  shape: FigureShape;
  color: string;
  /** Any CSS length. Canvas nodes pass a zoom-compensated one, the legend a plain one. */
  borderWidth: string;
  /** CSS length of the square box. Default '100%'. */
  size?: string;
  /** Renders a <button> with a hover tint instead of a <div>. */
  isInteractive?: boolean;
  /** Override the per-shape default alphas. */
  borderAlpha?: number;
  backgroundAlpha?: number;
  /** Receives the styles of a caller's Emotion `css` prop. */
  className?: string;
  'aria-label'?: string;
  /** Hides the whole figure from assistive tech. Do not combine with `isInteractive`. */
  'aria-hidden'?: boolean | 'true' | 'false';
  /** Set on the shape element: the <button> or the <div>, not the sizing root. */
  'data-test-subj'?: string;
  /** Only set on the interactive <button>, the plain <div> is not focusable. */
  'aria-describedby'?: string;
  onMouseEnter?: MouseEventHandler<HTMLElement>;
  onMouseLeave?: MouseEventHandler<HTMLElement>;
  /** Only wired to the interactive <button>, the plain <div> is not focusable. */
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
}

export const ShapeFigure = ({
  shape,
  color,
  borderWidth,
  size = '100%',
  isInteractive = false,
  borderAlpha: borderAlphaOverride,
  backgroundAlpha: backgroundAlphaOverride,
  className,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  'data-test-subj': dataTestSubj,
  'aria-describedby': ariaDescribedBy,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
}: ShapeFigureProps): React.ReactElement => {
  const preset = SHAPE_PRESETS[shape];
  const borderAlpha = borderAlphaOverride ?? preset.borderAlpha;
  const backgroundAlpha = backgroundAlphaOverride ?? preset.backgroundAlpha;

  const rootCss = css({
    position: 'relative',
    width: size,
    height: size,
    flexShrink: 0,
  });

  const shapeCss = css(preset.geometry, {
    boxShadow: `inset 0 0 0 ${borderWidth} ${transparentize(color, borderAlpha)}`,
    backgroundColor: transparentize(color, backgroundAlpha),
    ...(isInteractive && {
      '&:hover': { backgroundColor: transparentize(color, preset.hoverBackgroundAlpha) },
    }),
  });

  const shapeElement = isInteractive ? (
    <button
      type="button"
      css={shapeCss}
      className={className}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      data-test-subj={dataTestSubj}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  ) : (
    <div
      css={shapeCss}
      className={className}
      data-test-subj={dataTestSubj}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    />
  );

  return (
    <div css={rootCss} aria-hidden={ariaHidden}>
      {shapeElement}
    </div>
  );
};
