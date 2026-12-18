/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';
import type { ChromeBreadcrumb } from '@kbn/core/public';
import type { Route } from '@kbn/typed-react-router-config';

export type RouteBreadcrumb = Pick<ChromeBreadcrumb, 'text' | 'href'>;

export interface RouteBreadcrumbsApi {
  set(route: Route, breadcrumbs: RouteBreadcrumb[]): void;
  unset(route: Route): void;
}

// Kept separate from the provider so hook callers don't pull in `@kbn/observability-shared-plugin`.
export const RouteBreadcrumbsContext = createContext<RouteBreadcrumbsApi | undefined>(undefined);
