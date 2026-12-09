/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BrowserFields, TimelineEventsDetailsItem } from '@kbn/timelines-plugin/common';
import type { RunTimeMappings } from '@kbn/timelines-plugin/common/search_strategy';
import {
  type AttackDiscoveryAlert,
  transformAttackDiscoveryAlertDocumentToApi,
  transformAttackDiscoveryAlertFromApi,
  type AttackDiscoveryAlertDocument,
} from '@kbn/elastic-assistant-common';
import { useMemo } from 'react';
import type { SearchHit } from '../../../../common/search_strategy';

<<<<<<< HEAD:x-pack/solutions/security/plugins/security_solution/public/flyout/attack_details/hooks/use_attack_details.ts
import { PageScope } from '../../../data_view_manager/constants';
import { useBrowserFields } from '../../../data_view_manager/hooks/use_browser_fields';
import { useDataView } from '../../../data_view_manager/hooks/use_data_view';
import { useTimelineEventsDetails } from '../../../timelines/containers/details';
import type { GetFieldsData } from '../../document_details/shared/hooks/use_get_fields_data';
import { useGetFieldsData } from '../../document_details/shared/hooks/use_get_fields_data';
=======
import { useIsInSecurityApp } from '../../../../common/hooks/is_in_security_app';
import { PageScope } from '../../../../data_view_manager/constants';
import { useBrowserFields } from '../../../../data_view_manager/hooks/use_browser_fields';
import { useDataView } from '../../../../data_view_manager/hooks/use_data_view';
import { useTimelineEventsDetails } from '../../../../timelines/containers/details';
import type { GetFieldsData } from '../../../shared/hooks/use_get_fields_data';
import { useGetFieldsData } from '../../../shared/hooks/use_get_fields_data';
>>>>>>> e62b6ba1c496 ([Security Solution] Fix the attack flyout "Copy link to attack" share link (#309317)):x-pack/solutions/security/plugins/security_solution/public/flyout_v2/attack/main/hooks/use_attack_details.ts

export interface UseAttackEventDetailsParams {
  /**
   * ID of the attack document
   */
  attackId: string | undefined;
  /**
   * Name of the index used in the parent's page. Only used when the attacks data view can't be:
   * outside the Security app, or if that data view failed to load (see below).
   */
  indexName: string | undefined;
}

export interface UseAttackEventDetailsResult {
  /**
   * The attack discovery alert object constructed from the search hit
   */
  attack: AttackDiscoveryAlert | null;
  /**
   * An object containing fields by type
   */
  browserFields: BrowserFields;
  /**
   * An array of field objects with category and value
   */
  dataFormattedForFieldBrowser: TimelineEventsDetailsItem[] | null;
  /**
   * The actual raw document object
   */
  searchHit: SearchHit | undefined;
  /**
   * Retrieves searchHit values for the provided field
   */
  getFieldsData: GetFieldsData;
  /**
   * Whether the data is loading
   */
  loading: boolean;
  /**
   * Refetch the attack document from the server
   */
  refetch: () => Promise<void>;
}

export const useAttackDetails = ({
  attackId,
  indexName,
}: UseAttackEventDetailsParams): UseAttackEventDetailsResult => {
  // Now we are retrieving all the browserFields from the data view associated with the attacks page
  // TODO following the useCreateEaseAlertsDataView pattern, we should create a specific data view for the attack details
  // https://github.com/elastic/kibana/issues/244205
  const pageScope = PageScope.attacks;
<<<<<<< HEAD:x-pack/solutions/security/plugins/security_solution/public/flyout/attack_details/hooks/use_attack_details.ts
  const { dataView } = useDataView(pageScope);
  const browserFields = useBrowserFields(pageScope);
=======
  const { dataView, status: dataViewStatus } = useDataView(pageScope);
  const browserFields = useBrowserFields(dataView);
>>>>>>> e62b6ba1c496 ([Security Solution] Fix the attack flyout "Copy link to attack" share link (#309317)):x-pack/solutions/security/plugins/security_solution/public/flyout_v2/attack/main/hooks/use_attack_details.ts

  const runtimeMappings = dataView?.getRuntimeMappings() as RunTimeMappings;

  // Read the attack through the attacks data view's index pattern (the attack discovery alerts
  // aliases) rather than the index the caller passed. Callers can pass the attack's concrete
  // backing index (e.g. `.internal.alerts-security.attack.discovery.alerts-default-000001`, which
  // is what "Copy link to attack" puts in the URL), and roles are typically granted the aliases
  // only, not the `.internal.…` index behind them. The details query runs with
  // `ignore_unavailable: true`, so an unauthorized index silently returns no hit and the flyout
  // shows "Unable to fetch attack document". The attack `_id` is unique across those aliases.
  // Inside the Security app, wait for the data view (like the document flyout does) instead of
  // searching the caller's index first, which would flash that error before the real result.
  // Outside the Security app the data view is never initialized, so use the caller's index; also
  // fall back to it if the data view failed to load.
  const isInSecurityApp = useIsInSecurityApp();
  const isWaitingForDataView =
    isInSecurityApp && (dataViewStatus === 'pristine' || dataViewStatus === 'loading');
  const dataViewIndexPattern = dataViewStatus === 'ready' ? dataView?.getIndexPattern() : undefined;
  const resolvedIndexName = dataViewIndexPattern || indexName || '';

  const [isFetching, dataFormattedForFieldBrowser, searchHit, , refetch] = useTimelineEventsDetails(
    {
      indexName: resolvedIndexName,
      eventId: attackId || '',
      runtimeMappings,
      skip: !attackId || isWaitingForDataView,
    }
  );
  const loading = (!!attackId && isWaitingForDataView) || isFetching;

  // build AttackDiscoveryAlert from raw _source using shared document-API-internal transform
  // returns null when source/attackId missing or transform throws
  const attack = useMemo(() => {
    const source = searchHit?._source;
    if (!source || !attackId) {
      return null;
    }
    try {
      const apiAlert = transformAttackDiscoveryAlertDocumentToApi({
        attackDiscoveryAlertDocument: source as AttackDiscoveryAlertDocument,
        enableFieldRendering: true,
        id: searchHit._id ?? attackId,
        index: searchHit._index,
        withReplacements: true,
      });
      return transformAttackDiscoveryAlertFromApi(apiAlert);
    } catch {
      return null;
    }
  }, [attackId, searchHit]);

  const { getFieldsData } = useGetFieldsData({ fieldsData: searchHit?.fields });

  return {
    attack,
    browserFields,
    dataFormattedForFieldBrowser,
    searchHit,
    getFieldsData,
    loading,
    refetch,
  };
};
