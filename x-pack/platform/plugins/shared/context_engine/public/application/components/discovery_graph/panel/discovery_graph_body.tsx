/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer } from '@elastic/eui';
import React, { useMemo } from 'react';
import { DiscoveryGraphCanvas } from '../graph/canvas/graph_canvas';
import { getRenderedNodes } from '../graph/focus/get_visibility';
import type { DiscoveryLayout } from '../types';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { KiListNotices } from './ki_list_notices';
import { useDiscoveryFocus } from './use_discovery_focus';
import { useDiscoveryKiNodes } from './use_discovery_ki_nodes';

export interface DiscoveryGraphBodyProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
}

export const DiscoveryGraphBody = ({
  aiIndexId,
  layout,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const { focus, goToFocus, focusUp } = useDiscoveryFocus(layout);

  const { kiNodes, isPending, error, total, isCapped } = useDiscoveryKiNodes(
    aiIndexId,
    layout,
    focus
  );

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, kiNodes, focus }),
    [kiNodes, layout, focus]
  );

  return (
    <>
      <DiscoveryBreadcrumbs layout={layout} focus={focus} onFocusChange={goToFocus} />
      <EuiSpacer size="s" />
      <DiscoveryGraphCanvas
        renderedNodes={renderedNodes}
        isLoading={isPending}
        canFocusUp={focus !== undefined}
        onFocusChange={goToFocus}
        onFocusUp={focusUp}
        notices={<KiListNotices error={error} isCapped={isCapped} total={total} />}
      />
    </>
  );
};
