/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiTextColor,
  euiTextTruncate,
  useEuiFontSize,
  useEuiTheme,
} from '@elastic/eui';
import { FormattedNumber } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import { ZOOM_CSS_VARIABLE } from '../../../constants';
import type { ShapeStyle } from './shape_node_base';

export interface ShapeLabelProps {
  label: string;
  count: number | undefined;
  fontScale: ShapeStyle['labelFontScale'];
  maxWidth: string;
  /** Distance from the top of the node box. */
  top?: string;
  isCapitalized?: boolean;
  isAriaHidden: boolean;
}

export const ShapeLabel = ({
  label,
  count,
  fontScale,
  maxWidth,
  top = '100%',
  isCapitalized = false,
  isAriaHidden,
}: ShapeLabelProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { fontSize } = useEuiFontSize(fontScale);

  const containerCss = css({
    position: 'absolute',
    top,
    left: '50%',
    transformOrigin: '0 0',
    // Scale first so translateX(-50%) centers the visual width.
    transform: `scale(calc(1 / var(${ZOOM_CSS_VARIABLE}))) translateX(-50%)`,
    paddingTop: '0.5em',
    // The space left in the node box is in flow units, so it must not cap the width.
    width: 'max-content',
    maxWidth,
    fontSize,
    fontWeight: euiTheme.font.weight.semiBold,
    color: euiTheme.colors.textHeading,
    // In em so it follows the label font; EuiFlexGroup gutters are fixed rem.
    gap: '0.5em',
  });

  // EuiFlexItem is `display: flex`, where text-overflow has no effect, so truncate a child instead.
  const nameCss = css`
    ${euiTextTruncate()}
  `;

  const countCss = css({
    fontWeight: euiTheme.font.weight.regular,
    flexShrink: 0,
  });

  return (
    <EuiFlexGroup
      component="span"
      responsive={false}
      gutterSize="none"
      alignItems="baseline"
      wrap={false}
      css={containerCss}
      aria-hidden={isAriaHidden ? true : undefined}
    >
      <EuiFlexItem component="span" grow={false} css={css({ minWidth: 0 })}>
        <span css={[nameCss, isCapitalized && kiLabelCapitalizeCss]}>{label}</span>
      </EuiFlexItem>
      {count !== undefined ? (
        <EuiFlexItem component="span" grow={false} css={countCss}>
          <EuiTextColor color="subdued">
            <FormattedNumber value={count} />
          </EuiTextColor>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
