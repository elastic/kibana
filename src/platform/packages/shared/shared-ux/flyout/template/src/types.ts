/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CSSProperties, MouseEventHandler, ReactNode, Ref } from 'react';
import type {
  DataAttributeProps,
  DistributiveOmit,
  EuiBadgeProps,
  EuiButtonPropsForButton,
  EuiContextMenuPanelDescriptor,
  EuiContextMenuPanelItemDescriptor,
  EuiContextMenuProps,
  EuiFlyoutProps,
  EuiIconProps,
  EuiTabProps,
  EuiTabsProps,
  EuiToolTipProps,
} from '@elastic/eui';
import type { InfoBlockItem } from '@kbn/flyout-info-blocks';
import type { MetaBlock } from '@kbn/flyout-meta-blocks';
import type {
  FlyoutSectionAction,
  FlyoutSectionProps,
  FlyoutSubsectionProps,
  FlyoutAccordionProps,
} from '@kbn/flyout-sections';
import type { KbnCalloutProps } from '@kbn/ui-callout';
import type { AiButtonIconType } from '@kbn/ui-ai-components';

type TabBarOwnedProps = 'aria-controls' | 'children' | 'id' | 'isSelected' | 'onClick';

/**
 * Props for a single tab entry in the root `tabs` array. Everything besides `id` and `label`
 * reaches the underlying `EuiTab`.
 */
export type FlyoutTabProps = Omit<EuiTabProps, TabBarOwnedProps> &
  DataAttributeProps & {
    /**
     * Stable identifier, used to link the tab to its `Body.TabPanel`. Distinct from the tab's
     * DOM id, which the template generates to pair the tab with its panel.
     */
    id: string;
    /** Tab label rendered inside `EuiTab`. */
    label: ReactNode;
  };

/** Props forwarded to the `EuiTabs` bar that wraps the root `tabs`. */
export type FlyoutTabBarProps = Pick<EuiTabsProps, 'aria-label' | 'data-test-subj'>;

/** Props for the declarative `FlyoutTemplate.Body.TabPanel` part. */
export interface FlyoutBodyTabPanelProps {
  /** The `id` of the root `tabs` entry this panel belongs to. Non-matching ids are silently ignored in tabbed mode. */
  tabId: string;
  children?: ReactNode;
  'data-test-subj'?: string;
}

/** Heading elements the header title can render as. */
export type FlyoutHeaderTitleElement = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

/** Props for the declarative `FlyoutTemplate.Header` zone. */
export interface FlyoutHeaderProps {
  /** Title rendered by the header, in the heading element set by `titleElement`. */
  title: ReactNode;
  /**
   * Heading element for the title, to fit the flyout into the page's heading outline. Defaults to
   * `h2`. The title's visual size does not depend on it.
   */
  titleElement?: FlyoutHeaderTitleElement;
  /**
   * Plain-text form of `title`, used to name the flyout in EUI's flyout menu. Set it when `title`
   * is a `ReactNode`. `flyoutMenuProps.title` wins when both are set. With a string `title`, it also
   * replaces the collapsed title's hover text.
   */
  titleText?: string;
  'data-test-subj'?: string;
  /**
   * `Header.MetaBlock`, `Header.Badge`, and `Header.InfoBlock` parts.
   * Free-form content is not rendered.
   */
  children?: ReactNode;
  /** Icon beside the title; defaults to `info` when `titleTooltip` is set. */
  titleIcon?: EuiIconProps['type'];
  /** Tooltip shown from the title icon. */
  titleTooltip?: ReactNode;
  /**
   * Shows a loading spinner after the title. It renders outside the heading, so it does not
   * become part of the flyout's accessible name.
   */
  isLoading?: boolean;
  /**
   * Accessible name of the `isLoading` spinner, saying what is loading. Without it, the spinner
   * has EUI's generic "Loading" name.
   */
  loadingLabel?: string;
  /** Subdued text below the title. */
  description?: ReactNode;
  /**
   * When true, the header is permanently rendered in its compact collapsed layout regardless of
   * scroll position. The description, meta blocks, badges, and info blocks are not shown.
   */
  collapsed?: boolean;
  /**
   * When false, the header does not collapse as the body scrolls. Defaults to true. Turn off when
   * the header already shows only what should stay pinned (title, status, severity) and the rest
   * of the metadata lives in the scroll body — otherwise collapse animates and the content jumps.
   */
  collapseOnScroll?: boolean;
}

/** A block part authors its value as children, and the header zone fills in its `id`. */
type BlockPartOwnedProps = 'id' | 'value';

