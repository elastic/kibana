/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiSkeletonText, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { useListKi } from '../../../../../hooks/use_list_ki';
import { getKiKey } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { LegendShape } from '../shapes/legend_shape';
import { CapitalizedLabel } from './capitalized_label';
import { HoverCardError } from './hover_card_error';
import { HoverCardHeader } from './hover_card_header';
import type { HoverCardBodyProps } from './hover_card_context';
import { TYPE_CARD_SAMPLE_SIZE } from './hover_card_constants';
import { useHoverCardSource, useParentLabel } from './hover_card_context';

const SKELETON_LINE_OPTIONS = [1, 2, 3, 4, 5] as const;

const loadErrorMessage = i18n.translate(
  'xpack.contextEngine.discoveryGraph.hoverCard.typeLoadErrorMessage',
  { defaultMessage: 'Unable to load Knowledge documents' }
);

type SkeletonLineCount = (typeof SKELETON_LINE_OPTIONS)[number];

export const getTypeCardSkeletonLineCount = (count: number | undefined): SkeletonLineCount => {
  if (count === undefined || count === 0) {
    return TYPE_CARD_SAMPLE_SIZE;
  }
  const lines = Math.min(TYPE_CARD_SAMPLE_SIZE, count) + (count > TYPE_CARD_SAMPLE_SIZE ? 1 : 0);
  return SKELETON_LINE_OPTIONS.find((option) => option === lines) ?? TYPE_CARD_SAMPLE_SIZE;
};

export const TypeCardBody = ({ node }: HoverCardBodyProps): React.ReactElement => {
  const { aiIndexId } = useHoverCardSource();
  const { euiTheme } = useEuiTheme();
  const groupColor = GROUP_COLORS[node.groupId](euiTheme);
  const groupLabel = useParentLabel(node);

  const { kis, total, isLoading, error } = useListKi({
    aiIndexId,
    type: node.key,
    size: TYPE_CARD_SAMPLE_SIZE,
    retry: 0,
  });

  const documentCount = node.count ?? total;
  const showList = error === undefined && !isLoading;
  const remainingCount = documentCount - kis.length;
  const skeletonLines = getTypeCardSkeletonLineCount(node.count);

  const subtitle =
    groupLabel === undefined ? (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.hoverCard.typeSubtitleDocumentsOnlyDescription"
        defaultMessage="{documentCount, plural, one {# document} other {# documents}}"
        values={{ documentCount }}
      />
    ) : (
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.hoverCard.typeSubtitleWithGroupDescription"
        defaultMessage="{documentCount, plural, one {# document} other {# documents}} · {groupLabel}"
        values={{ documentCount, groupLabel: <CapitalizedLabel>{groupLabel}</CapitalizedLabel> }}
      />
    );

  return (
    <>
      <HoverCardHeader
        title={node.label}
        isTitleCapitalized={LEVELS.type.isLabelCapitalized}
        subtitle={subtitle}
      />
      {error !== undefined ? <HoverCardError message={loadErrorMessage} /> : null}
      <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
        {isLoading ? (
          <EuiSkeletonText
            lines={skeletonLines}
            size="xs"
            data-test-subj="contextDiscoveryGraphHoverCardTypeListSkeleton"
          />
        ) : null}
        {showList && kis.length > 0 ? (
          <>
            {kis.map((ki) => (
              <EuiFlexGroup
                key={getKiKey(ki)}
                gutterSize="xs"
                alignItems="center"
                responsive={false}
              >
                <EuiFlexItem grow={false}>
                  <LegendShape shape="dot" color={groupColor} />
                </EuiFlexItem>
                <EuiFlexItem grow>
                  <EuiText size="xs" color={euiTheme.colors.textHeading}>
                    <span>{ki.title ?? ki.id}</span>
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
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
