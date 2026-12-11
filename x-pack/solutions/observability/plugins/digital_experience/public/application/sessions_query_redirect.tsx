/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import qs from 'query-string';
import { Redirect, useLocation, useRouteMatch } from 'react-router-dom';
import { toReactRouterPath } from '@kbn/typed-react-router-config';
import { SESSION_DETAIL_ROUTE, SESSIONS_ROUTE } from '../route_definitions';
import { sessionsListQueryRt } from '../utils/sessions_list_query';

const sessionsPaths = [SESSIONS_ROUTE, SESSION_DETAIL_ROUTE].map(toReactRouterPath);

/** Clean up malformed Sessions query values before the typed router reads the location. */
export function SessionsQueryRedirect({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const location = useLocation();
  const match = useRouteMatch({ path: sessionsPaths, exact: true });

  if (!match || !location.search) {
    return <>{children}</>;
  }

  const query = qs.parse(location.search);
  const invalidKeys = Object.entries(sessionsListQueryRt.props)
    .filter(([key, codec]) => key in query && codec.decode(query[key])._tag === 'Left')
    .map(([key]) => key);

  if (invalidKeys.length === 0) {
    return <>{children}</>;
  }

  for (const key of invalidKeys) {
    delete query[key];
  }

  return <Redirect to={{ ...location, search: qs.stringify(query) }} />;
}
