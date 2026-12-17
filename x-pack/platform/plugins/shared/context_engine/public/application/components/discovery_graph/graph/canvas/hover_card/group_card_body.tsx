/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { FormattedMessage, FormattedNumber } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import type { DiscoveryNode } from '../../../types';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { LegendShape } from '../shapes/legend_shape';
import { CapitalizedLabel } from './capitalized_label';
import { HoverCardHeader } from './hover_card_header';
import type { HoverCardBodyProps } from './hover_card_context';
import { MAX_GROUP_CARD_TYPES } from './hover_card_constants';
import { useHoverCardSource } from './hover_card_context';

const typeCountValue = (node: DiscoveryNode): number => node.count ?? 0;

const compareTypeNodes = (a: DiscoveryNode, b: DiscoveryNode): number => {
  const countDiff = typeCountValue(b) - typeCountValue(a);
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.label.localeCompare(b.label);
};

export const GroupCardBody = ({ node }: HoverCardBodyProps): React.ReactElement => {
  const { layout } = useHoverCardSource();
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);

  const typeChildren = useMemo(
    () => layout.nodes.filter(({ parentId }) => parentId === node.id).sort(compareTypeNodes),
    [layout.nodes, node.id]
  );

  const documentCount = node.count ?? 0;
  const shownTypes = typeChildren.slice(0, MAX_GROUP_CARD_TYPES);

  return (
    <>
      <HoverCardHeader
        title={node.label}
        isTitleCapitalized={LEVELS.group.isLabelCapitalized}
        subtitle={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.hoverCard.groupSubtitleDescription"
            defaultMessage="{documentCount, plural, one {# document} other {# documents}}"
            values={{ documentCount }}
          />
        }
      />
      {shownTypes.length > 0 ? (
        <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
          {shownTypes.map((typeNode) => (
            <EuiFlexGroup key={typeNode.id} gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <LegendShape shape="diamond" color={groupColor} />
              </EuiFlexItem>
              <EuiFlexItem grow>
                <EuiText size="xs" color={euiTheme.colors.textHeading}>
                  <CapitalizedLabel>{typeNode.label}</CapitalizedLabel>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" textAlign="right">
                  <FormattedNumber value={typeCountValue(typeNode)} />
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          ))}
        </EuiFlexGroup>
      ) : null}
    </>
  );
};
