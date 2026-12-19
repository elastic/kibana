/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';

import type { CoreStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { KqlPluginSetup } from '@kbn/kql/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';

import type { ControlsPluginStartDeps } from '../types';

export let autocompleteSettings: ReturnType<
  KqlPluginSetup['autocomplete']['getAutocompleteSettings']
>;
export let coreServices: CoreStart;
export let dataService: DataPublicPluginStart;
export let dataViewsService: DataViewsPublicPluginStart;
export let fieldFormatsService: FieldFormatsStart;
export let uiActionsService: UiActionsStart;

const servicesReady$ = new BehaviorSubject(false);

/** Keeps the KQL autocomplete limits available to controls after setup. */
export const setAutocompleteSettings = (settings: typeof autocompleteSettings) => {
  autocompleteSettings = settings;
};

export const setKibanaServices = (kibanaCore: CoreStart, deps: ControlsPluginStartDeps) => {
  coreServices = kibanaCore;
  dataService = deps.data;
  dataViewsService = deps.dataViews;
  fieldFormatsService = deps.fieldFormats;
  uiActionsService = deps.uiActions;

  servicesReady$.next(true);
};

export const untilPluginStartServicesReady = () => {
  if (servicesReady$.value) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const subscription = servicesReady$.subscribe((isInitialized) => {
      if (isInitialized) {
        subscription.unsubscribe();
        resolve();
      }
    });
  });
};
