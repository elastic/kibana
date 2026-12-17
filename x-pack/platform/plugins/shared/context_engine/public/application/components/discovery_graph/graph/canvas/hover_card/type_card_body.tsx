/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiSkeletonText, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import { useListKi } from '../../../../../hooks/use_list_ki';
import { getKiKey } from '../../../helpers';
import { GROUP_COLORS } from '../../levels';
import { HoverCardError } from './hover_card_error';
import { DocumentCount, HoverCardHeader } from './hover_card_header';
import { type HoverCardBodyProps, getParentLabel } from './hover_card_context';
import { HoverCardRow } from './hover_card_row';

const TYPE_CARD_SAMPLE_SIZE = 4;

const loadErrorMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.hoverCard.typeLoadErrorMessage',
  { defaultMessage: 'Unable to load Knowledge documents' }
);

export const TypeCardBody = ({
  node,
  layout,
  aiIndexId,
}: HoverCardBodyProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const groupLabel = getParentLabel(layout, node);

  const { kis, total, isLoading, error } = useListKi({
    aiIndexId,
    type: node.key,
    size: TYPE_CARD_SAMPLE_SIZE,
    retry: 0,
  });

  const documentCount = node.count ?? total;
  const remainingCount = documentCount - kis.length;

  const subtitle =
    groupLabel === undefined ? (
      <DocumentCount documentCount={documentCount} />
    ) : (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.hoverCard.typeSubtitleWithGroupDescription"
        defaultMessage="{documents} · {groupLabel}"
        values={{
          documents: <DocumentCount documentCount={documentCount} />,
          groupLabel: <span css={kiLabelCapitalizeCss}>{groupLabel}</span>,
        }}
      />
    );

  return (
    <>
      <HoverCardHeader title={node.label} level="type" subtitle={subtitle} />
      {error !== undefined ? <HoverCardError message={loadErrorMessage} /> : null}
      <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
        {isLoading ? (
          <EuiSkeletonText
            lines={TYPE_CARD_SAMPLE_SIZE}
            size="xs"
            data-test-subj="contextDiscoveryGraphHoverCardTypeListSkeleton"
          />
        ) : null}
        {!isLoading && kis.length > 0 ? (
          <>
            {kis.map((ki) => (
              <HoverCardRow
                key={getKiKey(ki)}
                shape="dot"
                color={groupColor}
                label={ki.title ?? ki.id}
              />
            ))}
            {remainingCount > 0 ? (
              <EuiText size="xs" color="subdued">
                <FormattedMessage
                  id="xpack.contextEngine.discoveryGraph.hoverCard.typeMoreDocumentsDescription"
                  defaultMessage="+{count, number} more"
                  values={{ count: remainingCount }}
                />
              </EuiText>
            ) : null}
          </>
        ) : null}
      </EuiFlexGroup>
    </>
  );
};