/** Props for the declarative `FlyoutTemplate.Header.MetaBlock` part. */
export type FlyoutHeaderMetaBlockProps = Omit<MetaBlock, BlockPartOwnedProps> &
  DataAttributeProps & {
    /** Optional explicit instance id; auto-generated when omitted. */
    id?: string;
    /** The pair's value; accepts rich content such as links. */
    children: ReactNode;
  };

/**
 * A badge's icon is decorative here, so it gets no separate click target. Offering one would also
 * put a second control inside the badge, which the tab-stop handling in the header does not expect.
 */
type BadgeIconActionProps = 'iconOnClick' | 'iconOnClickAriaLabel';

/**
 * Props for the declarative `FlyoutTemplate.Header.Badge` part. `DistributiveOmit` keeps
 * `EuiBadgeProps`' `ExclusiveUnion` intact (a plain `Omit` would collapse it and drop
 * `onClick`/`href`), so a badge can still act as a label or a whole-badge control.
 */
export type FlyoutHeaderBadgeProps = DistributiveOmit<EuiBadgeProps, BadgeIconActionProps> &
  DataAttributeProps & {
    /** Optional explicit instance id; auto-generated when omitted. */
    id?: string;
    /** Badge label. */
    children: ReactNode;
    /** When set, the badge is wrapped in an `EuiToolTip` showing this content on hover and focus. */
    toolTipContent?: ReactNode;
    /** Position of the badge tooltip; defaults to EUI's default. Only used with `toolTipContent`. */
    toolTipPosition?: EuiToolTipProps['position'];
  };

/** Props for the declarative `FlyoutTemplate.Header.InfoBlock` part. */
export type FlyoutHeaderInfoBlockProps = Omit<InfoBlockItem, BlockPartOwnedProps> &
  DataAttributeProps & {
    /** Optional explicit instance id; auto-generated when omitted. */
    id?: string;
    /** The block's value content. */
    children: ReactNode;
  };

/** Action link rendered right-aligned on a section or accordion title row. */
export type FlyoutBodySectionAction = FlyoutSectionAction;

/** Props for the declarative `FlyoutTemplate.Body.Section` part. `borderOnChildren` is derived from the children, not authored. */
export type FlyoutBodySectionProps = Omit<FlyoutSectionProps, 'borderOnChildren'>;

/** Props for the declarative body subsection part. `hasBorder` is inherited from the parent, not authored. */
export type FlyoutBodySubsectionProps = Omit<FlyoutSubsectionProps, 'hasBorder'>;

/** Props for the declarative `FlyoutTemplate.Body.Accordion` part. */
export type FlyoutBodyAccordionProps = Omit<FlyoutAccordionProps, 'hasBorder'>;

/** Severity of a `Body.Callout`; each maps to exactly one `@kbn/ui-callout` component. */
export type FlyoutBodyCalloutLevel = 'info' | 'success' | 'warning' | 'danger';

/**
 * The template owns every banner callout's size and styling so they look the same. `heading` is
 * owned too: callout titles stay `<p>` and out of the flyout's heading outline.
 */
type CalloutOwnedProps = 'size' | 'heading' | 'className' | 'css' | 'style';

/** Props for the declarative `FlyoutTemplate.Body.Callout` part. */
export type FlyoutBodyCalloutProps = Omit<KbnCalloutProps, CalloutOwnedProps | 'id'> &
  DataAttributeProps & {
    /** Selects `KbnInfoCallout`, `KbnSuccessCallout`, `KbnWarningCallout`, or `KbnDangerCallout`. */
    level: FlyoutBodyCalloutLevel;
    /** Optional explicit instance id; auto-generated when omitted. */
    id?: string;
  };

/** Props for the declarative `FlyoutTemplate.Body` zone. */
export interface FlyoutBodyProps {
  'data-test-subj'?: string;
  /**
   * `Body.Callout`, `Body.Section`, `Body.Accordion`, or `Body.TabPanel` parts, and/or arbitrary
   * content (search bars, data grids) rendered as-is in source order. `Body.Callout` parts render
   * in the body's banner, above everything else.
   */
  children?: ReactNode;
}

type ActionOwnedProps =
  | 'buttonRef'
  | 'children'
  | 'color'
  | 'element'
  | 'fill'
  | 'fullWidth'
  | 'size';

/** Props shared by the declarative footer action parts. Both render a button and never an anchor. */
interface FlyoutFooterActionBaseProps extends DataAttributeProps {
  /** HTML id forwarded to the button element. */
  id?: string;
  /** Button label. */
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  /**
   * Tooltip shown on hover and focus, e.g. to explain why the action is disabled. An action with a
   * tooltip defaults `hasAriaDisabled` to true, so the tooltip still opens while the action is
   * disabled or loading.
   */
  tooltip?: ReactNode;
}

