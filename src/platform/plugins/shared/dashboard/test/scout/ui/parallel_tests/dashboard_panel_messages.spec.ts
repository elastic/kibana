/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DashboardApiDataInput } from '@kbn/as-code-dashboard-schema';
import { spaceTest } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

type DashboardPanel = NonNullable<DashboardApiDataInput['panels']>[number];

interface PanelGrid {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PanelMessageCase {
  /** The state the panel is in, used in the test title. */
  state: string;
  /** Unique on the dashboard, used to find the panel. */
  panelTitle: string;
  createPanel: (title: string, grid: PanelGrid) => DashboardPanel;
  messageTestSubj: string;
  expectedTexts: readonly string[];
}

const PANEL_HEIGHT = 12;

const esqlMetricPanel =
  (query: string) =>
  (title: string, grid: PanelGrid): DashboardPanel => ({
    type: 'vis',
    grid,
    config: {
      type: 'metric',
      title,
      data_source: { type: 'esql', query },
      metrics: [{ type: 'primary', column: 'count' }],
    },
  });

// One entry per panel message from https://github.com/elastic/kibana/issues/296029.
const PANEL_MESSAGE_CASES: readonly PanelMessageCase[] = [
  {
    state: 'an ES|QL panel whose data source is missing',
    panelTitle: 'Missing FROM source',
    createPanel: esqlMetricPanel('FROM scout-missing-logs | STATS count = COUNT(*)'),
    messageTestSubj: 'dataSourceNotFoundMessage',
    expectedTexts: ['Data source not found', 'scout-missing-logs'],
  },
  {
    state: 'an ES|QL panel whose data sources are all missing',
    panelTitle: 'Missing FROM sources',
    createPanel: esqlMetricPanel('FROM scout-missing-a, scout-missing-b | STATS count = COUNT(*)'),
    messageTestSubj: 'dataSourceNotFoundMessage',
    expectedTexts: ['Data source not found', 'scout-missing-a', 'scout-missing-b'],
  },
  {
    state: 'an ES|QL panel whose LOOKUP JOIN index is missing',
    panelTitle: 'Missing LOOKUP JOIN index',
    createPanel: esqlMetricPanel(
      'FROM logstash-* | LOOKUP JOIN scout-missing-lookup ON geo.src | STATS count = COUNT(*)'
    ),
    messageTestSubj: 'dataSourceNotFoundMessage',
    expectedTexts: ['Data source not found', 'scout-missing-lookup'],
  },
  {
    state: 'an ES|QL panel where one of the data sources is missing',
    panelTitle: 'Missing source next to an existing one',
    // The missing name matches "logstash-*", which every viewer role can read. For a name the viewer
    // can't read, Elasticsearch answers with a 403 instead of "index not found".
    createPanel: esqlMetricPanel(
      'FROM logstash-2015.09.22, logstash-scout-missing | STATS count = COUNT(*)'
    ),
    messageTestSubj: 'dataSourceNotFoundMessage',
    expectedTexts: ['Data source not found', 'logstash-scout-missing'],
  },
];

// Local only: MKI runs with cross-project search, where Elasticsearch names only the first
// missing FROM source and returns a 403 for names the viewer can't read.
// Re-enable the test when https://github.com/elastic/esql-planning/issues/3167 is fixed.
const LOCAL_TAGS = [
  '@local-stateful-classic',
  '@local-serverless-search',
  '@local-serverless-observability_complete',
  '@local-serverless-security_complete',
];

spaceTest.describe('Panel messages (dashboard)', { tag: LOCAL_TAGS }, () => {
  let dashboardId: string;

  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    dashboardId = await apiServices.dashboard.create(
      {
        title: `Panel messages - ${scoutSpace.id}`,
        panels: PANEL_MESSAGE_CASES.map(({ panelTitle, createPanel }, index) =>
          createPanel(panelTitle, { x: 0, y: index * PANEL_HEIGHT, w: 24, h: PANEL_HEIGHT })
        ),
      },
      scoutSpace.id
    );
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsViewer();
  });

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest('each panel shows the message for its state', async ({ page, pageObjects }) => {
    await pageObjects.dashboard.openDashboardWithId(dashboardId, { waitForRender: false });

    for (const { state, panelTitle, messageTestSubj, expectedTexts } of PANEL_MESSAGE_CASES) {
      await spaceTest.step(`shows a message for ${state}`, async () => {
        const message = pageObjects.dashboard
          .getPanelHoverActionsLocator(panelTitle)
          .getByTestId(messageTestSubj);
        await expect(message).toBeVisible();
        for (const text of expectedTexts) {
          await expect(message).toContainText(text);
        }
      });
    }

    // The inspector covers the dashboard, so this runs after the panels are checked.
    await spaceTest.step('view details opens the failed request in the inspector', async () => {
      const [{ panelTitle, messageTestSubj }] = PANEL_MESSAGE_CASES;
      await pageObjects.dashboard
        .getPanelHoverActionsLocator(panelTitle)
        .getByTestId(`${messageTestSubj}-viewDetails`)
        .click();
      await expect(page.testSubj.locator('inspectorPanel')).toBeVisible();
    });
  });
});
