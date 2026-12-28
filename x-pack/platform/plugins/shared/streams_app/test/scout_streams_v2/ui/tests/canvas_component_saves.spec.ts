/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { tags, type ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import type { StreamsUnit } from '@kbn/streams-schema';
import { mockComponentCatalogue } from '../../../scout/common/ui/fixtures/component_catalogue_mocks';
import type { StreamsApp } from '../../../scout/common/ui/fixtures/page_objects/streams_app';
import {
  mockUnitRevision,
  mockUnitValidate,
  type MockedUnitResponse,
} from '../../../scout/common/ui/fixtures/unit_validate_mocks';
import { test } from '../fixtures';

const SOURCE = 'intake';
const FIRST = 'primary';
const SECOND = 'backup';
const CREATED = 'archive';
const MAP_URL = /\/v2\/unit\/default\/map(\?|$)/;

const toDestination = (id: string): StreamsUnit.GetResponse['unit']['destinations'][number] => ({
  id,
  name: id,
  type: 'elasticsearch',
  supported_telemetry: ['logs'],
  config: [{ name: 'index', value: `logs-${id}.otel-default` }],
});

const initialUnit: StreamsUnit.GetResponse = {
  unit: {
    sources: [{ id: SOURCE, name: SOURCE, type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [FIRST, SECOND].map(toDestination),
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
  },
  ui_metadata: {},
};

/** What Kibana answers a save whose expected revision is no longer stored. */
const unitChangedError = (currentRevision: StreamsUnit.Revision) => ({
  statusCode: 409,
  error: 'Conflict',
  message: 'The saved Map has changed. Reload the page and try again.',
  attributes: { data: { code: 'unit_changed', current_revision: currentRevision } },
});

const stageLine = async (page: ScoutPage, streams: StreamsApp) => {
  const source = page.getByLabel(/^Source: intake\b/);
  const destination = page.getByLabel(/^Destination: backup\b/);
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
  await expect(streams.getCanvasEdge(`unit-connection-${SOURCE}->${SECOND}`)).toBeVisible();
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
  let sentRevisions: Array<StreamsUnit.Revision | undefined>;
  let stored: MockedUnitResponse;
  let version: number;
  let failedLoads: number;

  const saveElsewhere = (destinationId: string): string => {
    version += 1;
    const { unit, ui_metadata: uiMetadata } = stored;
    stored = {
      unit: { ...unit, destinations: [...unit.destinations, toDestination(destinationId)] },
      ui_metadata: uiMetadata,
      revision: mockUnitRevision(version),
    };
    return stored.revision;
  };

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
    sentRevisions = [];
    version = 1;
    stored = { ...initialUnit, revision: mockUnitRevision(version) };
    failedLoads = 0;
    await browserAuth.loginAsAdmin();
    await mockComponentCatalogue(page);
    await mockUnitValidate(page);
    await page.route('**/internal/streams/unit/default', async (route) => {
      if (route.request().method() !== 'PUT') {
        if (failedLoads > 0) {
          failedLoads -= 1;
          await route.fulfill({
            status: 500,
            json: { statusCode: 500, error: 'Internal Server Error', message: 'Load failed' },
          });
          return;
        }
        await route.fulfill({ json: stored });
        return;
      }
      // A later GET serves the unit and layout of the save, never its precondition or secrets.
      const {
        unit,
        ui_metadata: uiMetadata,
        expected_revision: expectedRevision,
      }: StreamsUnit.UpsertRequest = route.request().postDataJSON();
      sentRevisions.push(expectedRevision);
      if (expectedRevision !== undefined && expectedRevision !== stored.revision) {
        await route.fulfill({ status: 409, json: unitChangedError(stored.revision) });
        return;
      }
      version += 1;
      stored = { unit, ui_metadata: uiMetadata, revision: mockUnitRevision(version) };
      writes.push({ unit, ui_metadata: uiMetadata });
      await route.fulfill({ json: { acknowledged: true, revision: stored.revision } });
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
    expect(writes[0].unit.destinations.map(({ id }) => id)).toStrictEqual([SECOND]);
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

  test('asks again before replacing a saved Map that changed during the review', async ({
    page,
    pageObjects: { streams },
  }) => {
    const unsavedLine = streams.getCanvasEdge(`unit-connection-${SOURCE}->${SECOND}`);
    const savedUnitChanged = page.testSubj.locator('streamsCanvasReviewSavedUnitChanged');
    const loadedRevision = stored.revision;
    await stageLine(page, streams);
    await streams.canvasSaveChanges.click();
    await expect(streams.canvasReviewSave).toBeEnabled();
    await expect(streams.canvasReviewSave).toHaveText('Save changes');

    const otherRevision = saveElsewhere(CREATED);
    await streams.canvasReviewSave.click();
    await expect(savedUnitChanged).toContainText('The saved Map has changed');
    await expect(streams.canvasReviewModal.getByTestId('streamsCanvasReviewAdded')).toBeVisible();
    await expect(streams.canvasReviewCancel).toBeEnabled();
    await expect(page.testSubj.locator('streamsCanvasReviewReload')).toBeEnabled();
    await expect(streams.canvasReviewSave).toHaveText('Save anyway');
    await expect(page.testSubj.locator('streamsCanvasReviewSaveError')).toHaveCount(0);
    await expect(unsavedLine).toHaveAttribute('data-unsaved', 'true');
    expect(sentRevisions).toStrictEqual([loadedRevision]);

    const newerRevision = saveElsewhere('standby');
    await streams.canvasReviewSave.click();
    await expect(savedUnitChanged).toContainText('The Map changed again. Confirm before saving.');
    await expect(streams.canvasReviewSave).toHaveText('Save anyway');
    await expect(unsavedLine).toHaveAttribute('data-unsaved', 'true');
    expect(sentRevisions).toStrictEqual([loadedRevision, otherRevision]);

    await streams.canvasReviewSave.click();
    await expect(streams.canvasReviewModal).toBeHidden();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    await expect(page.testSubj.locator('streamsCanvasSavedUnitChanged')).toBeHidden();
    expect(sentRevisions).toStrictEqual([loadedRevision, otherRevision, newerRevision]);
    expect(writes).toHaveLength(1);
    expect(writes[0].unit.destinations.map(({ id }) => id)).toStrictEqual([FIRST, SECOND]);

    await page.reload();
    await expect(unsavedLine).toBeVisible();
    await expect(streams.getCanvasDestinationNode(CREATED)).toBeHidden();
    await expect(streams.canvasSaveChanges).toBeDisabled();
  });

  test('Reload from the review keeps the draft until the saved Map loads', async ({
    page,
    pageObjects: { streams },
  }) => {
    const unsavedLine = streams.getCanvasEdge(`unit-connection-${SOURCE}->${SECOND}`);
    const toastList = page.components.toast();
    const reloadFromReview = async () => {
      await streams.canvasSaveChanges.click();
      await expect(page.testSubj.locator('streamsCanvasReviewSavedUnitChanged')).toBeVisible();
      await page.testSubj.locator('streamsCanvasReviewReload').click();
      await expect(streams.canvasReviewModal).toBeHidden();
      await expect(streams.canvasDiscardModal).toContainText('loads the latest saved Map');
    };
    const expectDraft = async () => {
      await expect(streams.canvasDiscardModal).toBeHidden();
      await expect(unsavedLine).toHaveAttribute('data-unsaved', 'true');
      await expect(streams.canvasUnsavedCount).toHaveText('1 unsaved change');
      await expect(streams.canvasSaveChanges).toBeEnabled();
      await expect(page).toHaveURL(MAP_URL);
    };

    await stageLine(page, streams);
    const otherRevision = saveElsewhere(CREATED);
    await mockUnitValidate(page, {
      valid: true,
      diagnostics: [],
      unit_changed: true,
      current_revision: otherRevision,
    });

    await reloadFromReview();
    await page.testSubj.locator('streamsCanvasDiscardCancel').click();
    await expectDraft();

    await reloadFromReview();
    failedLoads = 1;
    await streams.canvasDiscardConfirm.click();
    await expect(
      toastList.toasts.filter({ hasText: 'Unable to update the Map configuration' })
    ).toBeVisible();
    await expectDraft();
    await toastList.closeAll();

    await reloadFromReview();
    await streams.canvasDiscardConfirm.click();
    await expect(streams.canvasDiscardModal).toBeHidden();
    await expect(streams.getCanvasDestinationNode(CREATED)).toBeVisible();
    await expect(unsavedLine).toBeHidden();
    await expect(streams.canvasSaveChanges).toBeDisabled();
    await expect(page).toHaveURL(MAP_URL);
    expect(sentRevisions).toHaveLength(0);
  });
});
