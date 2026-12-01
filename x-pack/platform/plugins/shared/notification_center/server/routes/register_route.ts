/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IRouter,
  RequestHandler,
  RouteSecurity,
  RouteValidatorFullConfigRequest,
} from '@kbn/core/server';

/**
 * Static contract for a notification route class.
 * Matches the core DI `Route` shape: access lives on `options`, and the route is unversioned.
 */
export interface NotificationRouteClass<P, Q, B> {
  method: 'get' | 'post';
  path: string;
  options: { readonly access: 'internal' };
  security: RouteSecurity;
  validate: false | RouteValidatorFullConfigRequest<P, Q, B>;
}

/** Register one unversioned notification route. */
export const registerNotificationRoute = <P, Q, B>(
  router: IRouter,
  route: NotificationRouteClass<P, Q, B>,
  handler: RequestHandler<P, Q, B>
): void => {
  const config = {
    path: route.path,
    validate: route.validate,
    security: route.security,
    options: route.options,
  };

  if (route.method === 'get') {
    router.get(config, handler);
    return;
  }

  router.post(config, handler);
};
