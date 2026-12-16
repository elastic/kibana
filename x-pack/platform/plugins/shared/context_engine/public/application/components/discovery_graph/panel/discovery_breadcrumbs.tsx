/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBreadcrumbs, type EuiBreadcrumb } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { kiLabelCapitalizeCss } from '../../ki/shared/ki_type_display';
import { getFocusPath } from '../graph/focus/focus';
import { LEVELS } from '../graph/levels';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';

const rootCrumbLabel = i18n.translate('xpack.contextEngine.discoveryGraph.breadcrumbs.all', {
  defaultMessage: 'All',
});

const breadcrumbsAriaLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.breadcrumbs.ariaLabel',
  { defaultMessage: 'Discovery graph navigation' }
);

interface DiscoveryBreadcrumbsProps {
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
    const path = getFocusPath(layout, focus);
    const labels = [
      rootCrumbLabel,
      ...path.map(({ level, label }) =>
        LEVELS[level].isLabelCapitalized ? <span css={kiLabelCapitalizeCss}>{label}</span> : label
      ),
    ];
    return labels.map((text, index) => {
      const isLast = index === labels.length - 1;
      return {
        text,
        onClick: isLast
          ? undefined
          : () => {
              if (index === 0) {
                onFocusChange(undefined);
                return;
              }
              onFocusChange(path[index - 1].id);
            },
      };
    });
  }, [focus, layout, onFocusChange]);

  return (
    <EuiBreadcrumbs
      breadcrumbs={breadcrumbs}
      aria-label={breadcrumbsAriaLabel}
      truncate={false}
      data-test-subj="contextDiscoveryGraphBreadcrumbs"
    />
  );
};
