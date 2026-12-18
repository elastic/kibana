/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiShowFor,
  EuiText,
  useCurrentEuiBreakpoint,
  useEuiBreakpoint,
  useEuiTheme,
} from '@elastic/eui';

const BREAKPOINT_SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;

interface BreakpointReadoutProps {
  label: string;
  testSubjPrefix: string;
}

const CssBreakpointBadges: React.FC<{ testSubjPrefix: string }> = ({ testSubjPrefix }) => {
  const xsQuery = useEuiBreakpoint(['xs']);
  const sQuery = useEuiBreakpoint(['s']);
  const mQuery = useEuiBreakpoint(['m']);
  const lQuery = useEuiBreakpoint(['l']);
  const xlQuery = useEuiBreakpoint(['xl']);
  const queries = { xs: xsQuery, s: sQuery, m: mQuery, l: lQuery, xl: xlQuery };

  return (
    <>
      {BREAKPOINT_SIZES.map((size) => (
        <span
          key={size}
          data-test-subj={`${testSubjPrefix}-css-${size}`}
          css={css`
            display: none;
            ${queries[size]} {
              display: inline-flex;
            }
          `}
        >
          <EuiBadge color="primary">{size}</EuiBadge>
        </span>
      ))}
    </>
  );
};

export const BreakpointReadout: React.FC<BreakpointReadoutProps> = ({ label, testSubjPrefix }) => {
  const jsBreakpoint = useCurrentEuiBreakpoint();
  const { breakpointContainer } = useEuiTheme();
  const rootRef = useRef<HTMLDivElement>(null);
  const [measurements, setMeasurements] = useState<{
    windowWidth: number;
    containerWidth: number | null;
    containerId: string | null;
  }>({
    windowWidth: typeof window !== 'undefined' ? window.innerWidth : 0,
    containerWidth: null,
    containerId: null,
  });

  useEffect(() => {
    const container = breakpointContainer
      ? (rootRef.current?.closest<HTMLElement>('[data-eui-breakpoint-container]') ?? null)
      : null;

    const read = (inlineSize?: number) => {
      let containerWidth: number | null = null;
      if (container) {
        if (inlineSize !== undefined) {
          containerWidth = Math.round(inlineSize * 10) / 10;
        } else {
          const style = getComputedStyle(container);
          const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
          const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
          containerWidth =
            Math.round((container.getBoundingClientRect().width - padding - borders) * 10) / 10;
        }
      }
      setMeasurements({
        windowWidth: window.innerWidth,
        containerWidth,
        containerId: container ? container.id || '(nested container)' : null,
      });
    };

    read();
    const onResize = () => read();
    window.addEventListener('resize', onResize);

    if (!container || typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', onResize);
    }

    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentBoxSize?.[0];
      read(box?.inlineSize);
    });
    observer.observe(container);

    return () => {
      window.removeEventListener('resize', onResize);
      observer.disconnect();
    };
  }, [breakpointContainer]);

  return (
    <div ref={rootRef} data-test-subj={`${testSubjPrefix}-readout`}>
      <EuiFlexGroup responsive={false} wrap alignItems="center" gutterSize="s">
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{label}:</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge
            color={breakpointContainer ? 'accent' : 'hollow'}
            data-test-subj={`${testSubjPrefix}-mode`}
          >
            {breakpointContainer ? 'mode: container' : 'mode: viewport'}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            JS:{' '}
            <EuiBadge color="success" data-test-subj={`${testSubjPrefix}-js`}>
              {jsBreakpoint}
            </EuiBadge>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            CSS: <CssBreakpointBadges testSubjPrefix={testSubjPrefix} />
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiShowFor sizes={['xs', 's']}>
            <EuiBadge color="warning" data-test-subj={`${testSubjPrefix}-showfor-compact`}>
              EuiShowFor: xs/s
            </EuiBadge>
          </EuiShowFor>
          <EuiShowFor sizes={['m', 'l', 'xl']}>
            <EuiBadge color="default" data-test-subj={`${testSubjPrefix}-showfor-wide`}>
              EuiShowFor: m+
            </EuiBadge>
          </EuiShowFor>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj={`${testSubjPrefix}-widths`}>
            {measurements.containerWidth !== null
              ? `container (${measurements.containerId}): ${measurements.containerWidth}px · window: ${measurements.windowWidth}px`
              : `window: ${measurements.windowWidth}px`}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};
