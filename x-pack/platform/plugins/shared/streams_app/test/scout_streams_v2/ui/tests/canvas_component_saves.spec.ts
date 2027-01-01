/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { tags, type ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { withDiscardDestination, type StreamsUnit } from '@kbn/streams-schema';
import { mockComponentCatalogue } from '../../../scout/common/ui/fixtures/component_catalogue_mocks';
import type { StreamsApp } from '../../../scout/common/ui/fixtures/page_objects/streams_app';
import { mockUnitValidate } from '../../../scout/common/ui/fixtures/unit_validate_mocks';
import { test } from '../fixtures';

const SOURCE = 'intake';
const FIRST = 'primary';
const SECOND = 'backup';
const CREATED = 'archive';
const DISCARD = 'streams--discard';

const initialUnit: StreamsUnit.GetResponse = {
  unit: withDiscardDestination({
    sources: [{ id: SOURCE, name: SOURCE, type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [FIRST, SECOND].map((id) => ({
      id,
      name: id,
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [{ name: 'index', value: `logs-${id}.otel-default` }],
    })),
    pipelines: [
      {
        id: 'p-intake',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: [SOURCE] },
          { name: 'destinations', value: [FIRST] },
        ],
      },
    ],
  }),
  ui_metadata: {},
};

const stageLine = async (
  page: ScoutPage,
  streams: StreamsApp,
  { label, id }: { label: RegExp; id: string } = { label: /^Destination: backup\b/, id: SECOND }
) => {
  const source = page.getByLabel(/^Source: intake\b/);
  const destination = page.getByLabel(label);
  const handle = source.getByLabel('Drag to connect this source');
  await handle.hover();
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error('Source connection handle is not visible');
  await page.mouse.down();
  try {
    // React Flow enables the drop target only after the pointer starts moving.
    await page.mouse.move(bounds.x + bounds.width / 2 + 5, bounds.y + bounds.height / 2);
    await destination.getByLabel('Drop to connect a source').hover();
  } finally {
    await page.mouse.up();
  }
  await expect(streams.getCanvasEdge(`unit-connection-${SOURCE}->${id}`)).toBeVisible();
};

const createDestination = async (page: ScoutPage, streams: StreamsApp) => {
  await streams.canvasAddDestination.click();
  await page.testSubj.locator('streamsCreateDestinationName').fill(CREATED);
  await page.testSubj.locator('streamsCreateDestinationSubmit').click();
  await expect(page.testSubj.locator('streamsCreateDestinationModal')).toBeHidden();
  await expect(streams.getCanvasDestinationNode(CREATED)).toBeVisible();
};

test.describe('Stream map component saves', { tag: tags.serverless.observability.complete }, () => {
  let writes: StreamsUnit.GetResponse[];

  let restoreCanvasSetting: (() => Promise<void>) | undefined;

  test.beforeAll(async ({ kbnClient }) => {
    const setting = OBSERVABILITY_STREAMS_ENABLE_CANVAS;
    const previous = await kbnClient.uiSettings.get(setting);
    if (previous === true) return;
    await kbnClient.uiSettings.update({ [setting]: true });
    restoreCanvasSetting = async () => {
      if (previous === undefined) {
        await kbnClient.uiSettings.unset(setting);
      } else {
        await kbnClient.uiSettings.update({ [setting]: previous });
      }
    };
  });

  test.beforeEach(async ({ browserAuth, page, pageObjects: { streams } }) => {
    writes = [];
    await browserAuth.loginAsAdmin();
    await mockComponentCatalogue(page);
    await mockUnitValidate(page);
    await page.route('**/internal/streams/unit/default', async (route) => {
      if (route.request().method() === 'PUT') {
        writes.push(route.request().postDataJSON());
        await route.fulfill({ json: { acknowledged: true } });
      } else {
        const { unit, ui_metadata } = writes.at(-1) ?? initialUnit;
        await route.fulfill({ json: { unit, ui_metadata } });
      }
    });
    await page.route('**/internal/streams/unit/*/_stats', (route) =>
      route.fulfill({
        json: {
          components: { destinations: {}, processors: {}, sources: {} },
          meta: { window: { start: '2026-01-01T00:00:00.000Z', end: '2026-01-01T00:15:00.000Z' } },
        },
      })
    );
    await page.route('**/internal/streams/unit/*/_resolve_indices?**', (route) =>
      route.fulfill({ json: { destinations: {} } })
    );
    await page.route('**/internal/streams/destinations/api_key/privileges', (route) =>
      route.fulfill({ json: { canCreate: true } })
    );
    await streams.gotoStreamsLayoutTab('map');
  });

  test.afterAll(async () => {
    await restoreCanvasSetting?.();
  });

  test('stages the destination and its wiring until Save changes', async ({
    page,
    pageObjects: { streams },
  }) => {
    const destination = streams.getCanvasDestinationNode(CREATED);
    const unsavedLine = streams.getCanvasEdge(`unit-connection-${SOURCE}->${SECOND}`);
    await stageLine(page, streams);
    await expect(streams.canvasUndo).toBeEnabled();
    await createDestination(page, streams);
    expect(writes).toHaveLength(0);

    await streams.canvasUndo.click();
    await expect(destination).toBeHidden();
    await expect(unsavedLine).toBeVisible();
    await expect(streams.canvasSaveChanges).toBeEnabled();

    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(streams.getCanvasDestinationNode(FIRST)).toBeVisible();
    await expect(destination).toBeHidden();
    await expect(unsavedLine).toBeHidden();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    expect(writes).toHaveLength(0);

    await stageLine(page, streams);
    await createDestination(page, streams);
    await streams.saveCanvasChanges();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    expect(writes).toHaveLength(1);
    expect(writes[0].unit.destinations).toContainEqual(expect.objectContaining({ name: CREATED }));
    expect(writes[0].unit.pipelines).not.toStrictEqual(initialUnit.unit.pipelines);
    await expect(unsavedLine).toBeVisible();
    await expect(destination).toBeVisible();
  });

  test('asks before saving a line to Discard, then keeps the line after a reload', async ({
    page,
    pageObjects: { streams },
  }) => {
    const discardLine = { label: /^Destination: Discard\b/, id: DISCARD };
    await stageLine(page, streams, discardLine);
    await streams.canvasSaveChanges.click();
    await expect(page.testSubj.locator('streamsCanvasReviewDiscard')).toBeVisible();
    await expect(streams.canvasReviewSave).toBeDisabled();
    expect(writes).toHaveLength(0);

    await page.testSubj.locator('streamsCanvasReviewDiscardAcknowledge').check();
    await streams.canvasReviewSave.click();
    await expect(streams.canvasReviewModal).toBeHidden();
    expect(writes).toHaveLength(1);
    expect(writes[0].unit.destinations.filter(({ id }) => id === DISCARD)).toHaveLength(1);

    await page.reload();
    await expect(streams.getCanvasEdge(`unit-connection-${SOURCE}->${DISCARD}`)).toBeVisible();
  });

  test('a connected destination flyout delete can be undone before saving', async ({
    page,
    pageObjects: { streams },
  }) => {
    const destination = streams.getCanvasDestinationNode(FIRST);
    const edge = streams.getCanvasEdge(`unit-connection-${SOURCE}->${FIRST}`);
    const saveChanges = streams.canvasSaveChanges;
    await expect(edge).toBeVisible();
    const removeDestination = async () => {
      await streams.clickCanvasNode(destination);
      await page.testSubj.locator('streamsDeleteDestinationButton').click();
      await page.testSubj.locator('confirmModalConfirmButton').click();
      await expect(destination).toBeHidden();
      await expect(edge).toBeHidden();
      await expect(page.testSubj.locator('streamsUnitDestinationFlyout')).toBeHidden();
      expect(writes).toHaveLength(0);
    };

    await removeDestination();
    await streams.canvasUndo.click();
    await expect(destination).toBeVisible();
    await expect(edge).toBeVisible();
    await expect(saveChanges).toBeDisabled();
    expect(writes).toHaveLength(0);

    await removeDestination();
    await streams.saveCanvasChanges();
    await expect(saveChanges).toBeDisabled();
    expect(writes).toHaveLength(1);
    expect(writes[0].unit.destinations.map(({ id }) => id)).toStrictEqual([SECOND, DISCARD]);
    expect(writes[0].unit.pipelines).toStrictEqual([]);
  });

  test('Discard drops staged edits without a request', async ({
    page,
    pageObjects: { streams },
  }) => {
    const unsavedLine = streams.getCanvasEdge(`unit-connection-${SOURCE}->${SECOND}`);
    await expect(streams.canvasDiscardChanges).toBeDisabled();
    await stageLine(page, streams);
    await expect(unsavedLine).toHaveAttribute('data-unsaved', 'true');
    await expect(streams.canvasUnsavedCount).toHaveText('1 unsaved change');

    await streams.canvasDiscardChanges.click();
    await streams.canvasDiscardConfirm.click();
    await expect(streams.canvasDiscardModal).toBeHidden();
    await expect(unsavedLine).toBeHidden();
    await expect(streams.canvasUnsavedCount).toBeEmpty();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    expect(writes).toHaveLength(0);
  });
});
