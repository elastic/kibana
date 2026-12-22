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
import type { DiscoveryLayout, GroupNode } from '../types';
import { GROUP_COLORS, LEVELS, type GroupId } from '../graph/levels';
import { DetailsHeader } from './details_header';
import { DetailsRow } from './details_row';
import { DetailsSectionTitle } from './details_section_title';
import { getTypeSummaries } from './get_details_summaries';

interface GroupDetailsProps {
  layout: DiscoveryLayout;
  node: GroupNode;
  onFocusChange: (focus: string) => void;
}

const getGroupDescription = (groupId: GroupId): string => {
  if (groupId === 'fact') {
    return i18n.translate('xpack.contextEngine.discoveryGraph.details.factGroupDescription', {
      defaultMessage: 'What agents learned in conversations',
    });
  }
  return i18n.translate('xpack.contextEngine.discoveryGraph.details.entityGroupDescription', {
    defaultMessage: 'The services, hosts, people and teams that facts mention',
  });
};

export const GroupDetails = ({
  layout,
  node,
  onFocusChange,
}: GroupDetailsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const typeSummaries = getTypeSummaries(layout, node);
  const typeCount = typeSummaries.length;
  const documentCount =
    node.count ?? typeSummaries.reduce((sum, { documentCount: n }) => sum + n, 0);
  const topTypeLabel =
    typeCount > 1 && typeSummaries[0] !== undefined ? typeSummaries[0].node.label : undefined;
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const description = getGroupDescription(node.groupId);

  return (
    <div data-test-subj="contextDiscoveryGraphDetailsGroup">
      <DetailsHeader
        title={node.label}
        isTitleCapitalized={LEVELS.group.isLabelCapitalized}
        shape={{ shape: LEVELS.group.shape, color: groupColor }}
        summary={
          topTypeLabel === undefined ? (
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.details.groupSummary"
              defaultMessage="{description}. {documents, plural, one {# document} other {# documents}} in {types, plural, one {# type} other {# types}}."
              values={{ description, documents: documentCount, types: typeCount }}
            />
          ) : (
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.details.groupSummaryWithTopType"
              defaultMessage="{description}. {documents, plural, one {# document} other {# documents}} in {types, plural, one {# type} other {# types}}, mostly {topType}."
              values={{
                description,
                documents: documentCount,
                types: typeCount,
                topType: topTypeLabel,
              }}
            />
          )
        }
        data-test-subj="contextDiscoveryGraphDetailsGroupHeader"
      />
      <EuiSpacer size="m" />
      <DetailsSectionTitle
        title={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.typesSectionTitle"
            defaultMessage="Types"
          />
        }
        count={typeCount}
        data-test-subj="contextDiscoveryGraphDetailsTypesSection"
      />
      <EuiSpacer size="s" />
      {typeSummaries.map(({ node: typeNode, documentCount: typeDocuments }) => (
        <DetailsRow
          key={typeNode.id}
          shape={LEVELS.type.shape}
          color={groupColor}
          title={typeNode.label}
          isTitleCapitalized={LEVELS.type.isLabelCapitalized}
          meta={
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.details.typeRowMeta"
              defaultMessage="{documents, plural, one {# document} other {# documents}}"
              values={{ documents: typeDocuments }}
            />
          }
          onClick={() => {
            onFocusChange(typeNode.id);
          }}
          data-test-subj={`contextDiscoveryGraphDetailsTypeRow-${typeNode.groupId}-${typeNode.key}`}
        />
      ))}
    </div>
  );
};
