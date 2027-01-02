/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { createRouter, RouterProvider, type RouteMap } from '@kbn/typed-react-router-config';
import { createDigitalExperienceRoutes } from '../route_definitions';

const router = createRouter<RouteMap>(createDigitalExperienceRoutes());

export const renderApplicationTab = (element: React.ReactElement, path: string) => {
  const history = createMemoryHistory({ initialEntries: [path] });
  render(
    <I18nProvider>
      <EuiProvider>
        <RouterProvider history={history} router={router}>
          {element}
        </RouterProvider>
      </EuiProvider>
    </I18nProvider>
  );
  return history;
};
