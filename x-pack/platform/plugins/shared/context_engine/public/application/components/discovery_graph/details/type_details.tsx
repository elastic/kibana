/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiSkeletonText, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useState } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import { useListKi } from '../../../hooks/use_list_ki';
import { getErrorMessage } from '../../../utils/get_error_message';
import { ListKiSearchBox } from '../../ki/list/list_ki_search_box';
import { kiLabelCapitalizeCss } from '../../ki/shared/ki_type_display';
import { getKiKey } from '../helpers';
import { GROUP_COLORS, LEVELS } from '../graph/levels';
import type { DiscoveryLayout, TypeNode } from '../types';
import { DetailsHeader } from './details_header';
import { DetailsRow } from './details_row';
import { DetailsSectionTitle } from './details_section_title';
import { DetailsUpdatedAt } from './details_updated_at';

const MIN_DOCUMENTS_FOR_SEARCH = 10;

const knowledgeDocumentsTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.knowledgeDocumentsSection',
  { defaultMessage: 'Knowledge documents' }
);

const loadErrorMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.typeLoadError',
  { defaultMessage: 'Unable to load Knowledge documents' }
);

const emptyListMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.typeEmptyList',
  { defaultMessage: 'No Knowledge documents of this type yet.' }
);

const searchEmptyListMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.typeSearchEmptyList',
  { defaultMessage: 'No Knowledge documents match your search.' }
);

interface TypeDetailsProps {
  aiIndexId: string;
  node: TypeNode;
  layout: DiscoveryLayout;
}

export const TypeDetails = ({ aiIndexId, node, layout }: TypeDetailsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const parentGroup = node.parentId === undefined ? undefined : layout.byId.get(node.parentId);

  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');

  const onSearchCommit = useCallback((value: string) => {
    setQuery(value.trim());
  }, []);

  const { kis, total, isLoading, isFetching, error } = useListKi({
    aiIndexId,
    type: node.key,
    size: MAX_KI_PAGE_SIZE,
    ...(query !== '' ? { query } : {}),
  });

  const documentCount = node.count ?? total;
  const showSearch = documentCount > MIN_DOCUMENTS_FOR_SEARCH || searchText !== '';
  const isCapped = total > MAX_KI_PAGE_SIZE;
  const hasActiveSearch = query !== '';

  const summary =
    parentGroup === undefined ? (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.details.typeSummary"
        defaultMessage="{count, plural, one {# document} other {# documents}}."
        values={{ count: documentCount }}
      />
    ) : (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.details.typeSummaryWithGroup"
        defaultMessage="{count, plural, one {# document} other {# documents}} in {group}."
        values={{
          count: documentCount,
          group: <span css={kiLabelCapitalizeCss}>{parentGroup.label}</span>,
        }}
      />
    );

  const capNote = isCapped ? (
    <EuiText size="xs" color="subdued">
      <p>
        {hasActiveSearch ? (
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.typeListCapMatches"
            defaultMessage="Showing the first {shown, number} of {total, number} matches."
            values={{ shown: MAX_KI_PAGE_SIZE, total }}
          />
        ) : (
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.typeListCapMostRecent"
            defaultMessage="Showing the {shown, number} most recent of {total, number}."
            values={{ shown: MAX_KI_PAGE_SIZE, total }}
          />
        )}
      </p>
    </EuiText>
  ) : null;

  const emptyMessage = hasActiveSearch ? searchEmptyListMessage : emptyListMessage;

  return (
    <div data-test-subj="contextDiscoveryGraphDetailsType">
      <DetailsHeader
        title={node.label}
        isTitleCapitalized={LEVELS.type.isLabelCapitalized}
        shape={{ shape: LEVELS.type.shape, color: groupColor }}
        summary={summary}
      />
      <EuiSpacer size="m" />
      <DetailsSectionTitle title={knowledgeDocumentsTitle} count={documentCount} />
      {showSearch ? (
        <>
          <EuiSpacer size="s" />
          <ListKiSearchBox
            value={searchText}
            isLoading={isFetching}
            onChange={setSearchText}
            onCommit={onSearchCommit}
          />
          <EuiSpacer size="s" />
        </>
      ) : null}
      {capNote}
      <EuiSpacer size="s" />
      {error !== undefined ? (
        <EuiText size="xs" color="danger" data-test-subj="contextDiscoveryGraphDetailsTypeError">
          {getErrorMessage(error) || loadErrorMessage}
        </EuiText>
      ) : null}
      {isLoading ? (
        <EuiSkeletonText
          lines={5}
          size="s"
          data-test-subj="contextDiscoveryGraphDetailsTypeListSkeleton"
        />
      ) : null}
      {!isLoading && error === undefined && kis.length === 0 ? (
        <EuiText size="s" color="subdued">
          <p>{emptyMessage}</p>
        </EuiText>
      ) : null}
      {!isLoading && error === undefined && kis.length > 0 ? (
        <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
          {kis.map((ki) => (
            <DetailsRow
              key={getKiKey(ki)}
              shape="dot"
              color={groupColor}
              title={ki.title ?? ki.id}
              meta={<DetailsUpdatedAt value={ki.updated_at} />}
              data-test-subj="contextDiscoveryGraphDetailsKiRow"
            />
          ))}
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};
