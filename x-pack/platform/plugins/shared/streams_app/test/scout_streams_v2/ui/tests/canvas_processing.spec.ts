/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags, type ScoutPage } from '@kbn/scout';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { expect } from '@kbn/scout/ui';
import type { StreamsUnit } from '@kbn/streams-schema';
import { test } from '../fixtures';
import {
  CATALOGUE_SNAPSHOT,
  mockComponentCatalogue,
} from '../../../scout/common/ui/fixtures/component_catalogue_mocks';
import {
  mockUnitRevision,
  mockUnitValidate,
  type MockedUnitResponse,
} from '../../../scout/common/ui/fixtures/unit_validate_mocks';

const SOURCE_ID = 'canvas-processing-source';
const DESTINATION_ID = 'canvas-processing-destination';
const FANOUT_SOURCE_ID = 'canvas-processing-fanout-source';
const FANOUT_DESTINATION_IDS = ['canvas-processing-fanout-a', 'canvas-processing-fanout-b'];

const elasticsearchDestination = (
  id: string
): StreamsUnit.GetResponse['unit']['destinations'][number] => ({
  id,
  name: id,
  type: 'elasticsearch',
  supported_telemetry: ['logs'],
  config: [{ name: 'index', value: `logs-${id.replaceAll('-', '_')}.otel-default` }],
});

/**
 * Unit writes go through the config distributor, which the test stack does not
 * run, so the unit is served from a mock and saves are captured instead.
 */
const MOCK_UNIT: StreamsUnit.GetResponse = {
  unit: {
    sources: [
      { id: SOURCE_ID, name: SOURCE_ID, type: 'otlp', supported_telemetry: ['logs'] },
      { id: FANOUT_SOURCE_ID, name: FANOUT_SOURCE_ID, type: 'otlp', supported_telemetry: ['logs'] },
    ],
    destinations: [DESTINATION_ID, ...FANOUT_DESTINATION_IDS].map(elasticsearchDestination),
    pipelines: [
      {
        id: `p-${SOURCE_ID}`,
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: [SOURCE_ID] },
          { name: 'destinations', value: [DESTINATION_ID] },
        ],
      },
      {
        id: `p-${FANOUT_SOURCE_ID}`,
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: [FANOUT_SOURCE_ID] },
          { name: 'destinations', value: FANOUT_DESTINATION_IDS },
        ],
      },
    ],
  },
  ui_metadata: {},
};

const mockUnit = async (page: ScoutPage, writes: StreamsUnit.GetResponse[]) => {
  let stored: MockedUnitResponse = { ...MOCK_UNIT, revision: mockUnitRevision(1) };
  await page.route('**/internal/streams/unit/default', async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(stored),
      });
      return;
    }
    if (method === 'PUT') {
      // A later GET serves the unit and layout of the save, never its precondition or secrets.
      const { unit, ui_metadata: uiMetadata }: StreamsUnit.UpsertRequest = route
        .request()
        .postDataJSON();
      writes.push({ unit, ui_metadata: uiMetadata });
      stored = { unit, ui_metadata: uiMetadata, revision: mockUnitRevision(writes.length + 1) };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ acknowledged: true, revision: stored.revision }),
      });
      return;
    }
    await route.continue();
  });
  // The unit is only a mock, so the real stats route would answer 404 for it. A failed stats
  // request raises a toast that covers the flyout buttons.
  await page.route('**/internal/streams/unit/*/_stats', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        components: { destinations: {}, processors: {}, sources: {} },
        meta: { window: { start: '2026-01-01T00:00:00.000Z', end: '2026-01-01T00:15:00.000Z' } },
      }),
    });
  });
};

