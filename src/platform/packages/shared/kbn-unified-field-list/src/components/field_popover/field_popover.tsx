/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useRef } from 'react';
import { css } from '@emotion/react';
import type { EuiPopoverProps } from '@elastic/eui';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverTitle,
  setMultipleRefs,
  type UseEuiTheme,
} from '@elastic/eui';

export interface FieldPopoverProps extends EuiPopoverProps {
  renderHeader?: () => React.ReactNode;
  renderContent?: () => React.ReactNode;
  renderFooter?: () => React.ReactNode;
}

// Render callbacks can use hooks. Call them from a child so those hooks belong to
// this component, which mounts only while the popover is open.
const PopoverSlot = ({ render }: { render: () => React.ReactNode }) => {
  try {
    return <>{render()}</>;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(error);
    return null;
  }
};

export const FieldPopover: React.FC<FieldPopoverProps> = ({
  isOpen,
  closePopover,
  renderHeader,
  renderContent,
  renderFooter,
  popoverRef,
  ...otherPopoverProps
}) => {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const setAnchorRef = useCallback(
    (node: HTMLDivElement | null) => {
      anchorRef.current = node;
      setMultipleRefs([popoverRef], node);
    },
    [popoverRef]
  );

  // The panel is portaled to the document and follows scroll until EUI clamps it
  // to the window. Close once the field row is fully clipped by its scroll container.
  useEffect(() => {
    const anchorNode = anchorRef.current;
    if (!isOpen || !anchorNode || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry && !entry.isIntersecting) {
        closePopover();
      }
    });
    observer.observe(anchorNode);

    return () => {
      observer.disconnect();
    };
  }, [closePopover, isOpen]);

  const header = renderHeader ? (
    renderContent ? (
      <EuiPopoverTitle>
        <PopoverSlot render={renderHeader} />
      </EuiPopoverTitle>
    ) : (
      <PopoverSlot render={renderHeader} />
    )
  ) : null;
  const content = renderContent ? <PopoverSlot render={renderContent} /> : null;
  const footer = renderFooter ? <PopoverSlot render={renderFooter} /> : null;

  return (
    <EuiPopover
      ownFocus
      isOpen={isOpen}
      closePopover={closePopover}
      display="block"
      anchorPosition="rightUp"
      data-test-subj="fieldPopover"
      panelClassName="unifiedFieldList__fieldPopover__fieldPopoverPanel"
      panelProps={{
        css: styles.fieldPopoverPanel,
      }}
      {...otherPopoverProps}
      popoverRef={setAnchorRef}
    >
      {isOpen && (
        <EuiFlexGroup gutterSize="none" direction="column" css={styles.popoverContentContainer}>
          {header && <EuiFlexItem grow={false}>{header}</EuiFlexItem>}
          {content && (
            <EuiFlexItem className="eui-yScrollWithShadows" css={styles.popoverContent}>
              {content}
            </EuiFlexItem>
          )}
          {footer && <EuiFlexItem grow={false}>{footer}</EuiFlexItem>}
        </EuiFlexGroup>
      )}
    </EuiPopover>
  );
};

// popover styles can't be memoized with `useMemoCss` because they are used conditionally (rules of hooks)
/* `important` is to ensure that even if styles ordering is different (like for some reason on Developer Examples page),
  this one will be used instead of eui defaults */
const styles = {
  fieldPopoverPanel: ({ euiTheme }: UseEuiTheme) =>
    css({
      minWidth: `calc(${euiTheme.size.xxl} * 6.5) !important`,
      maxWidth: `calc(${euiTheme.size.xxl} * 10) !important`,

      '.unifiedFieldListItemButton': {
        boxShadow: 'none',
        background: 'none',
      },
    }),
  popoverContentContainer: css({ maxHeight: '90vh' }),
  popoverContent: ({ euiTheme }: UseEuiTheme) =>
    css({
      padding: euiTheme.size.base,
      margin: `-${euiTheme.size.base}`,
    }),
};
