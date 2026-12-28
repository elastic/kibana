/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactElement } from 'react';

import { openLazyFlyout } from '@kbn/presentation-util';

import { DashboardExportJsonFlyout } from '../../dashboard_app/top_nav/share/export_json/flyout/dashboard_export_json_flyout';
import { openExportReferencedObjectsFlyout } from './open_export_referenced_objects_flyout';

jest.mock('@kbn/presentation-util', () => ({ openLazyFlyout: jest.fn() }));

describe('openExportReferencedObjectsFlyout', () => {
  it('opens the Export → JSON file list at size l for the selected dashboards', async () => {
    const returnFocus = jest.fn();
    openExportReferencedObjectsFlyout({ dashboardIds: ['sales', 'web'], returnFocus });

    const [[{ loadContent, flyoutProps, returnFocus: passedReturnFocus }]] =
      jest.mocked(openLazyFlyout).mock.calls;
    expect(flyoutProps).toMatchObject({ size: 'l' });
    expect(passedReturnFocus).toBe(returnFocus);

    const closeFlyout = jest.fn();
    const content = (await loadContent({
      closeFlyout,
      ariaLabelledBy: 'title-id',
    })) as ReactElement;
    expect(content.type).toBe(DashboardExportJsonFlyout);
    expect(content.props).toMatchObject({
      title: 'export',
      dashboardIds: ['sales', 'web'],
      hasUnsavedChanges: false,
      closeFlyout,
      titleId: 'title-id',
    });
  });

  it('names the Export file export.json even for one selected dashboard', async () => {
    openExportReferencedObjectsFlyout({ dashboardIds: ['sales'] });

    const { loadContent } = jest.mocked(openLazyFlyout).mock.lastCall?.[0] ?? {};
    const content = (await loadContent?.({ closeFlyout: jest.fn(), ariaLabelledBy: 'id' })) as
      | ReactElement
      | undefined;
    expect(content?.props).toMatchObject({ title: 'export', dashboardIds: ['sales'] });
  });
});
