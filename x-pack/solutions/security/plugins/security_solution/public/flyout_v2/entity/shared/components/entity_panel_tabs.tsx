/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement, FC } from 'react';
import React, { memo } from 'react';
import { EuiTab, EuiTabs } from '@elastic/eui';
import { css } from '@emotion/react';

export interface EntityPanelTabType {
  id: string;
  name: ReactElement;
  'data-test-subj': string;
}

interface EntityPanelHeaderTabsProps {
  tabs: EntityPanelTabType[];
  selectedTabId: string;
  setSelectedTabId: (id: string) => void;
  /**
   * Horizontal padding inside the tab bar. Pair with a matching negative margin on the wrapper so
   * the tab underline runs the full flyout width while the labels stay aligned with the header.
   */
  contentPadding?: string;
}

export const EntityPanelHeaderTabs: FC<EntityPanelHeaderTabsProps> = memo(
  ({ tabs, selectedTabId, setSelectedTabId, contentPadding }) => {
    return (
      <EuiTabs
        css={
          contentPadding
            ? css`
                padding-inline: ${contentPadding};
              `
            : undefined
        }
      >
        {tabs.map((tab) => (
          <EuiTab
            key={tab.id}
            onClick={() => setSelectedTabId(tab.id)}
            isSelected={tab.id === selectedTabId}
            data-test-subj={tab['data-test-subj']}
          >
            {tab.name}
          </EuiTab>
        ))}
      </EuiTabs>
    );
  }
);

EntityPanelHeaderTabs.displayName = 'EntityPanelHeaderTabs';
