/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, useEuiMaxBreakpoint, useEuiOverflowScroll, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { CANVAS_HEIGHT } from '../constants';

const DETAILS_PANEL_WIDTH_PX = 360;
const STACKED_DETAILS_MAX_HEIGHT_PX = 440;

const detailsAriaLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.panelAriaLabel',
  { defaultMessage: 'Details' }
);

interface DiscoveryGraphWithDetailsProps {
  canvas: React.ReactNode;
  details: React.ReactNode;
}

/** The details panel sits right of the canvas and drops below it on narrow screens. */
export const DiscoveryGraphWithDetails = ({
  canvas,
  details,
}: DiscoveryGraphWithDetailsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const narrowScreen = useEuiMaxBreakpoint('l');
  const overflowScrollCss = useEuiOverflowScroll('y');

  const layoutCss = css`
    display: grid;
    grid-template-columns: minmax(0, 1fr) ${DETAILS_PANEL_WIDTH_PX}px;
    gap: ${euiTheme.size.m};
    align-items: start;

    ${narrowScreen} {
      grid-template-columns: minmax(0, 1fr);
    }
  `;

  const panelFrameCss = css`
    display: flex;
    flex-direction: column;
    height: ${CANVAS_HEIGHT};

    ${narrowScreen} {
      height: auto;
      max-height: ${STACKED_DETAILS_MAX_HEIGHT_PX}px;
    }
  `;

  const scrollCss = css`
    flex: 1 1 auto;
    min-height: 0;
    padding: ${euiTheme.size.base};
    border-radius: inherit;
    ${overflowScrollCss};
  `;

  return (
    <div css={layoutCss}>
      {canvas}
      <aside aria-label={detailsAriaLabel}>
        <EuiPanel
          hasBorder
          hasShadow={false}
          paddingSize="none"
          css={panelFrameCss}
          data-test-subj="contextDiscoveryGraphDetailsPanel"
        >
          <div css={scrollCss}>{details}</div>
        </EuiPanel>
      </aside>
    </div>
  );
};
