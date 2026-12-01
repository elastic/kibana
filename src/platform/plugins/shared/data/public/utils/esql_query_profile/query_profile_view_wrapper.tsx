/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { lazy } from 'react';
import type { ApplicationStart, HttpStart } from '@kbn/core/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { InspectorViewProps } from '@kbn/inspector-plugin/public';
import type { ISearchStart } from '../../search';
import { isRecord } from './shared/json_helpers';

const QueryProfileView = lazy(() =>
  import('./query_profile_view').then((module) => ({ default: module.QueryProfileView }))
);

/** The editor of the host that opened the inspector, when it passed its query and a name for it. */
const readEditor = (options: unknown): { editorQuery?: string; editorId?: string } =>
  isRecord(options) &&
  typeof options.editorQuery === 'string' &&
  typeof options.editorId === 'string'
    ? { editorQuery: options.editorQuery, editorId: options.editorId }
    : {};

/** Returns the lazy panel registered as the Query profile inspector view. */
export const getQueryProfileViewComponent =
  (
    getStartServices: () => {
      search: ISearchStart;
      http: HttpStart;
      licensing?: LicensingPluginStart;
      application: ApplicationStart;
    }
  ) =>
  ({ adapters, options }: InspectorViewProps) => {
    const { search, http, licensing, application } = getStartServices();
    return (
      <QueryProfileView
        adapters={adapters}
        search={search}
        http={http}
        licensing={licensing}
        application={application}
        {...readEditor(options)}
      />
    );
  };
