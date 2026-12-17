/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * This contract is declarative on purpose: apps describe what to show (text, options, callbacks),
 * and the menu decides how it looks. Do not add `ReactNode`, `ReactElement`, JSX, or render-prop
 * fields here. They let every app paint its own UI, and the menu stops looking like one component.
 * The renderer also coerces text to plain strings and drops undeclared keys, see "Strict props" in
 * this package's README.
 *
 * When the existing props cannot express something, add a new declarative field for it rather
 * than a slot for arbitrary content.
 */

import type { EuiBadgeProps, EuiHideForProps, EuiSwitchProps, IconType } from '@elastic/eui';
import type { SplitButtonWithNotificationProps } from './components/split_button_with_notification';

/**
 * Parameters passed to AppMenuRunAction
 */
export interface AppMenuRunActionParams {
  /**
   * The HTML element that triggered the action. Do not use this to open popovers. Use `items` property to define popover items instead.
   */
  triggerElement: HTMLElement;
  /**
   * Returns focus to the originating app menu control (or an internal fallback such as
   * the overflow button). This is useful when a run action opens and later closes a
   * modal/flyout/dialog that should restore keyboard focus.
   */
  returnFocus: () => void;
  /**
   * Generic context object that can be used to pass additional data to the run action.
   * Consumers can extend this to add custom properties as needed.
   */
  context?: Record<string, unknown>;
}

/**
 * Type for the function that runs when an app menu item is clicked
 * @param params - Optional parameters object
 */
export type AppMenuRunAction = (params?: AppMenuRunActionParams) => void;

/**
 * Subset of SplitButtonWithNotificationProps.
 */
type BaseSplitProps = Pick<
  SplitButtonWithNotificationProps,
  | 'isMainButtonLoading'
  | 'isMainButtonDisabled'
  | 'isSecondaryButtonDisabled'
  | 'secondaryButtonAriaLabel'
  | 'secondaryButtonTooltipContent'
  | 'iconType'
  | 'showNotificationIndicator'
  | 'notificationIndicatorTooltipContent'
>;

type AppMenuSecondarySplitButton = BaseSplitProps & {
  /**
   * Icon for the secondary button. Defaults to a chevron.
   */
  secondaryButtonIconType?: IconType;
  /**
   * Sub-items to show in a popover when the item is clicked. Only used if `run` is not provided.
   */
  items?: never;
  /**
   * Function to run when the item is clicked. Only used if `items` is not provided.
   */
  run: AppMenuRunAction;
};

type AppMenuSecondarySplitButtonWithPopover = BaseSplitProps & {
  /**
   * The secondary button always shows a chevron when it opens a popover.
   */
  secondaryButtonIconType?: never;
  /**
   * Sub-items to show in a popover when the item is clicked. Only used if `run` is not provided.
   */
  items: AppMenuPopoverItem[];
  /**
   * Function to run when the item is clicked. Only used if `items` is not provided.
   */
  run?: never;
};

/**
 * Subset of SplitButtonWithNotificationProps.
 */
export type AppMenuSplitButtonProps =
  | AppMenuSecondarySplitButton
  | AppMenuSecondarySplitButtonWithPopover;

/**
 * Optional Event-Based Telemetry (EBT) click attributes for an app menu control.
 * Rendered as `data-ebt-*` DOM attributes so core click tracking can collect them.
 *
 * `data-ebt-element` is always set to `appMenu` by the renderer — plugins only supply
 * `action` (and optional `detail`).
 *
 * Prefer action values from `@kbn/ebt-click` (`EBT_CLICK_ACTIONS` / plugin-local constants).
 * Shape intentionally omits a hard dependency on that package (this package is Kibana-agnostic).
 */
export interface AppMenuEbtAttrs {
  /**
   * User intent for the click. Maps to `data-ebt-action` / `click.action`.
   */
  action: string;
  /**
   * Optional extra context. Maps to `data-ebt-detail` / `click.detail`.
   */
  detail?: string;
}

