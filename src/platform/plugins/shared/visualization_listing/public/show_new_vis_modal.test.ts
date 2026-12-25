/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { visualizationsPluginMock } from '@kbn/visualizations-plugin/public/mocks';
import { showNewVisModalFromDashboard } from './show_new_vis_modal';

test('opens the modal with the Dashboards return path and returns its close function', async () => {
  const core = coreMock.createStart();
  core.application.currentAppId$ = of('dashboards');
  const visualizations = visualizationsPluginMock.createStartContract();
  const showNewVisModal = jest.mocked(visualizations.showNewVisModal);
  const closeModal = jest.fn();
  showNewVisModal.mockReturnValue(closeModal);
  const breadcrumbs = [
    { text: 'Dashboards', href: '/app/dashboards#/list' },
    { text: 'Visualizations', href: '/app/dashboards#/list/visualizations' },
  ];
  const getBreadcrumbs = jest.fn(() => breadcrumbs);

  const close = await showNewVisModalFromDashboard(core, visualizations, getBreadcrumbs);

  expect(getBreadcrumbs).toHaveBeenCalledWith('dashboards');
  expect(showNewVisModal).toHaveBeenCalledWith({
    outsideVisualizeApp: true,
    embeddableState: { originatingApp: 'dashboards', breadcrumbs },
  });
  expect(close).toBe(closeModal);
});
