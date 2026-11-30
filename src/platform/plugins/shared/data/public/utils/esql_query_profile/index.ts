/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { ApplicationStart, HttpStart } from '@kbn/core/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { InspectorViewDescription } from '@kbn/inspector-plugin/public';
import type { ISearchStart } from '../../search';
import { hasEsqlInspectorRequest } from './esql_inspector_requests';
import { getQueryProfileViewComponent } from './query_profile_view_wrapper';

/** Inspector view that re-runs a logged ES|QL request with `profile: true`. */
export const getEsqlQueryProfileViewDescription = (
  getStartServices: () => {
    search: ISearchStart;
    http: HttpStart;
    licensing?: LicensingPluginStart;
    application: ApplicationStart;
  }
): InspectorViewDescription => ({
  title: i18n.translate('data.inspector.queryProfile.queryProfileTitle', {
    defaultMessage: 'Query profile',
  }),
  order: 30,
  help: i18n.translate('data.inspector.queryProfile.queryProfileTooltip', {
    defaultMessage: 'Re-run an ES|QL request and see where the time went',
  }),
  shouldShow: hasEsqlInspectorRequest,
  component: getQueryProfileViewComponent(getStartServices),
});

export { clearQueryProfileHeat, useQueryProfileHeat } from './by_command/query_profile_heat_store';
export type { QueryProfileHeat } from './by_command/query_profile_heat';
