/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiSkeletonText, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React, { useCallback, useState } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../../common/constants';
import { useListKi } from '../../../../hooks/use_list_ki';
import { getErrorMessage } from '../../../../utils/get_error_message';
import { ListKiSearchBox } from '../../../ki/list/list_ki_search_box';
import { KiFormattedDate } from '../../../ki/shared/ki_formatted_date';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { getKiKey } from '../../helpers';
import { GROUP_COLORS, LEVELS } from '../../graph/levels';
import { getParentLabel } from '../../graph/canvas/hover_card/hover_card_context';
import { DocumentCount } from '../../graph/canvas/hover_card/hover_card_header';
import type { DiscoveryLayout, TypeNode } from '../../types';
import { DetailsHeader } from '../shared/header';
import { DetailsRow } from '../shared/row';
import { DetailsSectionTitle } from '../shared/section_title';

const MIN_DOCUMENTS_FOR_SEARCH = 10;

interface TypeViewProps {
  aiIndexId: string;
  node: TypeNode;
  layout: DiscoveryLayout;
}

export const TypeView = ({ aiIndexId, node, layout }: TypeViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const groupLabel = getParentLabel(layout, node);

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
    groupLabel === undefined ? (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.details.typeSummary"
        defaultMessage="{documents}."
        values={{ documents: <DocumentCount documentCount={documentCount} /> }}
      />
    ) : (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.details.typeSummaryWithGroup"
        defaultMessage="{documents} in {group}."
        values={{
          documents: <DocumentCount documentCount={documentCount} />,
          group: <span css={kiLabelCapitalizeCss}>{groupLabel}</span>,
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

  return (
    <div data-test-subj="contextDiscoveryGraphDetailsType">
      <DetailsHeader
        title={node.label}
        isTitleCapitalized={LEVELS.type.isLabelCapitalized}
        shape={{ shape: LEVELS.type.shape, color: groupColor }}
        summary={summary}
      />
      <EuiSpacer size="m" />
      <DetailsSectionTitle
        title={
          <FormattedMessage
            id="xpack.contextEngine.discoveryGraph.details.knowledgeDocumentsSection"
            defaultMessage="Knowledge documents"
          />
        }
        count={documentCount}
      />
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
        <KbnDangerCallout
          announceOnMount
          title={
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.details.typeLoadError"
              defaultMessage="Unable to load Knowledge documents"
            />
          }
          data-test-subj="contextDiscoveryGraphDetailsTypeError"
        >
          {getErrorMessage(error)}
        </KbnDangerCallout>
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
          <p>
            {hasActiveSearch ? (
              <FormattedMessage
                id="xpack.contextEngine.discoveryGraph.details.typeSearchEmptyList"
                defaultMessage="No Knowledge documents match your search."
              />
            ) : (
              <FormattedMessage
                id="xpack.contextEngine.discoveryGraph.details.typeEmptyList"
                defaultMessage="No Knowledge documents of this type yet."
              />
            )}
          </p>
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
              meta={
                ki.updated_at !== undefined ? (
                  <FormattedMessage
                    id="xpack.contextEngine.discoveryGraph.details.updatedAt"
                    defaultMessage="Updated {relativeTime}"
                    values={{ relativeTime: <KiFormattedDate value={ki.updated_at} /> }}
                  />
                ) : null
              }
              data-test-subj="contextDiscoveryGraphDetailsKiRow"
            />
          ))}
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};
