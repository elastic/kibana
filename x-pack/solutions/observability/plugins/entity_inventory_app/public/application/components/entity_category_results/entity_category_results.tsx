/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { useEntityTypes } from '../../context/entity_types_context';
import { getCategoryLabel } from '../../filters/utils/labels';
import type { EntityInventoryEntityCategory } from '../../../types';
import { EntitySection } from '../entity_section/entity_section';
import { EntityTableTruncationCallout } from './truncation_callout';
import {
  EntityTableLoadError,
  EntityTableLoading,
  EntityTableTypeNotAvailable,
} from '../entity_states/entity_states';

/** Reported as the click detail of the retry after the type list failed to load. */
const TYPES_EBT_DETAIL = 'types';

/**
 * One section per entity type of the page, in the order of the `types` response. With a `category`,
 * only the types that declare it are listed, and a category that no type declares gets a "not
 * available" prompt instead of a section.
 * One truncation callout shows above the sections while any of their lists is truncated.
 */
export const EntityCategoryResults = ({
  category,
}: {
  category?: Exclude<EntityInventoryEntityCategory, 'all'>;
}) => {
  const { data: availableEntityTypes, loading, error, refresh } = useEntityTypes();
  const [isTruncated, setIsTruncated] = useState(false);

  if (error && !loading) {
    return (
      <EntityTableLoadError
        ebtDetail={TYPES_EBT_DETAIL}
        message={error.message}
        onRetry={refresh}
      />
    );
  }
  // Only a reload has types to keep: a first load and a retry after a failure both start from
  // the initial, empty list.
  if (loading && availableEntityTypes.length === 0) {
    return <EntityTableLoading />;
  }

  const pageTypes = category
    ? availableEntityTypes.filter((entityType) => entityType.category === category)
    : availableEntityTypes;
  const unmatchedCategory = category && pageTypes.length === 0 ? category : undefined;

  return (
    <EuiFlexGroup direction="column" gutterSize="m">
      {isTruncated && (
        <EuiFlexItem grow={false}>
          <EntityTableTruncationCallout />
        </EuiFlexItem>
      )}
      {pageTypes.map((entityType) => (
        <EuiFlexItem key={entityType.type} grow={false}>
          <EntitySection entityType={entityType} onTruncatedChange={setIsTruncated} />
        </EuiFlexItem>
      ))}
      {unmatchedCategory && (
        <EuiFlexItem grow={false}>
          <EntityTableTypeNotAvailable entityType={getCategoryLabel(unmatchedCategory)} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
