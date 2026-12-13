/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React, { useMemo, useState, useCallback } from 'react';
import type { EuiPanelProps, IconType } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiSplitPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiIcon,
  EuiTitle,
  EuiText,
  useEuiTheme,
  EuiToolTip,
  EuiSkeletonText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';

const NAVIGATION_INDICATOR_ICON: IconType = 'chevronLimitLeft';

/**
 * - `panel`: bordered card with the title in its header.
 * - `plain`: no card and no title, for content that already sits under a title of its own (e.g. a
 *   selected tab). Only the header content and the link are kept, in a row above the content.
 */
export type ExpandablePanelVariant = 'panel' | 'plain';

export interface ExpandablePanelPanelProps {
  variant?: ExpandablePanelVariant;
  header: {
    /**
     * String value of the title to be displayed in the header of panel
     */
    title: string | React.ReactNode;
    link?: {
      /**
       * Callback function to be called when the link on the right of the header is clicked
       */
      callback?: () => void;
      /**
       * Describes the link target. Used as the link's label when `text` is not provided.
       */
      tooltip: React.ReactNode;
      /**
       * Label of the link on the right of the header. Defaults to `tooltip`.
       */
      text?: React.ReactNode;
    };
    /**
     * Icon string for displaying the specified icon in the header
     */
    iconType?: IconType;
    /**
     * Optional content (e.g. badges) displayed right after the title
     */
    headerContent?: React.ReactNode;
  };
  content?: {
    /**
     * Renders a loading spinner if true
     */
    loading?: boolean;
    /**
     * Returns a null component if true
     */
    error?: boolean;
    /**
     * Content's padding size
     */
    paddingSize?: EuiPanelProps['paddingSize'];
  };
  expand?: {
    /**
     * Boolean to determine the panel to be collapsable (with toggle)
     */
    expandable?: boolean;
    /**
     * Boolean to allow the component to be expanded or collapsed on first render
     */
    expandedOnFirstRender?: boolean;
  };
  /**
  Data test subject string for testing
  */
  ['data-test-subj']?: string;
}

/**
 * Wrapper component that is composed of a header section and a content section.
 * The header can display an icon, a title with optional content (e.g. badges) right after it, and an optional link on the right.
 * The content section can display a loading spinner, an error message, or any other content.
 * The component can be expanded or collapsed by clicking on the chevron icon on the left of the title.
 */
