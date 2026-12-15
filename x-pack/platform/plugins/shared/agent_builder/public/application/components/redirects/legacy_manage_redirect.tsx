/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Redirect, useLocation } from 'react-router-dom';

import { appPaths } from '../../utils/app_paths';

/** Redirects an old `/manage/*` path to the same path without the `/manage` segment. */
export const LegacyManageRedirect: React.FC = () => {
  const { pathname, search, hash } = useLocation();
  const strippedPathname = pathname.replace(/^\/manage/, '');
  const isManageRoot = strippedPathname === '' || strippedPathname === '/';

  return (
    <Redirect
      to={{ pathname: isManageRoot ? appPaths.manage.agents : strippedPathname, search, hash }}
    />
  );
};