test.describe('Stream canvas - processing', { tag: tags.serverless.observability.complete }, () => {
  let writes: StreamsUnit.GetResponse[];

  test.beforeAll(async ({ kbnClient }) => {
    await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
  });

  test.beforeEach(async ({ browserAuth, page, pageObjects: { streams } }) => {
    writes = [];
    await browserAuth.loginAsAdmin();
    await mockUnit(page, writes);
    await mockUnitValidate(page);
    await mockComponentCatalogue(page);
    await streams.gotoStreamsLayoutTab('map');
  });

  test.afterAll(async ({ kbnClient }) => {
    await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: false });
  });

  test('adds a processing node between a source and a destination', async ({
    pageObjects: { streams },
  }) => {
    await streams.openCanvasEdgeMenu(`unit-connection-${SOURCE_ID}->${DESTINATION_ID}`);
    await streams.canvasEdgeMenuAddProcessing.click();

    await expect(streams.processingFlyout).toBeVisible();
    await streams.processingFlyout.getByTestId('streamsProcessingFlyoutEmptyAddProcessor').click();
    await streams.addAddFieldsProcessor('team', 'core');

    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutStepSummary')
    ).toHaveText('upsert attributes.team = "core"');
    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutStepSignal-logs')
    ).toHaveText('Logs');

    await streams.processingFlyoutSave.click();
    await expect(streams.processingFlyout).toBeHidden();
    await expect(streams.canvasProcessingNode).toBeVisible();
    await expect(streams.canvasSaveChanges).toBeEnabled();
    expect(writes).toHaveLength(0);

    await streams.saveCanvasChanges();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    expect(writes).toHaveLength(1);
    const [{ unit }] = writes;

    // The summary reads the same for the field shape the catalogue no longer accepts, so the
    // body is what tells them apart.
    expect(unit.processors).toHaveLength(1);
    const [processor] = unit.processors ?? [];
    expect(processor).toMatchObject({ id: 'add-fields-1', type: 'add_fields' });
    const fields = processor.config?.find(({ name }) => name === 'fields')?.value;
    expect(fields).toMatchObject([{ location: 'attributes', name: 'team', value: 'core' }]);
    expect(fields).not.toHaveProperty('0.path');
    expect(unit.pipelines).toContainEqual({
      id: `p-${SOURCE_ID}`,
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: [SOURCE_ID] },
        { name: 'processors', value: ['add-fields-1'] },
        { name: 'destinations', value: [DESTINATION_ID] },
      ],
    });
    expect(unit.pipelines).toHaveLength(MOCK_UNIT.unit.pipelines.length);
  });

  test('processes one fan-out line on a pipeline of its own', async ({
    pageObjects: { streams },
  }) => {
    await streams.openCanvasEdgeMenu(
      `unit-connection-${FANOUT_SOURCE_ID}->${FANOUT_DESTINATION_IDS[0]}`
    );

    await expect(streams.canvasEdgeMenuAddProcessing).toBeEnabled();
    await expect(streams.canvasEdgeMenuAddRouting).toBeEnabled();
    await streams.canvasEdgeMenuAddProcessing.click();
    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutEmpty')
    ).toBeVisible();
    await streams.processingFlyout.getByTestId('streamsProcessingFlyoutEmptyAddProcessor').click();
    await streams.addAddFieldsProcessor('team', 'core');

    await streams.processingFlyoutSave.click();
    await expect(streams.processingFlyout).toBeHidden();
    await expect(streams.canvasProcessingNode).toBeVisible();
    await expect(streams.canvasSaveChanges).toBeEnabled();
    expect(writes).toHaveLength(0);

    await streams.saveCanvasChanges();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    expect(writes).toHaveLength(1);
    const [{ unit }] = writes;

    expect(unit.pipelines).toContainEqual({
      id: `p-${FANOUT_SOURCE_ID}`,
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: [FANOUT_SOURCE_ID] },
        { name: 'destinations', value: [FANOUT_DESTINATION_IDS[1]] },
      ],
    });
    expect(unit.pipelines).toContainEqual({
      id: `p-${FANOUT_SOURCE_ID}-2`,
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: [FANOUT_SOURCE_ID] },
        { name: 'processors', value: ['add-fields-1'] },
        { name: 'destinations', value: [FANOUT_DESTINATION_IDS[0]] },
      ],
    });
  });

  test('keeps the editor open when the distributor rejects the processor', async ({
    page,
    pageObjects: { streams },
  }) => {
    await mockComponentCatalogue(page, {
      validation: {
        valid: false,
        diagnostics: [
          {
            severity: 'error',
            code: 'E028_INVALID_CONFIG_TYPE',
            message: 'action must be one of upsert, update, insert',
          },
        ],
      },
    });
    await streams.openCanvasEdgeMenu(`unit-connection-${SOURCE_ID}->${DESTINATION_ID}`);
    await streams.canvasEdgeMenuAddProcessing.click();
    await streams.processingFlyout.getByTestId('streamsProcessingFlyoutEmptyAddProcessor').click();
    await streams.addAddFieldsProcessor('team', 'core');

    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutEditorDiagnostics')
    ).toContainText('E028_INVALID_CONFIG_TYPE');
    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutEditor')
    ).toBeVisible();
    await expect(streams.processingFlyoutSave).toBeDisabled();
  });

  test('shows processing read-only when the catalogue shape is newer than Kibana', async ({
    page,
    pageObjects: { streams },
  }) => {
    await mockComponentCatalogue(page, {
      catalogue: { ...CATALOGUE_SNAPSHOT, schema_version: 'v2' },
    });
    await streams.openCanvasEdgeMenu(`unit-connection-${SOURCE_ID}->${DESTINATION_ID}`);
    await streams.canvasEdgeMenuAddProcessing.click();

    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutUnsupportedCatalogue')
    ).toBeVisible();
    await expect(
      streams.processingFlyout.getByTestId('streamsProcessingFlyoutEmptyAddProcessor')
    ).toBeDisabled();
    await expect(streams.processingFlyoutSave).toBeDisabled();
  });
});
