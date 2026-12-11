/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';

import { LensRenderer } from '../../../attachments/lens/lens_renderer';
import type { LensProps } from '../../../attachments/lens/types';

// EuiMarkdownFormat's text styles give every list under it a marker. The visualization's own
// lists (such as a table's page numbers) are not markdown lists and rely on EUI's global list
// reset, so they keep no markers here, as they do outside markdown.
const visualizationListsCss = css`
  li {
    list-style-type: none;
  }
`;

/** Renders a Lens visualization embedded in markdown. */
export const MarkdownLensRenderer: React.FC<LensProps> = ({ attributes, ...rest }) => {
  // Like LensRenderer, render nothing (not even the wrapper) without a visualization.
  if (!attributes) {
    return null;
  }

  return (
    <div css={visualizationListsCss} data-test-subj="markdownLensVisualization">
      <LensRenderer attributes={attributes} {...rest} />
    </div>
  );
};

MarkdownLensRenderer.displayName = 'MarkdownLensRenderer';
