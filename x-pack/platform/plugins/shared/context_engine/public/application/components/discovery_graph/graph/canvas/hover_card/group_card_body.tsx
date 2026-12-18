/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiSpacer, useEuiTheme } from '@elastic/eui';
import React from 'react';
import type { DiscoveryNode } from '../../../types';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { DocumentCount, HoverCardHeader } from './hover_card_header';
import type { HoverCardBodyProps } from './hover_card_context';
import { HoverCardMoreCount } from './hover_card_more_count';
import { HoverCardRow } from './hover_card_row';

const MAX_GROUP_CARD_TYPES = 5;

const typeCountValue = (node: DiscoveryNode): number => node.count ?? 0;

const compareTypeNodes = (a: DiscoveryNode, b: DiscoveryNode): number => {
  const countDiff = typeCountValue(b) - typeCountValue(a);
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.label.localeCompare(b.label);
};

export const GroupCardBody = ({ node, layout }: HoverCardBodyProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);

  const typeChildren = layout.nodes
    .filter(({ parentId }) => parentId === node.id)
    .sort(compareTypeNodes);

  const documentCount = node.count ?? 0;
  const shownTypes = typeChildren.slice(0, MAX_GROUP_CARD_TYPES);
  const remainingCount = typeChildren.length - shownTypes.length;

  return (
    <>
      <HoverCardHeader
        title={node.label}
        level="group"
        subtitle={<DocumentCount documentCount={documentCount} />}
      />
      {shownTypes.length > 0 ? (
        <>
          <EuiSpacer size="xs" />
          <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
            {shownTypes.map((typeNode) => (
              <HoverCardRow
                key={typeNode.id}
                shape="diamond"
                color={groupColor}
                label={typeNode.label}
                value={typeCountValue(typeNode)}
                isLabelCapitalized={LEVELS.type.isLabelCapitalized}
              />
            ))}
            {remainingCount > 0 ? <HoverCardMoreCount count={remainingCount} /> : null}
          </EuiFlexGroup>
        </>
      ) : null}
    </>
  );
};
