/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spaceTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { ANIMALS_DATA_VIEW_TITLE, ANIMALS_TIME_RANGE } from '../constants';

// A copy of the animals archive that this spec owns: the animals-* indices are shared with the
// specs that run in parallel, which must not see the incomplete documents below
const CHAINING_INDEX = 'control-chaining-animals';

// Incomplete documents that are added to the copy of the animals archive to test missing fields:
// the cat has no name or sound, and the dog has no animal
const INCOMPLETE_DOCS = [
  {
    index: CHAINING_INDEX,
    id: 'control-chaining-cat',
    document: { '@timestamp': '2018-01-01T16:00:00.000Z', animal: 'cat' },
  },
  {
    index: CHAINING_INDEX,
    id: 'control-chaining-dog',
    document: { '@timestamp': '2018-01-01T16:00:00.000Z', name: 'Max', sound: 'woof' },
  },
];

// Names and sounds of the cats, with their document counts
const CAT_NAMES = { Tiger: 6, sylvester: 5 };
const CAT_SOUNDS = { hiss: 5, meow: 3, growl: 2, grr: 1 };
// Excluding the dogs keeps the dog without an animal i.e. the partial doc associated with Max
const NON_DOG_NAMES = { ...CAT_NAMES, Max: 1 };
// The only animal that meows, with the number of documents in which it does
const MEOWING_ANIMALS = { cat: 3 };

let dashboardId = '';

