/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';

export type { ClientConfigType } from './types';
export { Job } from './job';
export * from './job_completion_notifications';
export { InternalApiClientProvider, useInternalApiClient } from './context';
export { useCheckIlmPolicyStatus } from './hooks';
export { ReportingAPIClient } from './reporting_api_client';
export { checkLicense } from './license_check';
export { DEFAULT_USE_CSV_V2 } from './share/shared/get_search_csv_job_params';

import type { CoreSetup, CoreStart, NotificationsStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { useKibana as _useKibana } from '@kbn/kibana-react-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';

/* Services received through useKibana context
 * @internal
 */
export interface KibanaContext {
  http: CoreSetup['http'];
  application: CoreStart['application'];
  settings: CoreStart['settings'];
  uiSettings: CoreStart['uiSettings'];
  docLinks: CoreStart['docLinks'];
  data: DataPublicPluginStart;
  share: SharePluginStart;
  actions: ActionsPublicPluginSetup;
  notifications: NotificationsStart;
  license$: LicensingPluginStart['license$'];
  userProfile: CoreStart['userProfile'];
}

export const useKibana = () => _useKibana<KibanaContext>();
