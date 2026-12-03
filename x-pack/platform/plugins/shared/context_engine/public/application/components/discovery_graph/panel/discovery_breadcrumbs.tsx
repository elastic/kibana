/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBreadcrumbs, type EuiBreadcrumb } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';

const rootCrumbLabel = i18n.translate('xpack.contextEngine.discoveryGraph.breadcrumbs.all', {
  defaultMessage: 'All',
});

const breadcrumbsAriaLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.breadcrumbs.ariaLabel',
  { defaultMessage: 'Discovery graph navigation' }
);

export interface DiscoveryBreadcrumbsProps {
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
  onFocusChange: (focus: DiscoveryFocus) => void;
}

export const DiscoveryBreadcrumbs = ({
  layout,
  focus,
  onFocusChange,
}: DiscoveryBreadcrumbsProps): React.ReactElement => {
  const breadcrumbs = useMemo((): EuiBreadcrumb[] => {
    const labels = [rootCrumbLabel, ...focus.map((id) => layout.byId.get(id)?.label ?? id)];
    return labels.map((text, index) => ({
      text,
      onClick:
        index < focus.length
          ? () => {
              onFocusChange(focus.slice(0, index));
            }
          : undefined,
    }));
  }, [focus, layout.byId, onFocusChange]);

  return (
    <EuiBreadcrumbs
      breadcrumbs={breadcrumbs}
      aria-label={breadcrumbsAriaLabel}
      truncate={false}
      data-test-subj="contextDiscoveryGraphBreadcrumbs"
    />
  );
};