/** Colors a `FlyoutTemplate.Footer.PrimaryAction` can take. */
export type FlyoutFooterPrimaryActionColor = 'primary' | 'danger';

/** Props for the declarative `FlyoutTemplate.Footer.PrimaryAction` part. */
export type FlyoutFooterPrimaryActionProps = Omit<
  EuiButtonPropsForButton,
  ActionOwnedProps | 'onClick'
> &
  FlyoutFooterActionBaseProps & {
    /** Button color; defaults to `primary`. Use `danger` for a destructive action. */
    color?: FlyoutFooterPrimaryActionColor;
  };

type FlyoutFooterSecondaryActionCommonProps = Omit<
  EuiButtonPropsForButton,
  ActionOwnedProps | 'onClick' | 'minWidth'
> &
  FlyoutFooterActionBaseProps;

/**
 * Icons an AI-styled secondary action can take while the caller supplies `label`.
 * `addToChat` is a separate variant: `AiButtonEmpty` supplies the shared Add to chat label.
 */
export type FlyoutFooterAiActionIconType = Exclude<AiButtonIconType, 'addToChat'>;

/** Props for the declarative `FlyoutTemplate.Footer.SecondaryAction` part. */
export type FlyoutFooterSecondaryActionProps =
  | (FlyoutFooterSecondaryActionCommonProps & { variant?: undefined })
  | (Omit<FlyoutFooterSecondaryActionCommonProps, 'iconType'> & {
      /** Renders the action with AI styling, for an action that hands off to an AI agent or chat. */
      variant: 'ai';
      iconType?: FlyoutFooterAiActionIconType;
    })
  | (Omit<FlyoutFooterSecondaryActionCommonProps, 'iconType' | 'label'> & {
      /**
       * Renders an Add to chat action. `AiButtonEmpty` supplies the shared label and sparkles icon,
       * so `label` is not accepted.
       */
      variant: 'ai';
      iconType: 'addToChat';
    });

type WithStringName<T> = T extends { name: ReactNode } ? Omit<T, 'name'> & { name: string } : T;

/**
 * @deprecated Only for {@link FlyoutFooterMenuCustomItem}, which is deprecated.
 */
export interface FlyoutFooterMenuItemRenderContext {
  /** Closes the footer action menu. */
  closeMenu: () => void;
}

/**
 * A menu item that renders its own content and handles its own clicks. The menu does not close
 * when it is clicked; call `closeMenu` from the render context instead.
 *
 * @deprecated Interactive content inside a context menu conflicts with the menu's keyboard
 * navigation, and the template does not work around it:
 * - The menu claims the arrow keys. Arrow keys pressed in the item's own controls, including a
 *   text field or a nested popover, move focus through the menu or go back a panel.
 * - EUI opens a sub-panel on ArrowRight by matching the focused element's position against the
 *   panel's items, so a custom item can make ArrowRight open the wrong sub-panel, or none.
 * - The item gets no `menuitem` role, icon, or click-to-close behavior.
 *
 * This is a temporary allowance for menus that already have such items. Redesign them as plain
 * items and nested panels so it can be removed.
 */
export interface FlyoutFooterMenuCustomItem {
  key: string;
  /**
   * Called while rendering the item, and again whenever `panels` changes. Content that depends on
   * other state should be a component that reads that state itself.
   *
   * @deprecated See {@link FlyoutFooterMenuCustomItem}.
   */
  renderItem: (context: FlyoutFooterMenuItemRenderContext) => ReactNode;
  name?: never;
  onClick?: never;
  href?: never;
  panel?: never;
  isSeparator?: never;
}

/**
 * A single item in a footer action menu (a clickable action, a separator, or a deprecated custom
 * item).
 */
export type FlyoutFooterMenuItem =
  | WithStringName<Extract<EuiContextMenuPanelItemDescriptor, { renderItem?: never }>>
  | FlyoutFooterMenuCustomItem;

/**
 * A sub-menu panel inside a footer action menu.
 */
export type FlyoutFooterMenuPanel = Omit<
  EuiContextMenuPanelDescriptor,
  'content' | 'items' | 'title'
> & {
  items: FlyoutFooterMenuItem[];
  /**
   * The title of this sub-menu. This is required if users navigate into this panel,
   * as it's used to generate the "Back" button and its screen reader text.
   */
  title?: string;
  content?: never;
};

