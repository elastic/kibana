/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiSkeletonText, EuiSkeletonTitle, EuiSpacer } from '@elastic/eui';
import React from 'react';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';
import { GroupView } from './views/group_view';
import { RootView } from './views/root_view';
import { TypeView } from './views/type_view';

interface DetailsContentProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
  onFocusChange: (focus: string) => void;
  onKiSelect: (kiNodeId: string) => void;
}

interface DiscoveryDetailsPanelProps extends DetailsContentProps {
  isLoading: boolean;
}

const DetailsSkeleton = (): React.ReactElement => (
  <div data-test-subj="contextDiscoveryGraphDetailsPanelSkeleton">
    <EuiSkeletonTitle size="m" />
    <EuiSpacer size="m" />
    <EuiSkeletonText lines={4} />
  </div>
);

const DetailsContent = ({
  aiIndexId,
  layout,
  focus,
  onFocusChange,
  onKiSelect,
}: DetailsContentProps): React.ReactElement => {
  const focusedNode = focus === undefined ? undefined : layout.byId.get(focus);

  if (focusedNode?.level === 'group') {
    return <GroupView layout={layout} node={focusedNode} onFocusChange={onFocusChange} />;
  }

  if (focusedNode?.level === 'type') {
    return (
      <TypeView aiIndexId={aiIndexId} node={focusedNode} layout={layout} onKiSelect={onKiSelect} />
    );
  }

  return <RootView layout={layout} onFocusChange={onFocusChange} />;
};

export const DiscoveryDetailsPanel = ({
  isLoading,
  ...contentProps
}: DiscoveryDetailsPanelProps): React.ReactElement => (
  <EuiPanel
    hasBorder
    hasShadow={false}
    paddingSize="none"
    css={{ overflow: 'hidden' }}
    data-test-subj="contextDiscoveryGraphDetailsPanel"
  >
    {/* The border is a pseudo-element, so it would scroll away if the bordered panel scrolled. */}
    {/* Keyed so each focused node starts scrolled to the top, with fresh view state. */}
    <EuiPanel
      key={contentProps.focus}
      color="transparent"
      hasBorder={false}
      paddingSize="m"
      className="eui-yScroll"
    >
      {isLoading ? <DetailsSkeleton /> : <DetailsContent {...contentProps} />}
    </EuiPanel>
  </EuiPanel>
);
