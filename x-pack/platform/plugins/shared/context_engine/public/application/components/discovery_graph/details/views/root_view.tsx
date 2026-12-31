/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import type { DiscoveryLayout } from '../../types';
import { GROUP_COLORS, LEVELS } from '../../graph/levels';
import { DocumentCount } from '../../graph/canvas/hover_card/hover_card_header';
import { DetailsHeader } from '../shared/header';
import { DetailsList } from '../shared/list';
import { DetailsSectionTitle } from '../shared/section_title';
import { getGroupSummaries } from '../summaries';

interface RootViewProps {
  layout: DiscoveryLayout;
  onFocusChange: (focus: string) => void;
}

export const RootView = ({ layout, onFocusChange }: RootViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupSummaries = getGroupSummaries(layout);
  const documentCount = groupSummaries.reduce(
    (sum, { documentCount: groupDocuments }) => sum + groupDocuments,
    0
  );
  const groupCount = groupSummaries.length;

  const listItems = groupSummaries.map(({ node, typeCount, documentCount: groupDocuments }) => ({
    id: node.id,
    title: node.label,
    shape: LEVELS.group.shape,
    color: GROUP_COLORS[node.groupId](euiTheme),
    isTitleCapitalized: LEVELS.group.isLabelCapitalized,
    meta: (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.details.groupRowMeta"
        defaultMessage="{types, plural, one {# type} other {# types}} · {documents}"
        values={{
          types: typeCount,
          documents: <DocumentCount documentCount={groupDocuments} />,
        }}
      />
    ),
    'data-test-subj': `contextDiscoveryGraphDetailsGroupRow-${node.groupId}`,
  }));

  return (
    <div data-test-subj="contextDiscoveryGraphDetailsRoot">
      <DetailsHeader
        title={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.rootTitle"
            defaultMessage="Knowledge graph"
          />
        }
        summary={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.rootSummary"
            defaultMessage="{documents, plural, one {# Knowledge document} other {# Knowledge documents}} in {groups, plural, one {# group} other {# groups}}. Pick a group to see its types, then a type to see its documents."
            values={{ documents: documentCount, groups: groupCount }}
          />
        }
      />
      <EuiSpacer size="m" />
      <DetailsSectionTitle
        title={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.groupsSectionTitle"
            defaultMessage="Groups"
          />
        }
        count={groupCount}
        data-test-subj="contextDiscoveryGraphDetailsGroupsSection"
      />
      <EuiSpacer size="s" />
      <DetailsList
        items={listItems}
        aria-label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.details.groupsListAriaLabel',
          {
            defaultMessage: 'Groups',
          }
        )}
        onSelect={onFocusChange}
      />
    </div>
  );
};
