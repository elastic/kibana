/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { memo } from 'react';
import { GROUP_COLORS, GROUPS, LEVELS, type LevelId } from '../levels';
import { LegendShape } from './shapes/legend_shape';
import { LegendSwatch } from './shapes/legend_swatch';
import { useFloatingShadow } from './use_floating_shadow';

const legendAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.legend.ariaLabel', {
  defaultMessage: 'Graph legend',
});

const groupLabel = i18n.translate('xpack.contextEngine.discoveryGraph.legend.groupLabel', {
  defaultMessage: 'Group',
});

const typeLabel = i18n.translate('xpack.contextEngine.discoveryGraph.legend.typeLabel', {
  defaultMessage: 'Type',
});

const knowledgeDocumentLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.legend.knowledgeDocumentLabel',
  {
    defaultMessage: 'Knowledge document',
  }
);

const LEGEND_SHAPE_ROWS = [
  { level: 'group', label: groupLabel },
  { level: 'type', label: typeLabel },
  { level: 'ki', label: knowledgeDocumentLabel },
] as const satisfies ReadonlyArray<{ level: LevelId; label: string }>;

const DiscoveryGraphLegendComponent = (): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const floatingShadow = useFloatingShadow();

  return (
    <EuiPanel
      hasBorder
      paddingSize="s"
      grow={false}
      data-test-subj="contextDiscoveryGraphLegend"
      aria-label={legendAriaLabel}
      role="group"
      css={floatingShadow}
    >
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        {LEGEND_SHAPE_ROWS.map(({ level, label }) => (
          <EuiFlexGroup
            key={level}
            alignItems="center"
            gutterSize="s"
            responsive={false}
            data-test-subj={`contextDiscoveryGraphLegendShapeRow-${level}`}
          >
            <EuiFlexItem grow={false}>
              <LegendShape shape={LEVELS[level].shape} />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="xs">{label}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))}

        <EuiHorizontalRule margin="none" />

        {GROUPS.map(({ id, getLabel }) => (
          <EuiFlexGroup
            key={id}
            alignItems="center"
            gutterSize="s"
            responsive={false}
            data-test-subj={`contextDiscoveryGraphLegendGroupRow-${id}`}
          >
            <EuiFlexItem grow={false}>
              <LegendSwatch
                color={GROUP_COLORS[id](euiTheme)}
                data-test-subj={`contextDiscoveryGraphLegendSwatch-${id}`}
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="xs">{getLabel()}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))}
      </EuiFlexGroup>
    </EuiPanel>
  );
};

export const DiscoveryGraphLegend = memo(DiscoveryGraphLegendComponent);

DiscoveryGraphLegend.displayName = 'DiscoveryGraphLegend';
