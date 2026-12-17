/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useRef, type MouseEvent } from 'react';
import { EuiBadge, EuiHeaderLink, EuiHideFor, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { upperFirst } from 'lodash';
import { css } from '@emotion/react';
import {
  createReturnFocus,
  getAppMenuEbtDomProps,
  getIsSelectedColor,
  getLinkProps,
  getTooltip,
  isDisabled,
} from '../utils';
import { AppMenuPopover } from './app_menu_popover';
import { SplitButtonWithNotification } from './split_button_with_notification';
import type { AppMenuItemType, AppMenuSplitButtonProps } from '../types';
import { asPlainText } from '../as_plain_text';
import { getAppMenuItemTestSubj } from '../test_subjects';

type AppMenuItemProps = AppMenuItemType & {
  isPopoverOpen: boolean;
  onPopoverToggle: () => void;
  onPopoverClose: () => void;
};

export const AppMenuItem = ({
  run,
  id,
  htmlId,
  label,
  testId,
  ebt,
  iconType,
  iconSide,
  disableButton,
  href,
  target,
  isLoading,
  isSelected,
  tooltipContent,
  tooltipTitle,
  items,
  isPopoverOpen,
  hidden,
  popoverWidth,
  popoverTestId,
  searchable,
  searchPlaceholder,
  badge,
  onPopoverToggle,
  onPopoverClose,
  ...rest
}: AppMenuItemProps) => {
  const { euiTheme } = useEuiTheme();

  const itemText = upperFirst(asPlainText(label));
  const { title, content } = getTooltip({ tooltipContent, tooltipTitle });
  const showTooltip = Boolean(content || title);
  const hasItems = items && items.length > 0;
  const splitButtonProps: AppMenuSplitButtonProps | undefined =
    'splitButtonProps' in rest ? rest.splitButtonProps : undefined;
  const splitButtonItems =
    splitButtonProps && 'items' in splitButtonProps ? splitButtonProps.items : undefined;
  const hasSplitItems = Boolean(splitButtonItems && splitButtonItems.length > 0);
  const anchorDomElementRef = useRef<HTMLElement | null>(null);

  const handleClick = (event: MouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    if (isDisabled(disableButton) || splitButtonProps?.isMainButtonDisabled) return;

    if (hasItems) {
      anchorDomElementRef.current = event.currentTarget;
      onPopoverToggle();
      return;
    }

    const triggerElement = event.currentTarget;
    run?.({
      triggerElement,
      returnFocus: createReturnFocus(triggerElement),
    });
  };

  const handleSecondaryButtonClick = (event: MouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    if (isDisabled(splitButtonProps?.isSecondaryButtonDisabled)) return;

    if (hasSplitItems) {
      anchorDomElementRef.current = event.currentTarget;
      onPopoverToggle();
      return;
    }

    const triggerElement = event.currentTarget;
    if (splitButtonProps && 'run' in splitButtonProps) {
      splitButtonProps.run?.({
        triggerElement,
        returnFocus: createReturnFocus(triggerElement),
      });
    }
  };

  const linkProps =
    href && run ? getLinkProps({ href, onClick: handleClick }) : { onClick: handleClick };

  const showAsSelected = hasItems ? isPopoverOpen : Boolean(isSelected);

  const buttonCss = css`
    background-color: ${
      showAsSelected
        ? getIsSelectedColor({
            color: 'text',
            euiTheme,
            isFilled: false,
          })
        : undefined
    };
    ${
      searchable
        ? `
        max-width: 240px;
        .euiButtonEmpty__text {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
      `
        : ''
    }
  `;

  const splitButton = splitButtonProps ? (
    <SplitButtonWithNotification
      secondaryButtonAriaLabel={splitButtonProps.secondaryButtonAriaLabel}
      isMainButtonDisabled={splitButtonProps.isMainButtonDisabled}
      isSecondaryButtonDisabled={splitButtonProps.isSecondaryButtonDisabled}
      secondaryButtonTooltipContent={splitButtonProps.secondaryButtonTooltipContent}
      showNotificationIndicator={splitButtonProps.showNotificationIndicator}
      notificationIndicatorTooltipContent={splitButtonProps.notificationIndicatorTooltipContent}
      id={htmlId}
      data-test-subj={testId || getAppMenuItemTestSubj(id)}
      {...getAppMenuEbtDomProps(ebt)}
      iconType={iconType}
      label={itemText}
      isDisabled={isDisabled(disableButton)}
      isLoading={isLoading}
      isSelected={isPopoverOpen}
      onClick={handleClick}
      onSecondaryButtonClick={handleSecondaryButtonClick}
      aria-haspopup={hasSplitItems ? 'menu' : undefined}
    />
  ) : null;

  const headerLink = (
    <EuiHeaderLink
      id={htmlId}
      data-test-subj={testId || getAppMenuItemTestSubj(id)}
      {...getAppMenuEbtDomProps(ebt)}
      iconType={iconType}
      isDisabled={isDisabled(disableButton)}
      href={href}
      target={href ? target : undefined}
      isLoading={isLoading}
      size="s"
      iconSide={iconSide ?? 'left'}
      iconSize="m"
      color="text"
      aria-haspopup={hasItems ? 'menu' : undefined}
      isSelected={showAsSelected}
      css={buttonCss}
      {...linkProps}
    >
      {itemText}
    </EuiHeaderLink>
  );

  const buttonComponent = (
    <EuiHideFor sizes={hidden ?? 'none'}>
      {badge ? (
        <span
          css={css`
            display: inline-flex;
            align-items: center;
            gap: ${euiTheme.size.s};
          `}
        >
          <EuiBadge color={badge.color} data-test-subj={badge['data-test-subj']}>
            {badge.label}
          </EuiBadge>
          {splitButton ?? headerLink}
        </span>
      ) : (
        (splitButton ?? headerLink)
      )}
    </EuiHideFor>
  );

  /**
   * There is an issue with passing down a button wrapped in a tooltip to popover.
   * Because of that, popover has its own tooltip handling.
   * So we only wrap in tooltip if there are no items (no popover).
   */
  const button =
    showTooltip && !hasItems && !splitButtonProps ? (
      <EuiToolTip content={content} title={title}>
        {buttonComponent}
      </EuiToolTip>
    ) : (
      buttonComponent
    );

  if (hasItems) {
    return (
      <AppMenuPopover
        items={items}
        anchorElement={button}
        anchorDomElement={anchorDomElementRef.current ?? undefined}
        tooltipContent={content}
        tooltipTitle={title}
        isOpen={isPopoverOpen}
        popoverWidth={popoverWidth}
        popoverTestId={popoverTestId}
        searchable={searchable}
        searchPlaceholder={searchPlaceholder}
        onClose={onPopoverClose}
      />
    );
  }

  if (hasSplitItems && splitButtonItems) {
    return (
      <AppMenuPopover
        items={splitButtonItems}
        anchorElement={button}
        anchorDomElement={anchorDomElementRef.current ?? undefined}
        isOpen={isPopoverOpen}
        popoverWidth={popoverWidth}
        popoverTestId={popoverTestId}
        anchorPosition="downRight"
        repositionToCrossAxis={false}
        onClose={onPopoverClose}
      />
    );
  }

  return button;
};
