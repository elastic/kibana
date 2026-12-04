/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer } from '@elastic/eui';
import React, { useMemo } from 'react';
import { DiscoveryGraphCanvas } from '../graph/canvas/graph_canvas';
import { getRenderedNodes } from '../graph/focus/get_rendered_nodes';
import type { DiscoveryLayout } from '../types';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { DiscoveryGraphNotices } from './discovery_graph_notices';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';
import { useDiscoveryFocus } from './use_discovery_focus';
import { useDiscoveryKiNodes } from './use_discovery_ki_nodes';

const EMPTY_DISCOVERY_GRAPH_NOTICES: readonly DiscoveryGraphNotice[] = [];

interface DiscoveryGraphBodyProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  notices?: readonly DiscoveryGraphNotice[];
}

export const DiscoveryGraphBody = ({
  aiIndexId,
  layout,
  notices = EMPTY_DISCOVERY_GRAPH_NOTICES,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const { focus, goToFocus, focusUp } = useDiscoveryFocus(layout);

  const { kiNodes, isPending, notices: kiNotices } = useDiscoveryKiNodes(aiIndexId, layout, focus);

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, kiNodes, focus }),
    [kiNodes, layout, focus]
  );

  const mergedNotices = useMemo(() => [...notices, ...kiNotices], [notices, kiNotices]);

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
        notices={<DiscoveryGraphNotices notices={mergedNotices} />}
      />
    </>
  );
};