interface AppMenuItemBase {
  /**
   * A unique, internal identifier for the item.
   */
  id: string;
  /**
   * A unique identifier for the item, used for HTML `id` attribute.
   */
  htmlId?: string;
  /**
   * The text label for the item.
   */
  label: string;
  /**
   * Optional supporting text rendered below the label. Only shown when the item is rendered
   * inside a popover menu (sub-items, static items, and items moved to the "More" menu);
   * ignored for inline top-level buttons and for the primary action button.
   */
  description?: string;
  /**
   * The icon type for the item.
   */
  iconType: IconType;
  /**
   * A unique identifier for the item, used for testing purposes. Maps to `data-test-subj` attribute.
   */
  testId?: string;
  /**
   * Optional EBT click attributes. Mapped to `data-ebt-action` and optionally
   * `data-ebt-detail` on the rendered control. `data-ebt-element` is always `appMenu`.
   */
  ebt?: AppMenuEbtAttrs;
  /**
   * Disables the button if set to `true` or a function that returns `true`.
   */
  disableButton?: boolean | (() => boolean);
  /**
   * Displays a loading indicator on the button if set to `true`.
   */
  isLoading?: boolean;
  /**
   * Tooltip content to show when hovering over the item.
   */
  tooltipContent?: string | (() => string | undefined);
  /**
   * Tooltip title to show when hovering over the item.
   */
  tooltipTitle?: string | (() => string | undefined);
  /**
   * Hides the item at the specified responsive breakpoints.
   * */
  hidden?: EuiHideForProps['sizes'];
  /**
   * Renders the item in a "pressed" visual state, for toggle-style buttons whose action
   * opens/closes a paired UI (e.g. a side panel). When the item is displayed inline it uses
   * `aria-pressed`; when it collapses into the overflow "More" popover the pressed state is
   * shown with a highlighted background.
   * Ignored for items with sub-items — those already reflect popover-open state.
   */
  isSelected?: boolean;
  /**
   * Badge rendered immediately to the left of this item when it is shown inline in the
   * header. Ignored when the item is inside the overflow menu.
   */
  badge?: {
    label: string;
    color?: EuiBadgeProps['color'];
    'data-test-subj'?: string;
  };
  /**
   * Which side of the label the icon sits on when the item is shown inline.
   * Defaults to the left.
   */
  iconSide?: 'left' | 'right';
  /**
   * When the item opens a popover, show a search field and scroll the list
   * instead of growing with every entry. Items marked `pinned` stay below the
   * list and are not filtered.
   */
  searchable?: boolean;
  /**
   * Placeholder for the popover search field. Only used when `searchable` is set.
   */
  searchPlaceholder?: string;
}

type AppMenuLinkItem = AppMenuItemBase & {
  /**
   * The HTML href attribute for the item. Only used if `items` is not provided.
   */
  href: string;
  /**
   * The HTML target attribute for the item. Only used if `items` is not provided.
   */
  target?: string;
  /**
   * Function to run when the item is clicked. Only used if `items` is not provided.
   */
  run?: AppMenuRunAction;
  /**
   * Sub-items to show in a popover when the item is clicked. Only used if `run` and `href` is not provided.
   */
  items?: never;
  /**
   * Width of the popover in pixels.
   * Only used if `run` and `href` is not provided.
   */
  popoverWidth?: never;
  /**
   * A unique identifier for the popover, used for testing purposes. Maps to `data-test-subj` attribute.
   * Only used if `run` and `href` is not provided.
   */
  popoverTestId?: never;
};

type AppMenuButtonItem = AppMenuItemBase & {
  /**
   * The HTML href attribute for the item. Only used if `items` is not provided.
   */
  href?: string;
  /**
   * The HTML target attribute for the item. Only used if `items` is not provided.
   */
  target?: string;
  /**
   * Function to run when the item is clicked. Only used if `items` is not provided.
   */
  run: AppMenuRunAction;
  /**
   * Sub-items to show in a popover when the item is clicked. Only used if `run` and `href` is not provided.
   */
  items?: never;
  /**
   * Turns the inline button into a split button. `run` stays the primary click.
   * The secondary control runs `splitButtonProps.run` or opens `splitButtonProps.items`.
   */
  splitButtonProps?: AppMenuSplitButtonProps;
  /**
   * Width of the popover in pixels. Used when `splitButtonProps.items` is provided.
   */
  popoverWidth?: number;
  /**
   * A unique identifier for the popover, used for testing purposes. Maps to `data-test-subj` attribute.
   * Used when `splitButtonProps.items` is provided.
   */
  popoverTestId?: string;
};

type AppMenuItemWithPopover = AppMenuItemBase & {
  /**
   * The HTML href attribute for the item. Only used if `items` is not provided.
   */
  href?: never;
  /**
   * The HTML target attribute for the item. Only used if `items` is not provided.
   */
  target?: never;
  /**
   * Function to run when the item is clicked. Only used if `items` is not provided.
   */
  run?: never;
  /**
   * Sub-items to show in a popover when the item is clicked. Only used if `run` and `href` is not provided.
   */
  items: AppMenuPopoverItem[];
  /**
   * Width of the popover in pixels.
   */
  popoverWidth?: number;
  /**
   * A unique identifier for the popover, used for testing purposes. Maps to `data-test-subj` attribute.
   * Only used if `run` and `href` is not provided.
   */
  popoverTestId?: string;
};

export type AppMenuItemCommon = AppMenuButtonItem | AppMenuItemWithPopover | AppMenuLinkItem;