type MenuTriggerOwnedProps =
  | 'children'
  | 'color'
  | 'fill'
  | 'iconType'
  | 'iconSide'
  | 'element'
  | 'onClick'
  | 'isSelected'
  | 'size'
  | 'aria-haspopup'
  | 'aria-pressed'
  | 'type';

/**
 * Props for the <FlyoutTemplate.Footer.PrimaryActionMenu> component.
 *
 * Anything `EuiButton` accepts for a button element is forwarded to the trigger button,
 * apart from the props the template owns. The props declared below configure the menu itself.
 */
export type FlyoutFooterPrimaryActionMenuProps = Omit<
  EuiButtonPropsForButton,
  MenuTriggerOwnedProps | 'aria-label' | 'data-test-subj'
> &
  Pick<EuiContextMenuProps, 'onPanelChange'> &
  DataAttributeProps & {
    /** The text on the button that opens the menu (e.g. "Take action"). */
    label: string;
    /** The panels and items inside the menu. For performance and to keep keyboard navigation working, you should wrap this array in a useMemo hook. */
    panels: FlyoutFooterMenuPanel[];
    /** The ID of the menu panel to show first. If omitted, it defaults to the first panel in the array. */
    initialPanelId?: string | number;
    /**
     * If true, the menu will automatically close when a user clicks an item. Defaults to true.
     * (Navigating to sub-menus will never auto-close the menu).
     */
    closeOnItemClick?: boolean;
    /** Custom accessible name for the popover. If omitted, it falls back to the button's label. */
    'aria-label'?: string;
    /** Used for testing. The button gets this exact value, and the popover panel gets this value with "Panel" appended. */
    'data-test-subj'?: string;
    /** Sets a fixed height for the menu, allowing the inside to scroll if it gets too long. */
    height?: CSSProperties['height'];
  };

/** Props for the declarative `FlyoutTemplate.Footer` zone. */
export interface FlyoutFooterProps {
  'data-test-subj'?: string;
  /** `Footer.PrimaryAction`, `Footer.PrimaryActionMenu`, and `Footer.SecondaryAction` parts. */
  children?: ReactNode;
}

/**
 * A ref object or a callback ref that receives the flyout's element.
 *
 * EUI can call a callback ref again, with `null` and then the element, whenever the flyout
 * re-renders, so a callback ref has to be idempotent. To act once when the flyout appears, such as
 * moving focus into it, use an effect in the component that owns the ref object.
 */
export type FlyoutTemplateRef = Ref<HTMLDivElement | HTMLElement>;

/**
 * `children` represents the declarative zones rather than free-form flyout content.
 * `flyoutMenuDisplayMode` is always set to `auto`.
 * `paddingSize` is always set to `m`, so every flyout pads its zones by 16px.
 * `ref` is omitted from the props because the components declare it with `forwardRef`.
 */
type TemplateOwnedFlyoutProps = 'children' | 'flyoutMenuDisplayMode' | 'paddingSize' | 'ref';

/**
 * Props for the root `FlyoutTemplate` component. Any props not explicitly named by the template,
 * as well as any `data-*` attributes, are passed to the underlying `EuiFlyout`.
 */
export type FlyoutTemplateProps = Omit<EuiFlyoutProps, TemplateOwnedFlyoutProps> &
  DataAttributeProps & {
    /** Declarative zone children: `FlyoutTemplate.Header`, `.Body`, `.Footer`. */
    children?: ReactNode;
    /** Tabs rendered in the header bar. Omit for a flyout with no tabs. */
    tabs?: FlyoutTabProps[];
    /** Accessible name and test subject for the tab bar. */
    tabBarProps?: FlyoutTabBarProps;
    /** Initial selected tab id (uncontrolled); ignored when `selectedTabId` is provided. */
    defaultSelectedTabId?: string;
    /** Currently selected tab id (controlled); `onTabChange` fires on every click either way. */
    selectedTabId?: string;
    /** Called when the user clicks a tab. */
    onTabChange?: (id: string) => void;
  };

/** The root props that drive the tab bar. Inside a frame, they belong to the declaration. */
export type FlyoutTemplateTabRootProps = Pick<
  FlyoutTemplateProps,
  'tabs' | 'tabBarProps' | 'defaultSelectedTabId' | 'selectedTabId' | 'onTabChange'
>;

/**
 * Props for `FlyoutTemplate.Frame`: the root props that configure the `EuiFlyout`. `children`
 * renders `FlyoutTemplate` declarations, possibly behind components that suspend.
 */
export type FlyoutTemplateFrameProps = Omit<
  FlyoutTemplateProps,
  keyof FlyoutTemplateTabRootProps | 'children'
> & {
  children?: ReactNode;
};
