/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { useNavigateToCanvasSearch } from '../../stream_management/data_management/stream_detail_canvas/use_navigate_to_canvas_search';
import { CreateDestinationModal } from './create_destination_modal';
import { DeleteDestinationConfirmation } from './delete_destination_confirmation';
import { getDestinationSortableValue, DestinationsGrid } from './destinations_grid';
import { DestinationsToolbar } from './destinations_toolbar';
import { useDestinationsTable } from './destinations_context';
import { getDestinationIndices, withoutDestinations } from './destination_models';
import { getDiscardImpact } from '../../../services/unit_discard';
import { getDestinationTypeLabel } from './destination_type_config';
import type { DestinationViewModel } from './types';
import { sourceConnectedDestinationIds } from '../sources/source_models';
import { useStreamsPrivileges } from '../../../hooks/use_streams_privileges';
import { UnitReadOnlyCallout } from '../unit_read_only_callout';

export const DestinationsTab = () => {
  const destinationsController = useDestinationsTable();
  const {
    destinations,
    resolvedIndicesByDestination,
    resolvedIndicesStatus,
    resolvedIndicesError,
    destinationDetailRefs,
    showDestinationDetail,
    hideDestinationDetail,
    query,
    isCreateModalOpen,
    isRefreshingUnit,
    isLoadingUnit,
    isUnitUnavailable,
    selectedTypes,
    sortingColumns,
    pagination,
    visibleColumnIds,
    refreshUnit,
    setQuery,
    setSelectedTypes,
    setSortingColumns,
    setPagination,
    setVisibleColumnIds,
    openCreateModal,
    closeCreateModal,
    deleteDestination,
    isUnitSaving,
    unitDefinition,
  } = destinationsController;
  const {
    v2: { manage: canManage },
  } = useStreamsPrivileges();
  const navigateToCanvasSearch = useNavigateToCanvasSearch();
  const showOnCanvas = useCallback(
    (destination: DestinationViewModel) => navigateToCanvasSearch(destination.name),
    [navigateToCanvasSearch]
  );
  const [destinationPendingDeletion, setDestinationPendingDeletion] = useState<
    DestinationViewModel | undefined
  >();
  const cancelDeletion = useCallback(() => setDestinationPendingDeletion(undefined), []);
  const discardSourceIds = useMemo(
    () =>
      destinationPendingDeletion
        ? getDiscardImpact(
            unitDefinition,
            withoutDestinations(unitDefinition, [destinationPendingDeletion.id])
          )
        : [],
    [destinationPendingDeletion, unitDefinition]
  );
  const discardSources = useMemo(() => {
    const names = new Map(
      (unitDefinition.unit.sources ?? []).map(({ id, name }) => [id, name?.trim()])
    );
    return discardSourceIds.map((id) => ({ id, name: names.get(id) || id }));
  }, [discardSourceIds, unitDefinition]);
  const confirmDeletion = useCallback(() => {
    if (destinationPendingDeletion) {
      deleteDestination(destinationPendingDeletion.id);
    }
    setDestinationPendingDeletion(undefined);
  }, [deleteDestination, destinationPendingDeletion]);

  const filteredDestinations = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return destinations.filter(
      (destination) =>
        (!normalizedQuery ||
          [
            destination.name,
            destination.id,
            destination.description,
            ...(destination.type === 'elasticsearch'
              ? [...getDestinationIndices(destination), destination.mode]
              : destination.type === 's3'
                ? [destination.bucket]
                : [destination.endpoint, ...Object.values(destination.indexBySignal)]),
            destination.signals.join(' '),
            getDestinationTypeLabel(destination.type),
          ]
            .join(' ')
            .toLowerCase()
            .includes(normalizedQuery)) &&
        (selectedTypes.length === 0 || selectedTypes.includes(destination.type))
    );
  }, [destinations, query, selectedTypes]);

  const sortedDestinations = useMemo(() => {
    const [sort] = sortingColumns;
    if (!sort) {
      return filteredDestinations;
    }

    return [...filteredDestinations].sort((a, b) => {
      const aValue = getDestinationSortableValue(
        a,
        sort.id,
        resolvedIndicesByDestination.get(a.id)?.length ?? 0
      );
      const bValue = getDestinationSortableValue(
        b,
        sort.id,
        resolvedIndicesByDestination.get(b.id)?.length ?? 0
      );
      if (typeof aValue === 'number' && typeof bValue === 'number') {
        return sort.direction === 'asc' ? aValue - bValue : bValue - aValue;
      }
      const order = String(aValue).localeCompare(String(bValue));
      return sort.direction === 'asc' ? order : -order;
    });
  }, [filteredDestinations, resolvedIndicesByDestination, sortingColumns]);

  return (
    <>
      <EuiFlexGroup
        direction="column"
        gutterSize="none"
        responsive={false}
        css={css`
          flex: 1 1 auto;
          min-block-size: 0;
        `}
      >
        <EuiFlexItem grow={false}>
          {!canManage && (
            <>
              <UnitReadOnlyCallout />
              <EuiSpacer size="m" />
            </>
          )}
          <DestinationsToolbar
            query={query}
            selectedTypes={selectedTypes}
            isRefreshing={isRefreshingUnit}
            onQueryChange={setQuery}
            onSelectedTypesChange={setSelectedTypes}
            onRefresh={refreshUnit}
            onAddDestination={canManage ? openCreateModal : undefined}
            isAddDisabled={isUnitSaving}
          />
          <EuiSpacer size="m" />
        </EuiFlexItem>
        <EuiFlexItem
          grow={true}
          css={css`
            min-block-size: 0;
          `}
        >
          <DestinationsGrid
            status={isLoadingUnit ? 'loading' : isUnitUnavailable ? 'unavailable' : 'ready'}
            destinations={sortedDestinations}
            resolvedIndicesByDestination={resolvedIndicesByDestination}
            resolvedIndicesStatus={resolvedIndicesStatus}
            resolvedIndicesError={resolvedIndicesError}
            destinationDetailRefs={destinationDetailRefs}
            sourceConnectedDestinationIds={sourceConnectedDestinationIds(unitDefinition)}
            onShowDestinationDetail={showDestinationDetail}
            onHideDestinationDetail={hideDestinationDetail}
            hasActiveFilters={query.trim().length > 0 || selectedTypes.length > 0}
            visibleColumns={visibleColumnIds}
            pagination={pagination}
            sortingColumns={sortingColumns}
            onVisibleColumnsChange={setVisibleColumnIds}
            onPaginationChange={setPagination}
            onSortingChange={setSortingColumns}
            onShowOnCanvas={showOnCanvas}
            onRequestDelete={canManage ? setDestinationPendingDeletion : undefined}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {canManage && isCreateModalOpen && (
        <CreateDestinationModal destinations={destinationsController} onClose={closeCreateModal} />
      )}
      {destinationPendingDeletion && (
        <DeleteDestinationConfirmation
          key={`${destinationPendingDeletion.id}:${discardSourceIds.join(',')}`}
          destinationName={destinationPendingDeletion.name}
          discardSources={discardSources}
          onCancel={cancelDeletion}
          onConfirm={confirmDeletion}
        />
      )}
    </>
  );
};
