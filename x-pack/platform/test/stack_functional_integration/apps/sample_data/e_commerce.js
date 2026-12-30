/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export default function ({ getService, getPageObjects }) {
  describe('eCommerce Sample Data', function sampleData() {
    const browser = getService('browser');
    const PageObjects = getPageObjects(['common', 'home']);
    const testSubjects = getService('testSubjects');
    const retry = getService('retry');

    before(async () => {
      await browser.setWindowSize(1200, 800);
      await PageObjects.common.navigateToUrl('home', '/tutorial_directory/sampleData', {
        useActualUrl: true,
        insertTimestamp: false,
      });
      await PageObjects.common.sleep(3000);
    });

    it('install eCommerce sample data', async function installECommerceData() {
      // Not home.addSampleDataSet: its 20s budget has to cover the ~15s before its click lands as
      // well as the install, so a slightly slow install fails it
      await retry.waitForWithTimeout('ecommerce sample data to be installed', 120_000, async () => {
        // A previous run against the same stack leaves it installed
        if (await PageObjects.home.isSampleDataSetInstalled('ecommerce')) {
          return true;
        }

        // The accordion is uncontrolled and re-collapses when the card list loads async
        await PageObjects.home.openSampleDataAccordion();
        // A click WebDriver reports as done can still miss React's onClick and leave the card
        // idle, so click again while the button is enabled. EuiButton disables itself while the
        // install runs, so this never starts a second one
        const [addButton] = await testSubjects.findAll('addSampleDataSetecommerce', 5000);
        if (addButton && (await addButton.isEnabled())) {
          await addButton.click();
        }
        return false;
      });
      // verify it's installed by finding the remove link
      await testSubjects.find('removeSampleDataSetecommerce');
    });
  });
}
