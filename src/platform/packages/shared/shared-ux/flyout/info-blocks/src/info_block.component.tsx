/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type CSSProperties, type FunctionComponent } from 'react';
import { css } from '@emotion/react';
import {
  EuiIconTip,
  EuiText,
  EuiTextTruncate,
  euiFontSize,
  useEuiMemoizedStyles,
  useEuiTheme,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import type { InfoBlockItem } from './types';

export type InfoBlockProps = InfoBlockItem;

const styles = ({ euiTheme }: UseEuiTheme) => ({
  block: css`
    min-width: 0;
    padding: ${euiTheme.size.m};
  `,
  title: css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.xs};
    min-width: 0;
  `,
  // Links in custom values track the value's own weight.
  value: css`
    a {
      font-weight: inherit;
    }
  `,
});

/**
 * A single title/value pair; one grid cell of an `InfoBlocks` panel.
 *
 * Renders a `dt`/`dd` pair. This component must be rendered inside a `dl` element,
 * which is provided by the parent `InfoBlocks` component.
 */
export const InfoBlock: FunctionComponent<InfoBlockProps> = ({
  title,
  titleTooltip,
  value,
  size,
  color,
  id,
  'data-test-subj': dataTestSubj,
  ...rest
}) => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const memoizedStyles = useEuiMemoizedStyles(styles);
  const valueFontSize = size ? euiFontSize(euiThemeContext, size, { unit: 'px' }) : undefined;
  // Primitive values get built-in single-line truncation.
  const isTextValue = typeof value === 'string' || typeof value === 'number';

  // Inline: the font scale resolves per item, so it never repeats across blocks.
  const valueStyle: CSSProperties = valueFontSize
    ? {
        fontSize: valueFontSize.fontSize,
        lineHeight: valueFontSize.lineHeight,
        fontWeight: euiTheme.font.weight.semiBold,
      }
    : { fontWeight: euiTheme.font.weight.bold };

  return (
    <div {...rest} data-test-subj={dataTestSubj ?? 'infoBlock'} css={memoizedStyles.block}>
      <dt css={titleTooltip ? memoizedStyles.title : undefined}>
        {titleTooltip ? (
          // EuiTextTruncate measures its container, which has no width beside the icon in a flex
          // row, so it collapses to nothing. Plain CSS ellipsis keeps the label visible.
          <EuiText
            size="xs"
            color="subdued"
            css={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </EuiText>
        ) : (
          <EuiText size="xs" color="subdued">
            <EuiTextTruncate text={title} />
          </EuiText>
        )}
        {titleTooltip ? (
          <EuiIconTip
            type="question"
            size="s"
            color="subdued"
            content={titleTooltip}
            aria-label={titleTooltip}
            iconProps={{ 'data-test-subj': 'infoBlockTitleTooltip' }}
          />
        ) : null}
      </dt>
      <dd>
        <EuiText size="s" color={color} css={memoizedStyles.value} style={valueStyle}>
          {/* Values are often identifiers, where both ends carry meaning. */}
          {isTextValue ? (
            <EuiTextTruncate
              data-test-subj="infoBlockValue"
              text={String(value)}
              truncation="middle"
            />
          ) : (
            value
          )}
        </EuiText>
      </dd>
    </div>
  );
};
