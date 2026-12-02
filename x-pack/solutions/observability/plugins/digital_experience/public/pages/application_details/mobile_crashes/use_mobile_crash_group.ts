/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import { MAX_CRASH_TYPE_LENGTH } from '../../../../common/mobile/crash_fingerprint';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import type { MobileCrashGroupDetailResponse } from '../../../../common/types/mobile';
import { useApiClient } from '../../../hooks/use_api_client';
import { useMobileFiltersQuery } from '../mobile_overview/use_mobile_filters_query';

const toCrashTypeParam = (knownType: string | null | undefined): string | undefined => {
  if (knownType === undefined) {
    return undefined;
  }
  if (knownType === null) {
    return '';
  }
  return knownType.length <= MAX_CRASH_TYPE_LENGTH ? knownType : undefined;
};

export interface MobileCrashGroupState {
  /** The response of the current group and filters, `undefined` while they load. */
  detail: MobileCrashGroupDetailResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

/**
 * A crash or freeze group's detail, over the URL's filters and range. `crashType` is the group's type when the
 * list has it (`null` for none): the request sends it to fingerprint fewer crashes, but a list that
 * loads later doesn't fetch the detail again.
 */
export const useMobileCrashGroup = (
  serviceName: string,
  fingerprint: string,
  crashType?: string | null,
  kind: CrashGroupKind = 'crashes'
): MobileCrashGroupState => {
  const apiClient = useApiClient();
  const { toQuery, key } = useMobileFiltersQuery();
  // The group and the URL's params, so another group never shows the last one's detail.
  const paramsKey = JSON.stringify([serviceName, fingerprint, kind, key]);
  const crashTypeRef = useRef(crashType);
  crashTypeRef.current = crashType;

  const {
    value: fetched,
    loading,
    error,
    refresh,
  } = useAbortableAsync(
    async ({ signal }) => {
      const crashTypeParam = toCrashTypeParam(crashTypeRef.current);
      return {
        paramsKey,
        response: await apiClient.fetch(
          'GET /internal/digital_experience/mobile_applications/{serviceName}/crash_groups/{fingerprint}',
          {
            signal,
            params: {
              path: { serviceName, fingerprint },
              query: {
                ...toQuery(),
                kind,
                ...(crashTypeParam === undefined ? {} : { crashType: crashTypeParam }),
              },
            },
          }
        ),
      };
    },
    [apiClient, serviceName, fingerprint, kind, toQuery, paramsKey],
    { unsetValueOnError: true }
  );
  // Loading from the render the group or params change in, so no frame shows the last detail.
  const isCurrent = fetched?.paramsKey === paramsKey;
  const isLoading = loading || (!isCurrent && !error);
  return {
    detail: isLoading ? undefined : fetched?.response,
    isLoading,
    error: loading ? undefined : error,
    refresh,
  };
};