type AppMenuItemTypeBase = AppMenuItemCommon & {
  /**
   * Order of the item in the menu. Lower numbers appear first. Defaults to 0.
   * Items with the same order preserve their array order.
   */
  order?: number;
  /**
   * Adds a separator line above or below the item when rendered inside a popover menu.
   * Ignored for top-level, non-popover items.
   */
  separator?: 'above' | 'below';
};

type AppMenuItemTopLevel = AppMenuItemTypeBase & {
  overflow?: boolean;
  isDestructive?: never;
};

type AppMenuItemOverflow = AppMenuItemTypeBase & {
  /**
   * The item will be moved to the "More" menu. Only used in top-level items, not in popover items.
   */
  overflow: true;
  /**
   * Marks the item as destructive (e.g. delete) by rendering in danger/red color.
   */
  isDestructive?: boolean;
};

/**
 * Full item type for use in `config.items` arrays.
 * Can be a top-level item or an overflow item.
 *
 */
export type AppMenuItemType = AppMenuItemTopLevel | AppMenuItemOverflow;

export type AppMenuStaticItem = AppMenuItemType & {
  /**
   * Global static items are singleton items that are registered once
   * and are shared across all app menus.
   */
  global?: boolean;
};

/**
 * Popover item type for use in `items` arrays.
 */
export type AppMenuPopoverItem = Omit<
  AppMenuItemType,
  'iconType' | 'hidden' | 'popoverWidth' | 'overflow'
> & {
  /**
   * The icon type for the item.
   */
  iconType?: IconType;
  /**
   * Optional badge text displayed after the label (e.g. "New").
   * Rendered as an inline EuiBadge next to the item name.
   */
  labelBadgeText?: string;
  /**
   * When the parent popover is searchable, this item stays visible under the
   * scrolling list and is excluded from the search filter.
   */
  pinned?: boolean;
};

export interface AppMenuSwitch {
  id: string;
  label: string;
  labelProps?: Omit<NonNullable<EuiSwitchProps['labelProps']>, 'css'>;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tooltipContent?: string | (() => string | undefined);
  tooltipTitle?: string | (() => string | undefined);
  'data-test-subj'?: string;
  /**
   * When true, the switch is only shown inside the overflow menu. By default it sits inline
   * beside the menu items, and moves into the overflow menu only when the menu collapses.
   */
  overflow?: boolean;
}

interface AppMenuPrimaryActionBase extends AppMenuItemBase {
  /**
   * Width of the popover in pixels. Used when `items` or `splitButtonProps.items` is provided.
   */
  popoverWidth?: number;
  /**
   * A unique identifier for the popover, used for testing purposes. Maps to `data-test-subj` attribute.
   */
  popoverTestId?: string;
  /**
   * Subset of SplitButtonWithNotificationProps.
   */
  splitButtonProps?: AppMenuSplitButtonProps;
}

type AppMenuPrimaryActionButton = AppMenuPrimaryActionBase & {
  href?: string;
  target?: string;
  run: AppMenuRunAction;
  items?: never;
};

type AppMenuPrimaryActionLink = AppMenuPrimaryActionBase & {
  href: string;
  target?: string;
  run?: AppMenuRunAction;
  items?: never;
};

type AppMenuPrimaryActionPopover = AppMenuPrimaryActionBase & {
  href?: never;
  target?: never;
  run?: never;
  items: AppMenuPopoverItem[];
};

/**
 * Primary action button type. Can be a simple button, a button with a popover, or a split button.
 *
 * - Simple button: provide `run` to execute an action on click.
 * - Button with popover: provide `items` to open a popover menu on click.
 * - Split button: provide `run` together with `splitButtonProps` to combine a primary action
 *   with a secondary dropdown.
 */
export type AppMenuPrimaryActionItem =
  | AppMenuPrimaryActionButton
  | AppMenuPrimaryActionLink
  | AppMenuPrimaryActionPopover;

/**
 * Configuration object for the AppMenu component.
 * The maximum number of items that can be visible at once before overflowing into the "More"
 * popover is determined by the APP_MENU_ITEM_LIMIT constant - currently 5 but it will
 * be reduced to 3 in a future release.
 */
export interface AppMenuConfig {
  /**
   * List of menu items to display in the app menu.

   */
  items?: AppMenuItemType[];
  /**
   * Primary action button to display in the app menu.
   * Can be a simple button, a button with a popover, or a split button.
   */
  primaryActionItem?: AppMenuPrimaryActionItem;
  /**
   * App menu switch. Only one switch is available per app menu
   * and it is rendered to the left of the menu items.
   */
  switch?: AppMenuSwitch;
  /**
   * Displays history buttons to the left of the menu items.
   */
  historyConfig?: {
    undo?: {
      onClick: () => void;
      disabled?: boolean;
    };
    redo?: {
      onClick: () => void;
      disabled?: boolean;
    };
  };
}