spaceTest.describe('Controls - chaining', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, esClient, scoutSpace }) => {
    await esClient.reindex({
      source: { index: ANIMALS_DATA_VIEW_TITLE },
      dest: { index: CHAINING_INDEX },
      refresh: true,
    });
    // Index the incomplete docs so that the exists option is offered and missing fields are tested
    await esClient.bulk({
      refresh: 'wait_for',
      operations: INCOMPLETE_DOCS.flatMap(({ index, id, document }) => [
        { index: { _index: index, _id: id } },
        document,
      ]),
    });

    const { data: dataView } = await apiServices.dataViews.create({
      title: CHAINING_INDEX,
      timeFieldName: '@timestamp',
      spaceId: scoutSpace.id,
    });

    const buildOptionsList = (title: string, fieldName: string) => ({
      type: 'options_list_control' as const,
      config: { title, data_view_id: dataView.id, field_name: fieldName },
    });

    dashboardId = await apiServices.dashboard.create(
      {
        title: 'Control chaining',
        time_range: ANIMALS_TIME_RANGE,
        pinned_panels: [
          buildOptionsList('Animal', 'animal.keyword'),
          buildOptionsList('Animal Name', 'name.keyword'),
          buildOptionsList('Animal Sound', 'sound.keyword'),
        ],
        panels: [],
      },
      scoutSpace.id
    );
  });

  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsPrivilegedUser();
  });

  spaceTest.afterAll(async ({ esClient, scoutSpace }) => {
    await esClient.indices.delete({ index: CHAINING_INDEX, ignore_unavailable: true });
    await scoutSpace.uiSettings.unset('defaultIndex');
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest(
    'selections filter the suggestions of the other controls',
    async ({ page, pageObjects }) => {
      const { controls, dashboard } = pageObjects;
      const { optionsList } = controls;

      await dashboard.openDashboardWithIdInEditMode(dashboardId);
      await expect(controls.frames).toHaveCount(3);
      const [animalId, nameId, soundId] = await controls.getControlIds();

      // Options are clicked without searching for them first: the search text stays in the control
      // and would hide the other suggestions in the steps that follow
      const select = async (controlId: string, option: string) => {
        await optionsList.openPopover(controlId);
        await optionsList.selectOption(option, { search: false });
        await optionsList.ensurePopoverIsClosed();
      };

      const expectAvailableOptions = async (
        controlId: string,
        expected: Record<string, number>
      ) => {
        await optionsList.openPopover(controlId);
        await expect.poll(() => optionsList.getAvailableOptions()).toStrictEqual(expected);
        await optionsList.ensurePopoverIsClosed();
      };

      // Every animal, name and sound in the animals archive and the incomplete documents
      const verifyUnfilteredCounts = async () => {
        await expectAvailableOptions(animalId, { dog: 12, cat: 12 });
        await expectAvailableOptions(nameId, {
          Fluffy: 6,
          Tiger: 6,
          sylvester: 5,
          Rover: 3,
          'Fee Fee': 3,
          Max: 1,
        });
        await expectAvailableOptions(soundId, {
          hiss: 5,
          ruff: 4,
          bark: 3,
          grrr: 3,
          meow: 3,
          growl: 2,
          grr: 2,
          'bow ow ow': 1,
          woof: 1,
        });
      };

      await spaceTest.step('a selection in the first control filters the others', async () => {
        await verifyUnfilteredCounts();

        await select(animalId, 'cat');

        await expectAvailableOptions(nameId, CAT_NAMES);
        await expectAvailableOptions(soundId, CAT_SOUNDS);
      });

      await spaceTest.step('a selection in the last control filters the first', async () => {
        await controls.clearSelections(animalId);
        await verifyUnfilteredCounts();

        await select(soundId, 'meow');

        await expectAvailableOptions(animalId, MEOWING_ANIMALS);
      });

      await spaceTest.step('an exists selection filters the others', async () => {
        await controls.clearSelections(soundId);
        await verifyUnfilteredCounts();

        await select(animalId, 'exists');

        await expectAvailableOptions(nameId, {
          Fluffy: 6,
          Tiger: 6,
          sylvester: 5,
          Rover: 3,
          'Fee Fee': 3,
        });
        await expectAvailableOptions(soundId, {
          hiss: 5,
          ruff: 4,
          bark: 3,
          grrr: 3,
          meow: 3,
          growl: 2,
          grr: 2,
          'bow ow ow': 1,
        });

        await optionsList.openPopover(animalId);
        await optionsList.setIncludeSelections(false);
        await optionsList.ensurePopoverIsClosed();

        // only the dog without an animal is left
        await expectAvailableOptions(nameId, { Max: 1 });
        await expectAvailableOptions(soundId, { woof: 1 });

        // include again, so that the next step starts from the default mode
        await optionsList.openPopover(animalId);
        await optionsList.setIncludeSelections(true);
        await optionsList.ensurePopoverIsClosed();
      });

      await spaceTest.step('an excluded selection filters the others', async () => {
        await controls.clearSelections(animalId);
        await verifyUnfilteredCounts();

        await optionsList.openPopover(animalId);
        await optionsList.selectOption('dog', { search: false });
        await optionsList.setIncludeSelections(false);
        await optionsList.ensurePopoverIsClosed();

        await expectAvailableOptions(nameId, NON_DOG_NAMES);
        await expectAvailableOptions(soundId, { ...CAT_SOUNDS, woof: 1 });

        // include again, since clearing the selections does not reset the mode
        await optionsList.openPopover(animalId);
        await optionsList.setIncludeSelections(true);
        await optionsList.ensurePopoverIsClosed();
      });

      await spaceTest.step('a selection that no longer matches is flagged as invalid', async () => {
        await controls.clearSelections(animalId);
        await verifyUnfilteredCounts();

        const invalidToken = page.testSubj.locator(`optionsList__invalidSelectionsToken-${nameId}`);
        await select(nameId, 'Fluffy');
        await expect(invalidToken).toBeHidden();

        // Fluffy is a dog, so it no longer matches once the dogs are excluded
        await optionsList.openPopover(animalId);
        await optionsList.selectOption('dog', { search: false });
        await optionsList.setIncludeSelections(false);
        await optionsList.ensurePopoverIsClosed();

        await expect(invalidToken).toBeVisible();
        await optionsList.openPopover(nameId);
        await expect(
          page.testSubj.locator('optionsList-control-invalid-selection-Fluffy')
        ).toBeVisible();
        await expect.poll(() => optionsList.getAvailableOptions()).toStrictEqual(NON_DOG_NAMES);
        await optionsList.ensurePopoverIsClosed();

        // include again, so that the next step starts from the default mode
        await optionsList.openPopover(animalId);
        await optionsList.setIncludeSelections(true);
        await optionsList.ensurePopoverIsClosed();
        await controls.clearSelections(nameId);
      });

      await spaceTest.step('unpinned controls filter each other the same way', async () => {
        await controls.clearSelections(animalId);
        await verifyUnfilteredCounts();

        await controls.unpin(soundId);
        await controls.unpin(animalId);
        await expect(controls.frames).toHaveCount(1);

        await select(soundId, 'meow');

        await expectAvailableOptions(animalId, MEOWING_ANIMALS);
      });
    }
  );
});
