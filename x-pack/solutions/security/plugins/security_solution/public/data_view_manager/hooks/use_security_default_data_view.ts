/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useSelector } from 'react-redux-v7';
import type { DataView } from '@kbn/data-views-plugin/public';
import { useKibana } from '../../common/lib/kibana';
import { sharedStateSelector } from '../redux/selectors';

const QUERY_KEY = 'securityDefaultDataView';

/**
 * Returns the Security default data view, regardless of the data view selected in any picker.
 * Returns undefined while loading or when the data view cannot be retrieved.
 */
export const useSecurityDefaultDataView = (): DataView | undefined => {
  const {
    services: { dataViews },
  } = useKibana();
  const { defaultDataViewId, status } = useSelector(sharedStateSelector);
  const enabled = status === 'ready' && !!defaultDataViewId && !!dataViews;

  const { data } = useQuery(
    [QUERY_KEY, defaultDataViewId],
    () => dataViews.get(defaultDataViewId ?? ''),
    { enabled }
  );

  return enabled ? data : undefined;
};
