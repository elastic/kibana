/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { ESQL_CONTROL } from '@kbn/controls-constants';
import type { FtrProviderContext } from '../../ftr_provider_context';

export default function ({ getPageObjects, getService }: FtrProviderContext) {
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');
  const security = getService('security');
  const dataGrid = getService('dataGrid');
  const monacoEditor = getService('monacoEditor');
  const aiops = getService('aiops');
  const browser = getService('browser');
  const testSubjects = getService('testSubjects');
  const { common, discover, header, timePicker, unifiedFieldList, unifiedTabs } = getPageObjects([
    'common',
    'discover',
    'header',
    'timePicker',
    'unifiedFieldList',
    'unifiedTabs',
  ]);

  const defaultSettings = {
    defaultIndex: 'logstash-*',
  };

  describe('log pattern analysis ES|QL in discover', function () {
    before(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await security.testUser.setRoles(['kibana_admin', 'test_logstash_reader']);
      await kibanaServer.importExport.load(
        'src/platform/test/functional/fixtures/kbn_archiver/discover'
      );
      await esArchiver.loadIfNeeded(
        'src/platform/test/functional/fixtures/es_archiver/logstash_functional'
      );
      await kibanaServer.uiSettings.replace(defaultSettings);
      await common.navigateToApp('discover');
      await timePicker.setDefaultAbsoluteRange();
      await discover.waitUntilSearchingHasFinished();
      await discover.selectTextBaseLang();
      await discover.waitUntilSearchingHasFinished();
    });

    beforeEach(async () => {
      await discover.clickNewSearchButton();
      await header.waitUntilLoadingHasFinished();
      await discover.waitUntilSearchingHasFinished();
    });

    it('finds patterns and drills into whole words in order across gaps', async () => {
      const source = [
        'FROM logstash-* | WHERE @message IS NOT NULL | LIMIT 1',
        'EVAL line = ["payment failed on host 1", "payment 42 failed on host 2", "host on failed payment", "prepayment failed on host payment", "payment failed on host 3"]',
        'MV_EXPAND line | EVAL @message = TO_TEXT(line) | KEEP @message | LIMIT 4',
      ].join(' | ');
      await monacoEditor.setCodeEditorValue(source);
      await testSubjects.click('querySubmitButton');
      await discover.waitUntilTabIsLoaded();
      expect(await testSubjects.getVisibleText('dscFindPatternsButton')).to.contain(
        'Find patterns in @message'
      );
      await testSubjects.click('dscFindPatternsButton');
      await discover.waitUntilTabIsLoaded();
      await unifiedFieldList.waitUntilFieldlistHasCountOfFields(2);
      expect(await monacoEditor.getCodeEditorValue()).to.contain('SET approximation = true;');
      expect(await dataGrid.getHeaderFields()).to.eql(['count', 'pattern']);
      await dataGrid.clickCellExpandButton(0, { columnName: 'pattern' });
      await dataGrid.clickCellExpandPopoverAction('patterns-action-view-docs-in-discover');
      await discover.waitUntilTabIsLoaded();
      const drilldown = await monacoEditor.getCodeEditorValue();
      expect(drilldown).not.to.contain('SET approximation');
      expect(drilldown).to.contain(source + '\n  | WHERE MATCH(TO_TEXT(TO_STRING(@message)),');
      expect(await discover.getHitCountInt()).to.be(2);
      const messages = await Promise.all(
        [0, 1].map(async (row) =>
          (await dataGrid.getCellElementByColumnName(row, '@message')).getVisibleText()
        )
      );
      expect(messages.sort()).to.eql(['payment 42 failed on host 2', 'payment failed on host 1']);
    });

    it('drills into a pattern on a text field with the keyword analyzer', async () => {
      const es = getService('es');
      const index = 'logstash_find_patterns_keyword_analyzer';
      const messages = ['payment 42 failed on host', 'payment 43 failed on host'];
      await es.indices.create({
        index,
        mappings: { properties: { message: { type: 'text', analyzer: 'keyword' } } },
      });
      try {
        await es.bulk({
          index,
          operations: messages.flatMap((message) => [{ index: {} }, { message }]),
          refresh: true,
        });
        await monacoEditor.setCodeEditorValue(`FROM ${index}`);
        await testSubjects.click('querySubmitButton');
        await discover.waitUntilTabIsLoaded();
        await testSubjects.click('dscFindPatternsButton');
        await discover.waitUntilTabIsLoaded();
        const count = await dataGrid.getCellElementByColumnName(0, 'count');
        expect(await count.getVisibleText()).to.be('2');

        await dataGrid.clickCellExpandButton(0, { columnName: 'pattern' });
        await dataGrid.clickCellExpandPopoverAction('patterns-action-view-docs-in-discover');
        await discover.waitUntilTabIsLoaded();
        expect(await discover.getHitCountInt()).to.be(2);
        const results = await Promise.all(
          [0, 1].map(async (row) =>
            (await dataGrid.getCellElementByColumnName(row, 'message')).getVisibleText()
          )
        );
        expect(results.sort()).to.eql(messages);
      } finally {
        await es.indices.delete({ index });
      }
    });

    it('keeps the selected ES|QL control value when drilling into a pattern', async () => {
      const { dashboardControls } = getPageObjects(['dashboardControls']);
      const params = {
        query: {
          esql: 'FROM logstash-* | WHERE geo.dest == ?destination | LIMIT 2 | EVAL message = TO_TEXT("payment failed") | KEEP message, geo.dest',
        },
        timeRange: { from: timePicker.defaultStartTimeUTC, to: timePicker.defaultEndTimeUTC },
        esqlControls: {
          destination: {
            type: ESQL_CONTROL,
            order: 0,
            title: 'Destination',
            control_type: 'STATIC_VALUES',
            variable_type: 'values',
            variable_name: 'destination',
            single_select: true,
            available_options: ['IN', 'US'],
            selected_options: ['IN'],
          },
        },
      };
      const redirect = new URL('r', await browser.getCurrentUrl());
      redirect.search = new URLSearchParams({
        l: 'DISCOVER_APP_LOCATOR',
        v: await kibanaServer.version.get(),
        p: JSON.stringify(params),
      }).toString();
      await browser.get(redirect.href);
      await common.waitUntilUrlIncludes('/app/discover');
      await discover.waitUntilTabIsLoaded();
      await dashboardControls.optionsListOpenPopover('destination', true);
      await testSubjects.click('optionsList-control-selection-US');
      await discover.waitUntilTabIsLoaded();
      await dashboardControls.optionsListEnsurePopoverIsClosed('destination');
      await testSubjects.click('dscFindPatternsButton');
      await discover.waitUntilTabIsLoaded();
      await dataGrid.clickCellExpandButton(0, { columnName: 'pattern' });
      await dataGrid.clickCellExpandPopoverAction('patterns-action-view-docs-in-discover');
      await discover.waitUntilTabIsLoaded();

      expect(await dashboardControls.optionsListGetSelectionsString('destination')).to.contain(
        'US'
      );
      expect(await discover.getHitCountInt()).to.be(2);
      for (const row of [0, 1]) {
        expect(
          await (await dataGrid.getCellElementByColumnName(row, 'geo.dest')).getVisibleText()
        ).to.be('US');
      }
    });

    it('preserves the count without a sparkline when only an out-of-range date is returned', async () => {
      const source = [
        'FROM logstash-* | LIMIT 2',
        'EVAL message = TO_TEXT("checkout payment failed"), event.created = TO_DATETIME("2000-01-01T00:00:00Z")',
        'KEEP message, event.created',
      ].join(' | ');
      await monacoEditor.setCodeEditorValue(source);
      await testSubjects.click('querySubmitButton');
      await discover.waitUntilTabIsLoaded();
      expect(await dataGrid.getHeaderFields()).to.eql(['message', 'event.created']);
      const originalCount = await discover.getHitCountInt();
      expect(originalCount).to.be(2);

      await testSubjects.click('dscFindPatternsButton');
      await discover.waitUntilTabIsLoaded();
      expect(await dataGrid.getHeaderFields()).to.eql(['count', 'pattern']);
      const count = await dataGrid.getCellElementByColumnName(0, 'count');
      expect(await count.getVisibleText()).to.be(String(originalCount));
    });

    it('renders a sparkline and drills into its pattern in a new Discover tab', async () => {
      const source = [
        'FROM logstash-* | WHERE @timestamp IS NOT NULL | LIMIT 2',
        'EVAL message = TO_TEXT("checkout payment failed") | KEEP @timestamp, message',
      ].join(' | ');
      await monacoEditor.setCodeEditorValue(source);
      await testSubjects.click('querySubmitButton');
      await discover.waitUntilTabIsLoaded();
      const originalTab = await unifiedTabs.getSelectedTab();
      if (!originalTab) throw new Error('Expected the patterns tab to be selected');
      const originalTabCount = await unifiedTabs.getNumberOfTabs();
      await testSubjects.click('dscFindPatternsButton');
      await discover.waitUntilTabIsLoaded();
      expect(await dataGrid.getHeaderFields()).to.eql(['count', 'sparkline', 'pattern']);
      const sparklineCell = await dataGrid.getCellElementByColumnName(0, 'sparkline');
      await sparklineCell.findByCssSelector('[data-ech-render-complete="true"]');
      expect(await (await dataGrid.getCellElementByColumnName(0, 'count')).getVisibleText()).to.be(
        '2'
      );

      await dataGrid.clickCellExpandButton(0, { columnName: 'pattern' });
      await dataGrid.clickCellExpandPopoverAction('patterns-action-view-docs-in-discover');
      await discover.waitUntilTabIsLoaded();
      expect(await unifiedTabs.getNumberOfTabs()).to.be(originalTabCount + 1);
      expect((await unifiedTabs.getSelectedTab())?.index).to.be(originalTabCount);
      expect(await monacoEditor.getCodeEditorValue()).to.contain(
        source + '\n  | WHERE MATCH(TO_TEXT(TO_STRING(message)),'
      );
      expect(await discover.getHitCountInt()).to.be(2);

      await unifiedTabs.selectTab(originalTab.index);
      await discover.waitUntilTabIsLoaded();
      expect(await dataGrid.getHeaderFields()).to.eql(['count', 'sparkline', 'pattern']);
    });

    it('should render categorize fields correctly', async () => {
      // set query to be categorize command
      // ensure the columns are correct
      await monacoEditor.setCodeEditorValue(
        'from logstash-*\n  | STATS Count=COUNT(*) BY Pattern=CATEGORIZE(@message)\n | SORT Count DESC'
      );
      await testSubjects.click('querySubmitButton');
      const columns = ['Count', 'Pattern'];
      await discover.waitUntilTabIsLoaded();
      await unifiedFieldList.waitUntilFieldlistHasCountOfFields(columns.length);
      await unifiedFieldList.clickFieldListItemAdd('Count');
      await unifiedFieldList.clickFieldListItemAdd('Pattern');
      await header.waitUntilLoadingHasFinished();
      await discover.waitUntilSearchingHasFinished();
      expect(await dataGrid.getHeaderFields()).to.eql(columns);

      // refresh the table and ensure the columns are still correct
      await browser.refresh();
      await header.waitUntilLoadingHasFinished();
      await discover.waitUntilSearchingHasFinished();
      expect(await dataGrid.getHeaderFields()).to.eql(columns);

      // get the first pattern cell and ensure it has the correct number of tokens
      const cell = await dataGrid.getCellElement(0, 3);
      const tokens = await cell.findAllByCssSelector('.unifiedDataTable__cellValue code');

      expect(tokens.length).to.be.greaterThan(0);

      // click the expand action button in the cell
      // ensure the popover is displayed and the regex is correct
      await dataGrid.clickCellExpandButton(0, { columnIndex: 3, columnName: 'Pattern' });

      const regexElement = await testSubjects.find('euiDataGridExpansionPopover-patternRegex');
      const regexText = await regexElement.getVisibleText();
      // The pattern might change based on the data, so rather than checking for an exact match,
      // we check that the string contains part of a regex
      expect(regexText).to.contain('.*?');

      // Click the view docs in Discover button
      // ensure it opens a new tab and the discover doc count is greater than 0
      // We cannot look for an exact count as the count may vary based on sampling (when that is added)
      await dataGrid.clickCellExpandPopoverAction('patterns-action-view-docs-in-discover');

      await discover.waitUntilTabIsLoaded();

      await aiops.logPatternAnalysisPage.assertDiscoverDocCountExists();
      // ensure the discover doc count is greater than 0
      await aiops.logPatternAnalysisPage.assertDiscoverDocCountGreaterThan(0);
    });
  });
}
