/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBreadcrumbs,
  EuiPanel,
  EuiText,
  useEuiPaddingCSS,
  type EuiBreadcrumb,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { kiLabelCapitalizeCss } from '../../ki/shared/ki_type_display';
import { useFloatingShadow } from '../graph/canvas/use_floating_shadow';
import { getFocusPath } from '../graph/focus/focus';
import { LEVELS } from '../graph/levels';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../types';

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

interface Crumb {
  label: React.ReactNode;
  /** Where clicking the crumb moves the focus. */
  focus: DiscoveryFocus;
}

const getNodeLabel = ({ level, label }: DiscoveryNode): React.ReactNode =>
  LEVELS[level].isLabelCapitalized ? <span css={kiLabelCapitalizeCss}>{label}</span> : label;

const toBreadcrumbs = (
  path: DiscoveryNode[],
  onFocusChange: (focus: DiscoveryFocus) => void
): EuiBreadcrumb[] => {
  const crumbs: Crumb[] = [
    { label: rootCrumbLabel, focus: undefined },
    ...path.map((node) => ({ label: getNodeLabel(node), focus: node.id })),
  ];
  const lastIndex = crumbs.length - 1;

  return crumbs.map(({ label, focus }, index) => {
    const isLast = index === lastIndex;
    return {
      text: (
        <EuiText size="xs" component="span">
          {label}
        </EuiText>
      ),
      // An explicit flag caps the current crumb too; EUI leaves it uncapped otherwise.
      truncate: true,
      onClick: isLast ? undefined : () => onFocusChange(focus),
    };
  });
};

export const DiscoveryBreadcrumbs = ({
  layout,
  focus,
  onFocusChange,
}: DiscoveryBreadcrumbsProps): React.ReactElement => {
  const horizontalPadding = useEuiPaddingCSS('horizontal');
  const verticalPadding = useEuiPaddingCSS('vertical');
  const floatingShadow = useFloatingShadow();

  const breadcrumbs = useMemo(
    () => toBreadcrumbs(getFocusPath(layout, focus), onFocusChange),
    [layout, focus, onFocusChange]
  );

  return (
    <EuiPanel
      hasBorder
      paddingSize="none"
      borderRadius="m"
      grow={false}
      css={[horizontalPadding.s, verticalPadding.xs, floatingShadow]}
    >
      <EuiBreadcrumbs
        breadcrumbs={breadcrumbs}
        aria-label={breadcrumbsAriaLabel}
        truncate
        responsive={false}
        data-test-subj="contextDiscoveryGraphBreadcrumbs"
        lastBreadcrumbIsCurrentPage
      />
    </EuiPanel>
  );
};
