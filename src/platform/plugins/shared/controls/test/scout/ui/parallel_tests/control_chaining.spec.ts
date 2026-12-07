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

// Names and sounds of the cats in the animals archive, with their document counts
const CAT_NAMES = { Tiger: 6, sylvester: 5 };
const CAT_SOUNDS = { hiss: 5, meow: 3, growl: 2, grr: 1 };
// The only animal that meows, with the number of documents in which it does
const MEOWING_ANIMALS = { cat: 3 };

let dashboardId = '';

// Focus: the selections of one control narrow the suggestions of the other controls
spaceTest.describe('Controls - chaining', { tag: tags.stateful.classic }, () => {
  spaceTest.beforeAll(async ({ apiServices, scoutSpace }) => {
    const { data: dataView } = await apiServices.dataViews.create({
      title: ANIMALS_DATA_VIEW_TITLE,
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

  spaceTest.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.unset('defaultIndex');
    await scoutSpace.savedObjects.cleanStandardList();
  });

  spaceTest('selections filter the suggestions of the other controls', async ({ pageObjects }) => {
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

    const expectAvailableOptions = async (controlId: string, expected: Record<string, number>) => {
      await optionsList.openPopover(controlId);
      await expect.poll(() => optionsList.getAvailableOptions()).toStrictEqual(expected);
      await optionsList.ensurePopoverIsClosed();
    };

    await spaceTest.step('a selection in the first control filters the others', async () => {
      await select(animalId, 'cat');

      await expectAvailableOptions(nameId, CAT_NAMES);
      await expectAvailableOptions(soundId, CAT_SOUNDS);
    });

    await spaceTest.step('a selection in the last control filters the first', async () => {
      await select(soundId, 'meow');
      await controls.clearSelections(animalId);

      await expectAvailableOptions(animalId, MEOWING_ANIMALS);
    });

    await spaceTest.step('an excluded selection filters the others', async () => {
      await controls.clearSelections(soundId);
      await optionsList.openPopover(animalId);
      await optionsList.selectOption('dog', { search: false });
      await optionsList.toggleExclude();
      await optionsList.ensurePopoverIsClosed();

      // every animal that is not a dog is a cat
      await expectAvailableOptions(nameId, CAT_NAMES);
      await expectAvailableOptions(soundId, CAT_SOUNDS);
    });

    await spaceTest.step('unpinned controls filter each other the same way', async () => {
      await controls.clearSelections(animalId);
      await controls.unpin(soundId);
      await controls.unpin(animalId);
      await expect(controls.frames).toHaveCount(1);

      await select(soundId, 'meow');

      await expectAvailableOptions(animalId, MEOWING_ANIMALS);
    });
  });
});
