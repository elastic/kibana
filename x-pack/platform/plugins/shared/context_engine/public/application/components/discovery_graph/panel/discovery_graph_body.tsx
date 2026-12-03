/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import React, { useMemo, useState } from 'react';
import { MAX_KI_DISCOVERY_GRAPH_TYPES, MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import { getErrorMessage } from '../../../utils/get_error_message';
import { DiscoveryGraphCanvas } from '../graph/canvas/graph_canvas';
import { useDiscoveryCamera } from '../graph/canvas/use_camera';
import { getRenderedNodes } from '../graph/focus/get_visibility';
import { getFocusId, ROOT_FOCUS } from '../graph/focus/focus';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { useDiscoveryKiNodes } from './use_discovery_ki_nodes';

const truncatedNotice = i18n.translate('xpack.contextEngine.discoveryGraph.truncatedNotice', {
  defaultMessage: 'Showing the {max, number} most common types. Some types are omitted.',
  values: { max: MAX_KI_DISCOVERY_GRAPH_TYPES },
});

const kiListLoadErrorTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.kiListLoadErrorTitle',
  {
    defaultMessage: 'Unable to load Knowledge documents for this type',
  }
);

export interface DiscoveryGraphBodyProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  truncated: boolean;
}

const TruncatedTypesNotice = (): React.ReactElement => (
  <>
    <KbnInfoCallout announceOnMount title={truncatedNotice} />
    <EuiSpacer size="m" />
  </>
);

interface KiListNoticesProps {
  focus: DiscoveryFocus;
  isTypeFocused: boolean;
  error: Error | undefined;
  total: number;
}

const KiListNotices = ({
  focus,
  isTypeFocused,
  error,
  total,
}: KiListNoticesProps): React.ReactElement | null => {
  const showError = focus.length > 0 && error !== undefined;
  const showCap = isTypeFocused && total > MAX_KI_PAGE_SIZE;

  if (!showError && !showCap) {
    return null;
  }

  return (
    <>
      {showError ? (
        <>
          <KbnDangerCallout
            announceOnMount
            title={kiListLoadErrorTitle}
            data-test-subj="contextDiscoveryGraphKiListError"
          >
            {getErrorMessage(error)}
          </KbnDangerCallout>
          <EuiSpacer size="s" />
        </>
      ) : null}
      {showCap ? (
        <>
          <EuiText size="s" color="subdued" data-test-subj="contextDiscoveryGraphKiListCap">
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.showingPartialList"
              defaultMessage="Showing {shown} of {total}"
              values={{ shown: MAX_KI_PAGE_SIZE, total }}
            />
          </EuiText>
          <EuiSpacer size="s" />
        </>
      ) : null}
    </>
  );
};

export const DiscoveryGraphBody = ({
  aiIndexId,
  layout,
  truncated,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const [focus, setFocus] = useState<DiscoveryFocus>(ROOT_FOCUS);
  const camera = useDiscoveryCamera(layout);

  const { kiNodes, isPending, error, total } = useDiscoveryKiNodes(aiIndexId, layout, focus);

  const isTypeFocused = layout.byId.get(getFocusId(focus))?.level === 'type';

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, kiNodes, focus }),
    [kiNodes, layout, focus]
  );

  // Breadcrumb clicks fly the camera; the canvas reports the resulting focus after each move.
  return (
    <>
      {truncated ? <TruncatedTypesNotice /> : null}
      <DiscoveryBreadcrumbs layout={layout} focus={focus} onFocusChange={camera.flyToFocus} />
      <EuiSpacer size="s" />
      <KiListNotices focus={focus} isTypeFocused={isTypeFocused} error={error} total={total} />
      <DiscoveryGraphCanvas
        layout={layout}
        focus={focus}
        renderedNodes={renderedNodes}
        isLoading={isPending}
        camera={camera}
        onFocusChange={setFocus}
      />
    </>
  );
};
