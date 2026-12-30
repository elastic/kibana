/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonRectangle,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useQuery } from '@kbn/react-query';
import React from 'react';
import type { ListAiIndexResponse } from '../../../../common/http_api/ai_indices';
import { useKibana } from '../../hooks/use_kibana';
import { getAiIndexListQueryOptions } from '../../hooks/use_list_ai_indices';
import { AiIndexManagedRow } from './ai_index_managed_row';

const SKELETON_ROW_COUNT = 1;

const AiIndexManagedRowListSkeleton = () => (
  <>
    {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
      <EuiSkeletonRectangle
        key={`contextAiIndexManagedRowSkeleton-${index}`}
        width="100%"
        height={96}
        borderRadius="m"
        data-test-subj="contextAiIndexManagedRowSkeleton"
      />
    ))}
  </>
);

/** Lists every managed AI index, independent of the content list and its managed switch. */
export const AiIndexManagedRowList = () => {
  const {
    services: { http },
  } = useKibana();
  const { data, isLoading } = useQuery<ListAiIndexResponse, Error>(
    getAiIndexListQueryOptions(http)
  );
  const managedItems = (data?.ai_indices ?? []).filter((aiIndex) => aiIndex.managed);

  if (isLoading) {
    return <AiIndexManagedRowListSkeleton />;
  }

  if (managedItems.length === 0) {
    return null;
  }

  return (
    <div data-test-subj="contextAiIndexManagedRowList">
      <EuiSpacer size="xl" />
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2>
              <FormattedMessage
                id="xpack.contextEngine.landing.managedRowList.title"
                defaultMessage="Your AI indices"
              />
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow" data-test-subj="contextAiIndexManagedRowListCount">
            {managedItems.length}
          </EuiBadge>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />

      <EuiFlexGroup direction="column" gutterSize="m">
        {managedItems.map((aiIndex) => (
          <EuiFlexItem key={aiIndex.id} grow={false}>
            <AiIndexManagedRow aiIndex={aiIndex} />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </div>
  );
};
