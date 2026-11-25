/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiButtonIcon, EuiToolTip, useEuiTheme, type IconType } from '@elastic/eui';

export interface NodeToolbarAction {
  iconType: IconType;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Shown instead of the label, e.g. to say why the action is disabled. */
  toolTipText?: string;
  /** The action is a toggle and it is on. */
  isActive?: boolean;
  testSubject?: string;
}

/**
 * The row of icon buttons the Graph's entity cards show above themselves on hover, for the
 * spotlight's own cards. Same buttons, position and hide delay as the Graph's.
 */
export const NodeHoverToolbar: React.FC<{
  items: NodeToolbarAction[];
  children: React.ReactNode;
}> = ({ items, children }) => {
  const { euiTheme } = useEuiTheme();
  const [isHovered, setIsHovered] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    setIsHovered(true);
  }, []);
  // The delay keeps the row alive while the pointer crosses the gap between card and row.
  const hide = useCallback(() => {
    hideTimer.current = setTimeout(() => setIsHovered(false), 300);
  }, []);
  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    []
  );

  return (
    <div css={{ position: 'relative' }} onMouseEnter={show} onMouseLeave={hide}>
      {items.length > 0 && (
        <div
          className="nodrag nopan"
          css={{
            position: 'absolute',
            bottom: `calc(100% + ${euiTheme.size.s} + ${euiTheme.size.xs})`,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: Number(euiTheme.levels.content),
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            opacity: isHovered ? 1 : 0,
            pointerEvents: isHovered ? 'auto' : 'none',
            transition: 'opacity 150ms ease',
            '&:focus-within': { opacity: 1, pointerEvents: 'auto' },
          }}
        >
          {items.map((item) => (
            <EuiToolTip
              key={item.label}
              content={item.toolTipText ?? item.label}
              disableScreenReaderOutput={!item.toolTipText}
            >
              <EuiButtonIcon
                data-test-subj={item.testSubject}
                iconType={item.iconType}
                iconSize="m"
                color="text"
                size="s"
                display={item.isActive ? 'base' : 'empty'}
                aria-pressed={item.isActive}
                aria-label={item.label}
                disabled={item.disabled}
                onClick={(event: React.MouseEvent) => {
                  event.stopPropagation();
                  item.onClick();
                }}
              />
            </EuiToolTip>
          ))}
        </div>
      )}
      {children}
    </div>
  );
};
