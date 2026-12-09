/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiDelayRender, EuiSkeletonText } from '@elastic/eui';
import React from 'react';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-browser';
import type { HOCProps } from '@kbn/shared-ux-table-persist';
import type {
  SavedObjectFinderFindItems,
  SavedObjectFinderItem,
  SavedObjectFinderProps,
} from './saved_object_finder';

const LazySavedObjectFinder = React.lazy(() => import('./saved_object_finder'));
const SavedObjectFinder = (props: HOCProps<SavedObjectFinderItem, SavedObjectFinderProps>) => (
  <React.Suspense
    fallback={
      <EuiDelayRender delay={300}>
        <EuiSkeletonText />
      </EuiDelayRender>
    }
  >
    <LazySavedObjectFinder {...props} />
  </React.Suspense>
);

export const getSavedObjectFinder = (
  findItems: SavedObjectFinderFindItems,
  uiSettings: IUiSettingsClient,
  savedObjectsTagging?: SavedObjectsTaggingApi
) => {
  return (props: HOCProps<SavedObjectFinderItem, SavedObjectFinderProps>) => (
    <SavedObjectFinder
      {...props}
      findItems={findItems}
      services={{ savedObjectsTagging, uiSettings }}
    />
  );
};

export type {
  SavedObjectMetaData,
  SavedObjectFinderProps,
  SavedObjectFinderFindItems,
  SavedObjectFinderFindItemsParams,
  SavedObjectFinderFindItemsResult,
} from './saved_object_finder';
export { SavedObjectFinder };
