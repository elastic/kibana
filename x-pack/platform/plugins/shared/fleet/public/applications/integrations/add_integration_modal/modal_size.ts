/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

/**
 * The Add integration modal keeps one size whatever it shows, so it doesn't jump while it loads or
 * as search results change. The body scrolls when the cards don't fit.
 *
 * Also used by the page-load wrapper's loading and error modals: keep this file free of other
 * imports, so it adds nothing to Fleet's page-load bundle.
 */
export const addIntegrationModalSizeCss = ({ euiTheme }: UseEuiTheme) => css`
  width: min(${euiTheme.breakpoint.l}px, 90vw);
  height: min(800px, 85vh);
`;
