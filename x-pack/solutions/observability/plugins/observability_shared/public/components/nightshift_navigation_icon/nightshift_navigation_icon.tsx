/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css, keyframes, type Interpolation, type Theme } from '@emotion/react';
import type { EuiIconProps, EuiThemeComputed } from '@elastic/eui';
import { euiCanAnimate, EuiIcon, useEuiTheme } from '@elastic/eui';
import React, { useMemo } from 'react';

export interface NightshiftMarkIconProps {
  size?: number;
  className?: string;
  /** Align with adjacent text in badges and inline labels. */
  inline?: boolean;
}

/** Nightshift product mark used in the landing hero and significant-event flyout badge. */
export function NightshiftMarkIcon({
  size = 20,
  className,
  inline = false,
}: NightshiftMarkIconProps): React.ReactElement {
  return (
    <EuiIcon
      type="productNightshift"
      aria-hidden
      className={className}
      css={css`
        display: ${inline ? 'inline-block' : 'block'};
        flex-shrink: 0;
        height: ${size}px;
        vertical-align: ${inline ? 'middle' : 'initial'};
        width: ${size}px;
      `}
    />
  );
}

/** On hover, while the nav item is not selected, the sparkles twinkle and the moon tilts. */
const nightshiftTilt = keyframes`
  0% {
    transform: rotate(0deg);
  }

  50% {
    transform: rotate(-12deg);
  }

  100% {
    transform: rotate(0deg);
  }
`;

const nightshiftSparkleTwinkle = keyframes`
  0% {
    opacity: 1;
    transform: scale(1);
  }

  25% {
    opacity: 0.10;
    transform: scale(0.85);
  }

  50% {
    opacity: 1;
    transform: scale(1);
  }

  100% {
    opacity: 1;
    transform: scale(1);
  }
`;

const getNightshiftHoverStyles = (euiTheme: EuiThemeComputed) => {
  const beat = euiTheme.animation.normal ?? '250ms';
  const extraSlow = euiTheme.animation.extraSlow ?? '500ms';
  const cycle = `calc(${extraSlow} * 2)`;
  const secondSparkleDelay = `calc(${beat} - ${extraSlow} * 2)`;
  const sparkleEasing = euiTheme.animation.resistance ?? 'cubic-bezier(0.34, 1.56, 0.64, 1)';

  const nightshiftHoverStyles = css`
    .nightshiftMoon {
      transform-origin: 8px 8px;
    }

    .nightshiftSparkle {
      transform-box: fill-box;
      transform-origin: center;
    }

    ${euiCanAnimate} {
      [data-highlighted='false']:hover & .nightshiftMoon {
        animation: ${nightshiftTilt} ${cycle} linear infinite;
      }

      [data-highlighted='false']:hover & .nightshiftSparkle {
        animation: ${nightshiftSparkleTwinkle} ${cycle} ${sparkleEasing} infinite;
      }

      [data-highlighted='false']:hover & .nightshiftSparkle.nightshiftSparkleSecond {
        animation-delay: ${secondSparkleDelay};
      }
    }
  `;

  return nightshiftHoverStyles;
};

interface ProductNightshiftIconProps extends React.SVGProps<SVGSVGElement> {
  css?: Interpolation<Theme>;
  title?: string;
  titleId?: string;
}

const ProductNightshiftIcon = ({
  css: cssProp,
  title,
  titleId,
  ...props
}: ProductNightshiftIconProps) => {
  const { euiTheme } = useEuiTheme();
  const hoverStyles = useMemo(() => getNightshiftHoverStyles(euiTheme), [euiTheme]);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      aria-labelledby={titleId}
      {...props}
      css={[cssProp, hoverStyles]}
    >
      {title ? <title id={titleId}>{title}</title> : null}
      <path
        className="nightshiftMoon"
        d="M4.502 1.935a1 1 0 0 1 1.5.89L6 3a7 7 0 0 0 7.175 6.998 1 1 0 0 1 .89 1.5 7 7 0 1 1-9.563-9.563M2 8a6 6 0 0 0 11.198 2.998L13 11a8 8 0 0 1-7.998-8.2A6 6 0 0 0 2 8"
        fill="currentColor"
      />
      <path
        className="nightshiftSparkle nightshiftSparkleSecond"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M13 1.5a.5.5 0 0 0-1 0c0 .42-.13 1.061-.506 1.583-.357.496-.957.917-1.994.917a.5.5 0 0 0 0 1c1.037 0 1.637.42 1.994.917C11.87 6.44 12 7.08 12 7.5a.5.5 0 0 0 1 0c0-.42.13-1.061.506-1.583.357-.496.957-.917 1.994-.917a.5.5 0 0 0 0-1c-1.037 0-1.637-.42-1.994-.917A2.85 2.85 0 0 1 13 1.5m.584 3a3.1 3.1 0 0 1-.89-.833 3 3 0 0 1-.194-.302 3 3 0 0 1-.194.302 3.1 3.1 0 0 1-.89.833 3.1 3.1 0 0 1 .89.833q.106.149.194.302.088-.153.194-.302a3.1 3.1 0 0 1 .89-.833"
        fill="currentColor"
      />
      <path
        className="nightshiftSparkle"
        d="M7.99 2.4a.5.5 0 0 0-.39-.39l-.2-.02a.5.5 0 0 1 0-.98l.2-.02A.5.5 0 0 0 8 .5a.5.5 0 0 1 1 0 .5.5 0 0 0 .4.49l.2.02a.5.5 0 0 1 0 .98l-.2.02a.5.5 0 0 0-.39.39l-.02.2a.5.5 0 0 1-.98 0z"
        fill="currentColor"
      />
    </svg>
  );
};

export const NightshiftNavigationIcon = ({
  size = 'm',
  className,
  ...rest
}: Omit<EuiIconProps, 'type'>): React.ReactElement => {
  // Passed through EuiIcon, so the svg keeps the nav icon's size and color.
  if (className?.split(' ').includes('euiIcon')) {
    return <ProductNightshiftIcon className={className} {...rest} />;
  }

  return <EuiIcon type={ProductNightshiftIcon} className={className} size={size} {...rest} />;
};
