/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { EntityType, useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { EntityTypeToIdentifierField } from '../../../../../../common/entity_analytics/types';
import type { EntityViewMode } from '../../../../../../common/entity_analytics/entity_store/resolution_group';
import { createDataProviders } from '../../../../../app/actions/add_to_timeline/data_provider';
import { useUserPrivileges } from '../../../../../common/components/user_privileges';
import { useInvestigateInTimeline } from '../../../../../common/hooks/timeline/use_investigate_in_timeline';
import type { FlyoutOrigin } from '../../../../../common/lib/telemetry';
import { useFlyoutApi } from '../../../../../flyout_v2/use_flyout_api';
import { ENTITY_TYPE_FIELD, getEntityId, getString } from '../common';
import type { Row, RowsMode } from '../common';

export const isStoreEntityType = (value: unknown): value is EntityType =>
  EntityType.safeParse(value).success;

/** The entity a row stands for; a row without an id has nothing to open. */
export const getRowEntity = (row: Row) => {
  const entityId = getEntityId(row);
  return entityId
    ? {
        entityId,
        entityName: getString(row, 'entity.name'),
        entityType: getString(row, ENTITY_TYPE_FIELD),
      }
    : undefined;
};

/** A resolved row stands for its whole group, so its flyouts show the group too. */
export const getEntityViewMode = (rowsMode: RowsMode): EntityViewMode =>
  rowsMode === 'resolved' ? 'resolved' : 'single';

interface UseEntityRowActionsParams {
  scopeId: string;
  origin: Extract<FlyoutOrigin, 'entity_analytics_overview' | 'entities_table'>;
}

export const useEntityRowActions = ({ scopeId, origin }: UseEntityRowActionsParams) => {
  const { openEntityFlyout } = useFlyoutApi();
  const { investigateInTimeline } = useInvestigateInTimeline();
  const euidApi = useEntityStoreEuidApi();
  const {
    timelinePrivileges: { read: canReadTimeline },
  } = useUserPrivileges();

  const openEntity = useCallback(
    (row: Row, rowsMode: RowsMode) => {
      const entity = getRowEntity(row);
      if (!entity) return;
      openEntityFlyout({
        entityId: entity.entityId,
        entityName: entity.entityName,
        engineType: entity.entityType,
        scopeId,
        contextID: scopeId,
        origin,
        mode: getEntityViewMode(rowsMode),
      });
    },
    [openEntityFlyout, origin, scopeId]
  );

  const investigateEntityInTimeline = useMemo(
    () =>
      canReadTimeline
        ? (row: Row) => {
            const entity = getRowEntity(row);
            if (!entity?.entityName || !isStoreEntityType(entity.entityType)) return;
            const kqlFilter = euidApi?.euid.kql.getEuidFilterBasedOnDocument(
              euidApi.getBuiltInEntityDefinition(entity.entityType),
              row
            );
            if (kqlFilter) {
              investigateInTimeline({ query: { query: kqlFilter, language: 'kuery' } });
              return;
            }
            const field = EntityTypeToIdentifierField[entity.entityType] ?? 'entity.id';
            const dataProviders = createDataProviders({
              contextId: scopeId,
              field,
              values: entity.entityName,
            });
            if (dataProviders?.length) investigateInTimeline({ dataProviders });
          }
        : undefined,
    [canReadTimeline, euidApi, investigateInTimeline, scopeId]
  );

  return { openEntity, investigateEntityInTimeline };
};
