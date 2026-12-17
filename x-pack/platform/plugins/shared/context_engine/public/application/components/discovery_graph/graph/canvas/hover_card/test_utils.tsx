/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, type RenderResult } from '@testing-library/react';
import React from 'react';
import type { DiscoveryLayout } from '../../../types';
import { HoverCardSourceContext } from './hover_card_context';

export const AI_INDEX_ID = 'ai-index-test';

interface RenderHoverCardOptions {
  layout: DiscoveryLayout;
  children: React.ReactElement;
}

export const renderHoverCard = ({ layout, children }: RenderHoverCardOptions): RenderResult =>
  render(
    <EuiProvider>
      <I18nProvider>
        <HoverCardSourceContext.Provider value={{ aiIndexId: AI_INDEX_ID, layout }}>
          {children}
        </HoverCardSourceContext.Provider>
      </I18nProvider>
    </EuiProvider>
  );

export const buildLayout = (nodes: DiscoveryLayout['nodes']): DiscoveryLayout => ({
  nodes,
  byId: new Map(nodes.map((node) => [node.id, node])),
});
