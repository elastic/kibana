/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { FlyoutTemplate } from './src/flyout_template';
export { useFlyoutClose } from './src/context';

/** @internal Openers only: hands `FlyoutTemplate` the root props it must render with. */
export { FlyoutTemplateManagedProvider } from './src/frame';
export type { FlyoutTemplateManaged } from './src/context';

export type {
  FlyoutTemplateProps,
  FlyoutTemplateFrameProps,
  FlyoutTemplateRef,
  FlyoutHeaderProps,
  FlyoutHeaderTitleElement,
  FlyoutHeaderBadgeProps,
  FlyoutHeaderInfoBlockProps,
  FlyoutHeaderMetaBlockProps,
  FlyoutTabProps,
  FlyoutTabBarProps,
  FlyoutBodyProps,
  FlyoutBodyCalloutLevel,
  FlyoutBodyCalloutProps,
  FlyoutBodyTabPanelProps,
  FlyoutBodySectionProps,
  FlyoutBodySectionAction,
  FlyoutBodySubsectionProps,
  FlyoutBodyAccordionProps,
  FlyoutFooterProps,
  FlyoutFooterPrimaryActionColor,
  FlyoutFooterPrimaryActionProps,
  FlyoutFooterSecondaryActionProps,
  FlyoutFooterAiActionIconType,
  FlyoutFooterPrimaryActionMenuProps,
  FlyoutFooterMenuPanel,
  FlyoutFooterMenuItem,
  FlyoutFooterMenuCustomItem,
  FlyoutFooterMenuItemRenderContext,
} from './src/types';