export const ExpandablePanel: FC<PropsWithChildren<ExpandablePanelPanelProps>> = ({
  header: { title, link, iconType, headerContent },
  content: { loading, error, paddingSize: contentPaddingSize } = {
    loading: false,
    error: false,
    paddingSize: 'm',
  },
  expand: { expandable, expandedOnFirstRender } = {
    expandable: false,
    expandedOnFirstRender: false,
  },
  'data-test-subj': dataTestSubj,
  variant = 'panel',
  children,
}) => {
  const [toggleStatus, setToggleStatus] = useState(expandedOnFirstRender);
  const toggleQuery = useCallback(() => {
    setToggleStatus(!toggleStatus);
  }, [setToggleStatus, toggleStatus]);

  const toggleIcon = useMemo(
    () => (
      <EuiToolTip
        content={i18n.translate(
          'xpack.securitySolution.flyout.shared.ExpandablePanelButtonIconAriaLabel',
          {
            defaultMessage: 'Expandable panel toggle',
          }
        )}
        disableScreenReaderOutput
      >
        <EuiButtonIcon
          data-test-subj={`${dataTestSubj}ToggleIcon`}
          aria-label={i18n.translate(
            'xpack.securitySolution.flyout.shared.ExpandablePanelButtonIconAriaLabel',
            {
              defaultMessage: 'Expandable panel toggle',
            }
          )}
          color="text"
          display="empty"
          iconType={toggleStatus ? 'chevronSingleDown' : 'chevronSingleRight'}
          onClick={toggleQuery}
          size="xs"
        />
      </EuiToolTip>
    ),
    [dataTestSubj, toggleStatus, toggleQuery]
  );

  const { euiTheme } = useEuiTheme();

  // `chevronLimitLeft` only signals that the header navigates somewhere. The link on the right
  // says that now, so the icon is not rendered.
  const isNavigationIndicator = iconType === NAVIGATION_INDICATOR_ICON && Boolean(link?.callback);

  const headerLeftSection = useMemo(
    () => (
      <EuiFlexItem
        grow={false}
        css={css`
          min-height: ${euiTheme.size.xl};
        `}
      >
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj={`${dataTestSubj}LeftSection`}
        >
          <EuiFlexItem grow={false}>{expandable && children && toggleIcon}</EuiFlexItem>
          {iconType && !isNavigationIndicator && (
            <EuiFlexItem grow={false}>
              <EuiIcon
                color="text"
                type={iconType}
                css={css`
                  margin: ${euiTheme.size.s} 0;
                `}
                data-test-subj={`${dataTestSubj}TitleIcon`}
                aria-hidden={true}
              />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiTitle size="xxs">
              <EuiText data-test-subj={`${dataTestSubj}TitleText`}>{title}</EuiText>
            </EuiTitle>
          </EuiFlexItem>
          {headerContent && (
            <EuiFlexItem grow={false} data-test-subj={`${dataTestSubj}RightSection`}>
              {headerContent}
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
    ),
    [
      euiTheme.size.xl,
      euiTheme.size.s,
      dataTestSubj,
      expandable,
      children,
      toggleIcon,
      iconType,
      isNavigationIndicator,
      title,
      headerContent,
    ]
  );

  const headerRightSection = useMemo(
    () =>
      link?.callback && (
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            color="primary"
            flush="right"
            size="xs"
            data-test-subj={`${dataTestSubj}TitleLink`}
            onClick={link.callback}
          >
            {link.text ?? link.tooltip}
          </EuiButtonEmpty>
        </EuiFlexItem>
      ),
    [dataTestSubj, link?.callback, link?.text, link?.tooltip]
  );

  const showContent = useMemo(() => {
    if (!children) {
      return false;
    }
    return !expandable || (expandable && toggleStatus);
  }, [children, expandable, toggleStatus]);

  const content = loading ? (
    <EuiSkeletonText
      data-test-subj={`${dataTestSubj}Loading`}
      contentAriaLabel={i18n.translate(
        'xpack.securitySolution.flyout.shared.expandablePanelLoadingAriaLabel',
        { defaultMessage: 'expandable panel' }
      )}
    />
  ) : error ? null : (
    children
  );

  if (variant === 'plain') {
    const hasHeader = Boolean(headerContent) || Boolean(link?.callback);
    return (
      <div data-test-subj={`${dataTestSubj}Panel`}>
        {hasHeader && (
          <EuiFlexGroup
            justifyContent="spaceBetween"
            alignItems="center"
            gutterSize="s"
            responsive={false}
            css={css`
              padding: ${euiTheme.size.s} ${euiTheme.size.m} 0;
            `}
          >
            <EuiFlexItem grow={false} data-test-subj={`${dataTestSubj}RightSection`}>
              {headerContent}
            </EuiFlexItem>
            {headerRightSection}
          </EuiFlexGroup>
        )}
        {children && (
          <EuiPanel
            hasBorder={false}
            borderRadius="none"
            paddingSize={contentPaddingSize}
            data-test-subj={`${dataTestSubj}Content`}
          >
            {content}
          </EuiPanel>
        )}
      </div>
    );
  }

  return (
    <EuiSplitPanel.Outer grow hasBorder data-test-subj={`${dataTestSubj}Panel`}>
      <EuiSplitPanel.Inner grow={false} paddingSize="s">
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
          {headerLeftSection}
          {headerRightSection}
        </EuiFlexGroup>
      </EuiSplitPanel.Inner>
      {showContent && (
        <EuiSplitPanel.Inner paddingSize="none">
          <EuiPanel
            hasBorder={false}
            borderRadius="none"
            paddingSize={contentPaddingSize}
            data-test-subj={`${dataTestSubj}Content`}
          >
            {content}
          </EuiPanel>
        </EuiSplitPanel.Inner>
      )}
    </EuiSplitPanel.Outer>
  );
};

ExpandablePanel.displayName = 'ExpandablePanel';
