/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSkeletonText, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../../common/constants';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useListKi } from '../../../../hooks/use_list_ki';
import { getErrorMessage } from '../../../../utils/get_error_message';
import { KiFormattedDate } from '../../../ki/shared/ki_formatted_date';
import { kiLabelCapitalizeCss } from '../../../ki/shared/ki_type_display';
import { GROUP_COLORS, LEVELS } from '../../graph/levels';
import { getParentLabel } from '../../graph/canvas/hover_card/hover_card_context';
import { DocumentCount } from '../../graph/canvas/hover_card/hover_card_header';
import { getNodeId } from '../../helpers';
import type { DiscoveryLayout, TypeNode } from '../../types';
import { DetailsHeader } from '../shared/header';
import { DetailsList } from '../shared/list';
import { DetailsSectionTitle } from '../shared/section_title';

interface TypeViewProps {
  aiIndexId: string;
  node: TypeNode;
  layout: DiscoveryLayout;
  onKiSelect: (kiNodeId: string) => void;
}

export const TypeView = ({
  aiIndexId,
  node,
  layout,
  onKiSelect,
}: TypeViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const groupLabel = getParentLabel(layout, node);

  const { kis, total, isLoading, error } = useListKi({
    aiIndexId,
    type: node.key,
    size: MAX_KI_PAGE_SIZE,
  });

  const documentCount = node.count ?? total;
  const isCapped = total > MAX_KI_PAGE_SIZE;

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
        <FormattedMessage
          id="xpack.contextEngine.discoveryGraph.details.typeListCapMostRecent"
          defaultMessage="Showing the {shown, number} most recent of {total, number}."
          values={{ shown: MAX_KI_PAGE_SIZE, total }}
        />
      </p>
    </EuiText>
  ) : null;

  const listItems = kis.map(({ id, title, updated_at: updatedAt }) => ({
    id,
    title: title ?? id,
    shape: LEVELS.ki.shape,
    color: groupColor,
    meta:
      updatedAt !== undefined ? (
        <FormattedMessage
          id="xpack.contextEngine.discoveryGraph.details.updatedAt"
          defaultMessage="Updated {relativeTime}"
          values={{ relativeTime: <KiFormattedDate value={updatedAt} /> }}
        />
      ) : null,
    'data-test-subj': 'contextDiscoveryGraphDetailsKiRow',
  }));

  const showKiList = !isLoading && error === undefined && kis.length > 0;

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
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.details.typeEmptyList"
              defaultMessage="No Knowledge documents of this type yet."
            />
          </p>
        </EuiText>
      ) : null}
      {showKiList ? (
        <DetailsList
          items={listItems}
          aria-label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.details.typeListAriaLabel',
            {
              defaultMessage: 'Knowledge documents',
            }
          )}
          onSelect={(id) => {
            onKiSelect(getNodeId('ki', id));
          }}
          note={capNote}
          search={{
            label: i18n.translate('xpack.contextEngine.discoveryGraph.details.typeSearchLabel', {
              defaultMessage: 'Search Knowledge documents',
            }),
            noMatchesMessage: i18n.translate(
              'xpack.contextEngine.discoveryGraph.details.typeSearchEmptyList',
              {
                defaultMessage: 'No Knowledge documents match your search.',
              }
            ),
            ebtProps: getEbtProps({
              element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
              action: CONTEXT_ENGINE_UI_EBT.action.listKi.SEARCH,
            }),
          }}
        />
      ) : null}
    </div>
  );
};
