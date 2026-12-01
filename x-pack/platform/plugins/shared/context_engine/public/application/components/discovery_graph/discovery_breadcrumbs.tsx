/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBreadcrumbs, type EuiBreadcrumb } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { getGroupLabel } from './discovery_labels';
import type { DiscoveryFocus } from './discovery_types';

const rootCrumbLabel = i18n.translate('xpack.contextEngine.discoveryGraph.breadcrumbs.all', {
  defaultMessage: 'All',
});

const breadcrumbsAriaLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.breadcrumbs.ariaLabel',
  { defaultMessage: 'Discovery graph navigation' }
);

export interface DiscoveryBreadcrumbsProps {
  focus: DiscoveryFocus;
  typeLabel?: string;
  onFocusChange: (focus: DiscoveryFocus) => void;
}

export const DiscoveryBreadcrumbs = ({
  focus,
  typeLabel,
  onFocusChange,
}: DiscoveryBreadcrumbsProps): React.ReactElement => {
  const breadcrumbs = useMemo((): EuiBreadcrumb[] => {
    const crumbs: EuiBreadcrumb[] = [
      {
        text: rootCrumbLabel,
        onClick:
          focus.level !== 'root'
            ? () => {
                onFocusChange({ level: 'root' });
              }
            : undefined,
      },
    ];

    if (focus.level === 'group' || focus.level === 'type') {
      crumbs.push({
        text: getGroupLabel(focus.group),
        onClick:
          focus.level === 'type'
            ? () => {
                onFocusChange({ level: 'group', group: focus.group });
              }
            : undefined,
      });
    }

    if (focus.level === 'type' && typeLabel !== undefined) {
      crumbs.push({
        text: typeLabel,
      });
    }

    return crumbs;
  }, [focus, onFocusChange, typeLabel]);

  return (
    <EuiBreadcrumbs
      breadcrumbs={breadcrumbs}
      aria-label={breadcrumbsAriaLabel}
      truncate={false}
      data-test-subj="contextDiscoveryGraphBreadcrumbs"
    />
  );
};
