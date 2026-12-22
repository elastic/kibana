/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSkeletonText, EuiSkeletonTitle, EuiSpacer } from '@elastic/eui';
import React from 'react';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';
import { GroupDetails } from './group_details';
import { RootDetails } from './root_details';
import { TypeDetails } from './type_details';

interface DiscoveryDetailsPanelProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
  onFocusChange: (focus: string) => void;
}

export const DiscoveryDetailsPanelSkeleton = (): React.ReactElement => (
  <div data-test-subj="contextDiscoveryGraphDetailsPanelSkeleton">
    <EuiSkeletonTitle size="m" />
    <EuiSpacer size="m" />
    <EuiSkeletonText lines={4} />
  </div>
);

export const DiscoveryDetailsPanel = ({
  aiIndexId,
  layout,
  focus,
  onFocusChange,
}: DiscoveryDetailsPanelProps): React.ReactElement => {
  const focusedNode = focus === undefined ? undefined : layout.byId.get(focus);

  if (focusedNode?.level === 'group') {
    return <GroupDetails layout={layout} node={focusedNode} onFocusChange={onFocusChange} />;
  }

  if (focusedNode?.level === 'type') {
    return (
      <TypeDetails key={focusedNode.id} aiIndexId={aiIndexId} node={focusedNode} layout={layout} />
    );
  }

  return <RootDetails layout={layout} onFocusChange={onFocusChange} />;
};
