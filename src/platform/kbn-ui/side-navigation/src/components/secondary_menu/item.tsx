/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { ReactNode } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiIcon,
  EuiToolTip,
  useEuiButtonColorCSS,
  useEuiTheme,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import { css } from '@emotion/react';

import type { SecondaryMenuItem } from '../../../types';
import { BetaBadge } from '../beta_badge';
import { useHighContrastModeStyles } from '../../hooks/use_high_contrast_mode_styles';
import { useScrollToActive } from '../../hooks/use_scroll_to_active';
import { useLabelMarquee } from '../../hooks/use_label_marquee';
import { NAVIGATION_SELECTOR_PREFIX, TOOLTIP_OFFSET } from '../../constants';

export interface SecondaryMenuItemProps extends Omit<SecondaryMenuItem, 'href'> {
  children: ReactNode;
  hasSubmenu?: boolean;
  href?: string;
  iconType?: IconType;
  isCurrent?: boolean;
  isHighlighted: boolean;
  isNew?: boolean;
  onClick?: () => void;
  testSubjPrefix?: string;
}

/**
 * `EuiButtonEmpty` is used for consistency with the component library. When highlighted, it
 * takes `EuiButton`'s colors instead of switching components, so the item does not remount.
 */
export const SecondaryMenuItemComponent = ({
  action,
  badgeType,
  children,
  hasSubmenu,
  href,
  iconType,
  id,
  isCurrent,
  isExternal,
  isHighlighted,
  isNew = false,
  testSubjPrefix,
  ...props
}: SecondaryMenuItemProps): JSX.Element => {
  const { euiTheme } = useEuiTheme();
  const highlightedColorStyles = useEuiButtonColorCSS({ display: 'base' }).primary;
  const highContrastModeStyles = useHighContrastModeStyles();
  const activeItemRef = useScrollToActive<HTMLLIElement>(isCurrent);
  const resolvedTestSubjPrefix = testSubjPrefix ?? `${NAVIGATION_SELECTOR_PREFIX}-secondaryItem`;

  const iconSide = iconType ? 'left' : 'right';
  const iconProps = {
    iconSide: iconSide as 'left' | 'right',
    iconType: isExternal ? 'external' : iconType,
    ...(isExternal && { target: '_blank' }),
  };
  const submenuIconClassName = `${NAVIGATION_SELECTOR_PREFIX}-submenuIcon`;
  const actionClassName = `${NAVIGATION_SELECTOR_PREFIX}-secondaryItemAction`;

  const buttonStyles = css`
    font-weight: ${isHighlighted ? euiTheme.font.weight.semiBold : euiTheme.font.weight.regular};
    // 6px comes from Figma, no token
    padding: 6px ${euiTheme.size.s};
    ${action ? `padding-inline-end: ${euiTheme.size.xl};` : ''}
    width: 100%;

    > span {
      justify-content: ${iconSide === 'left' ? 'flex-start' : 'space-between'};
    }

    svg:not(.euiBetaBadge__icon):not(.${submenuIconClassName}) {
      color: ${iconSide === 'right' ? euiTheme.colors.textDisabled : 'inherit'};
    }

    --high-contrast-hover-indicator-color: ${isHighlighted
      ? euiTheme.colors.textPrimary
      : euiTheme.colors.textParagraph};
    ${highContrastModeStyles};
  `;

  const labelAndBadgeStyles = css`
    align-items: center;
    display: flex;
    flex: 1;
    gap: ${euiTheme.size.xs};
    min-width: 0;
  `;

  const submenuIconStyles = css`
    flex-shrink: 0;
    margin-left: auto;
    opacity: 0.6;
  `;

  // Revealed on hover and focus, like row actions.
  const actionItemStyles = css`
    position: relative;

    &:not(:hover):not(:focus-within) .${actionClassName} {
      opacity: 0;
    }
  `;

  const actionStyles = css`
    position: absolute;
    inset-block-start: 50%;
    inset-inline-end: ${euiTheme.size.xs};
    transform: translateY(-50%);
  `;

  /* Always show non-new badges. Show new ones if isNew check allows it
  badgeType might be undefined for primary items with new secondary items,
  we still want to show the new badge in nested menu if the child item is new */
  const getBadge = () => {
    if (badgeType && badgeType !== 'new') return <BetaBadge type={badgeType} />;
    if (isNew) return <BetaBadge type="new" />;
  };
  const badge = getBadge();

  const {
    isOverflowing: isLabelOverflowing,
    labelProps,
    trackProps,
  } = useLabelMarquee({
    gutter: euiTheme.size.s,
    isLabelFirst: !iconType,
    isLabelLast: !badge && !hasSubmenu && !isExternal,
  });

  const content = (
    <div css={labelAndBadgeStyles}>
      <span {...labelProps}>
        <span {...trackProps}>{children}</span>
      </span>
      {badge}
      {hasSubmenu && (
        <EuiIcon
          aria-hidden={true}
          className={submenuIconClassName}
          color={euiTheme.colors.textDisabled}
          css={submenuIconStyles}
          size="m"
          type="chevronSingleRight"
        />
      )}
    </div>
  );

  return (
    <li ref={activeItemRef} role="none" css={action && actionItemStyles}>
      {/* Always rendered so the measured label never remounts; empty content never shows. */}
      <EuiToolTip
        content={isLabelOverflowing ? children : undefined}
        disableScreenReaderOutput
        display="block"
        offset={TOOLTIP_OFFSET}
        position="right"
        repositionOnScroll
      >
        <EuiButtonEmpty
          id={id}
          aria-current={isCurrent ? 'page' : undefined}
          color={isHighlighted ? 'primary' : 'text'}
          css={[isHighlighted && highlightedColorStyles, buttonStyles]}
          data-highlighted={isHighlighted ? 'true' : 'false'}
          data-test-subj={`${resolvedTestSubjPrefix}-${id}`}
          href={hasSubmenu ? undefined : href}
          size="s"
          textProps={false}
          {...iconProps}
          {...props}
        >
          {content}
        </EuiButtonEmpty>
      </EuiToolTip>
      {action && (
        <span className={actionClassName} css={actionStyles}>
          <EuiToolTip content={action.label} disableScreenReaderOutput position="right">
            <EuiButtonIcon
              aria-label={action.label}
              color="text"
              data-test-subj={`${resolvedTestSubjPrefix}-${id}-action`}
              iconType={action.iconType}
              onClick={action.onClick}
              size="xs"
            />
          </EuiToolTip>
        </span>
      )}
    </li>
  );
};
