/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';
import {
  CaseSeverity,
  CaseStatuses,
  CustomFieldTypes,
} from '@kbn/cases-plugin/common/types/domain';

import { OBSERVABILITY_OWNER } from '@kbn/cases-plugin/common';
import {
  createOneCaseBeforeDeleteAllAfter,
  createAndNavigateToCase,
} from '@kbn/test-suites-xpack-platform/serverless/shared/lib/cases/helpers';
import type { FtrProviderContext } from '../../ftr_provider_context';

const owner = OBSERVABILITY_OWNER;

export default ({ getPageObject, getService }: FtrProviderContext) => {
  const header = getPageObject('header');
  const testSubjects = getService('testSubjects');
  const cases = getService('cases');
  const svlCases = getService('svlCases');
  const find = getService('find');
  const config = getService('config');
  const retry = getService('retry');
  const browser = getService('browser');
  const comboBox = getService('comboBox');
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');
  const svlCommonNavigation = getPageObject('svlCommonNavigation');
  const svlCommonPage = getPageObject('svlCommonPage');

  describe('Case View', function () {
    before(async () => {
      await svlCommonPage.loginWithPrivilegedRole();
    });

    after(async () => {
      await svlCases.api.deleteAllCaseItems();
    });

    describe('page', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('should show the case view page correctly', async () => {
        await testSubjects.existOrFail('appHeaderTitle');

        await testSubjects.existOrFail('case-view-tab-title-activity');
        await testSubjects.existOrFail('case-view-tab-title-attachments');
        await testSubjects.existOrFail('description');

        await testSubjects.existOrFail('case-view-activity');

        await testSubjects.existOrFail('case-view-assignees-field-panel');
        await testSubjects.existOrFail('sidebar-severity');
        await testSubjects.existOrFail('case-view-participants-field-panel');
        await testSubjects.existOrFail('case-tags');
        await testSubjects.existOrFail('cases-categories');
        await testSubjects.existOrFail('case-view-sidebar-connectors');
      });
    });

    describe('properties', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('edits a case title from the case view page', async () => {
        const newTitle = `test-${uuidv4()}`;

        await cases.common.editCaseTitle(newTitle);
        await cases.common.assertCaseTitle(newTitle);

        // validate user action
        await find.byCssSelector('[data-test-subj*="title-update-action"]');
      });

      it('adds a comment to a case', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type('Test comment from automation');

        await testSubjects.click('submit-comment');

        // validate user action
        const newComment = await find.byCssSelector(
          '[data-test-subj="comment-comment-comment"] [data-test-subj="scrollable-markdown"]'
        );
        expect(await newComment.getVisibleText()).equal('Test comment from automation');
      });

      it('adds a category to a case', async () => {
        const category = uuidv4();
        await cases.common.addCategory(category);

        // validate category was added
        expect(await comboBox.getComboBoxSelectedOptions('categories-list')).to.eql([category]);

        // validate user action
        await find.byCssSelector('[data-test-subj*="category-update-action"]');
      });

      it('deletes a category from a case', async () => {
        expect(await comboBox.getComboBoxSelectedOptions('categories-list')).length(1);

        await cases.common.removeCategory();

        expect(await comboBox.getComboBoxSelectedOptions('categories-list')).to.eql([]);
        // validate user action
        await find.byCssSelector('[data-test-subj*="category-delete-action"]');
      });

      it('adds a tag to a case', async () => {
        const tag = uuidv4();
        await cases.common.addTag(tag);

        // validate tag was added
        await testSubjects.existOrFail('tag-' + tag);

        // validate user action
        await find.byCssSelector('[data-test-subj*="tags-add-action"]');
      });

      it('deletes a tag from a case', async () => {
        // Clearing the combo box persists the removal immediately; there is no confirm step.
        await comboBox.clear('case-tags');
        await header.waitUntilLoadingHasFinished();

        // validate user action
        await find.byCssSelector('[data-test-subj*="tags-delete-action"]');
      });

      describe('status', () => {
        it('changes a case status to closed via dropdown-menu', async () => {
          await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses.closed);

          // validate user action
          await find.byCssSelector(
            '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-closed"]'
          );
          // validates the header status badge
          expect(await testSubjects.getVisibleText('case-view-status-badge')).to.be('Closed');
        });
      });

      describe('Severity field', () => {
        createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

        it('shows the severity field on the sidebar', async () => {
          await testSubjects.existOrFail('case-severity-selection');
        });

        it('changes the severity level from the selector', async () => {
          await cases.common.selectSeverity(CaseSeverity.MEDIUM);
          await header.waitUntilLoadingHasFinished();
          await testSubjects.existOrFail('case-severity-selection-' + CaseSeverity.MEDIUM);

          // validate user action
          await find.byCssSelector('[data-test-subj*="severity-update-action"]');
        });
      });
    });

    describe('actions', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('deletes the case successfully', async () => {
        await cases.singleCase.deleteCase();
        await cases.casesTable.waitForTableToFinishLoading();
        await cases.casesTable.validateCasesTableHasNthRows(0);
      });
    });

    describe('filter activity', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('filters by all by default', async () => {
        const typeButton = await testSubjects.find('user-actions-filter-bar-type-button');
        expect(await typeButton.getVisibleText()).to.contain('All');
      });

      it('filters by comment successfully', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type('Test comment from automation');
        await testSubjects.click('submit-comment');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('user-actions-filter-bar-type-button');
        await testSubjects.click('user-actions-filter-bar-type-option-comments');

        await header.waitUntilLoadingHasFinished();

        const typeButton = await testSubjects.find('user-actions-filter-bar-type-button');
        expect(await typeButton.getVisibleText()).to.contain('Comments');
      });

      it('filters by history successfully', async () => {
        await cases.common.selectSeverity(CaseSeverity.MEDIUM);

        await header.waitUntilLoadingHasFinished();

        await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses['in-progress']);

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('user-actions-filter-bar-type-button');
        await testSubjects.click('user-actions-filter-bar-type-option-history');

        await header.waitUntilLoadingHasFinished();

        const typeButton = await testSubjects.find('user-actions-filter-bar-type-button');
        expect(await typeButton.getVisibleText()).to.contain('History');
      });

      it('sorts by newest first successfully', async () => {
        await testSubjects.click('user-actions-filter-bar-sort-button');
        await testSubjects.click('user-actions-filter-bar-sort-option-desc');

        await header.waitUntilLoadingHasFinished();

        const userActionsLists = await find.allByCssSelector(
          '[data-test-subj="user-actions-list"]'
        );

        const actionList = await userActionsLists[0].findAllByClassName('euiComment');

        expect(await actionList[0].getAttribute('data-test-subj')).contain('status-update-action');
      });
    });

    describe('Lens visualization', () => {
      before(async () => {
        await esArchiver.loadIfNeeded(
          'x-pack/platform/test/fixtures/es_archives/logstash_functional'
        );
        await kibanaServer.importExport.load(
          'x-pack/platform/test/functional/fixtures/kbn_archives/lens/lens_basic.json'
        );
        // The inserted lens block records the global time filter, and the
        // chart only renders when that range holds data.
        await kibanaServer.uiSettings.update({
          'timepicker:timeDefaults':
            '{ "from": "2015-09-19T06:31:44.000Z", "to": "2015-09-23T18:31:44.000Z"}',
        });
        await createAndNavigateToCase(getPageObject, getService, owner);
      });

      after(async () => {
        await kibanaServer.uiSettings.unset('timepicker:timeDefaults');
        await kibanaServer.importExport.unload(
          'x-pack/platform/test/functional/fixtures/kbn_archives/lens/lens_basic.json'
        );
        await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/logstash_functional');
        await svlCases.api.deleteAllCaseItems();
      });

      it('adds lens visualization in description', async () => {
        await testSubjects.click('description-edit-icon');

        await header.waitUntilLoadingHasFinished();

        const editCommentTextArea = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await editCommentTextArea.focus();

        const editableDescription = await testSubjects.find('editable-markdown-form');

        const addVisualizationButton = await editableDescription.findByCssSelector(
          '[data-test-subj="euiMarkdownEditorToolbarButton"][aria-label="Visualization"]'
        );
        await addVisualizationButton.click();

        await cases.singleCase.findAndSaveVisualization('lnsXYvis');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('editable-save-markdown');

        await header.waitUntilLoadingHasFinished();

        const description = await find.byCssSelector('[data-test-subj="description"]');

        await description.findByCssSelector('[data-test-subj="xyVisChart"]');
      });
    });

    describe('pagination', () => {
      let createdCase: any;

      before(async () => {
        createdCase = await createAndNavigateToCase(getPageObject, getService, owner);
      });

      after(async () => {
        await svlCases.api.deleteAllCaseItems();
      });

      it('initially renders user actions list correctly', async () => {
        await testSubjects.missingOrFail('cases-show-more-user-actions');

        const userActionsLists = await find.allByCssSelector(
          '[data-test-subj="user-actions-list"]'
        );

        expect(userActionsLists).length(1);
      });

      it('shows more actions on button click', async () => {
        await cases.api.generateUserActions({
          caseId: createdCase.id,
          caseVersion: createdCase.version,
          totalUpdates: 4,
        });

        await testSubjects.missingOrFail('user-actions-loading');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('case-refresh');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.existOrFail('cases-show-more-user-actions');

        const userActionsLists = await find.allByCssSelector(
          '[data-test-subj="user-actions-list"]'
        );

        expect(userActionsLists).length(1);

        const countBefore = (await userActionsLists[0].findAllByCssSelector('li')).length;

        await testSubjects.click('cases-show-more-user-actions');

        await header.waitUntilLoadingHasFinished();
        await testSubjects.missingOrFail('user-actions-loading');

        // one click loads every hidden activity, so the button is gone
        await testSubjects.missingOrFail('cases-show-more-user-actions');

        // more items are loaded into the same single list
        const countAfter = (
          await (
            await find.byCssSelector('[data-test-subj="user-actions-list"]')
          ).findAllByCssSelector('li')
        ).length;

        expect(countAfter).to.be.greaterThan(countBefore);
      });
    });

    describe('Tabs', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('shows the "activity" tab by default', async () => {
        await testSubjects.existOrFail('case-view-tab-title-activity');
        await testSubjects.existOrFail('case-view-tab-content-activity');
      });

      it("shows the 'attachments' tab when clicked", async () => {
        await testSubjects.click('case-view-tab-title-attachments');
        await testSubjects.existOrFail('case-view-attachments');
      });
    });

    describe('Files', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);
      before(async () => {
        // open attachments to have access to the files tab
        await testSubjects.click('case-view-tab-title-attachments');
      });

      it('adds a file to the case', async () => {
        await cases.casesFilesTable.addFile(require.resolve('./note.txt'));

        const uploadedFileName = await testSubjects.getVisibleText('cases-files-name-text');
        expect(uploadedFileName).to.be('note.txt');
      });

      it('search by file name', async () => {
        await cases.casesFilesTable.searchByFileName('foobar');
        await cases.casesFilesTable.emptyOrFail();
        await cases.casesFilesTable.searchByFileName('note');

        const uploadedFileName = await testSubjects.getVisibleText('cases-files-name-text');
        expect(uploadedFileName).to.be('note.txt');
      });

      it('files added to a case can be deleted', async () => {
        await cases.casesFilesTable.deleteFile(0);
        await cases.casesFilesTable.emptyOrFail();
      });

      describe('Files User Activity', () => {
        it('file user action is displayed correctly', async () => {
          await cases.casesFilesTable.addFile(require.resolve('./note.txt'));

          await testSubjects.click('case-view-tab-title-activity');
          await testSubjects.existOrFail('case-view-tab-content-activity');

          const uploadedFileName = await testSubjects.getVisibleText('cases-files-name-text');
          expect(uploadedFileName).to.be('note.txt');
        });
      });
    });

    describe('page title', () => {
      let createdCase: any;

      before(async () => {
        createdCase = await createAndNavigateToCase(getPageObject, getService, owner);
      });

      after(async () => {
        await svlCases.api.deleteAllCaseItems();
      });

      it('should set the cases title', async () => {
        await cases.common.assertCaseTitle(createdCase.title);
      });
    });

    describe('reporter', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService, owner);

      it('should render the reporter correctly', async () => {
        expect(await cases.singleCase.getReporterName()).to.be(
          config.get('servers.kibana.username')
        );
      });
    });

    describe('customFields', () => {
      const customFields = [
        {
          key: 'valid_key_1',
          label: 'Summary',
          type: CustomFieldTypes.TEXT as const,
          defaultValue: 'foobar',
          required: true,
        },
        {
          key: 'valid_key_2',
          label: 'Sync',
          type: CustomFieldTypes.TOGGLE as const,
          defaultValue: false,
          required: true,
        },
      ];

      before(async function () {
        await svlCommonNavigation.sidenav.clickLink({ deepLinkId: 'observability-overview:cases' });
        // showLegacyCustomFields requires the Cases app origin to be loaded first.
        await cases.common.showLegacyCustomFields(owner);
        await cases.api.createConfigWithCustomFields({ customFields, owner });
        await cases.api.createCase({
          customFields: [
            {
              key: 'valid_key_1',
              type: CustomFieldTypes.TEXT,
              value: 'this is a text field value',
            },
            {
              key: 'valid_key_2',
              type: CustomFieldTypes.TOGGLE,
              value: true,
            },
          ],
          owner,
        });
        await cases.casesTable.waitForCasesToBeListed();
        // Pre-open the accordion so it is ready when the case view loads.
        await cases.common.openLegacyCustomFieldsAccordion(owner);
        await cases.casesTable.goToFirstListedCase();
        await header.waitUntilLoadingHasFinished();
      });

      afterEach(async () => {
        await svlCases.api.deleteAllCaseItems();
      });

      it('updates a custom field correctly', async () => {
        // Section starts in view mode — use view-mode selectors to read initial values.
        const textViewEl = await testSubjects.find(`text-custom-field-view-${customFields[0].key}`);
        expect(await textViewEl.getVisibleText()).equal('this is a text field value');

        const toggleViewEl = await testSubjects.find(
          `toggle-custom-field-view-${customFields[1].key}`
        );
        expect(await toggleViewEl.getAttribute('aria-label')).equal('On');

        // Enter section edit mode by clicking the text field row.
        await testSubjects.click(`template-field-edit-${customFields[0].key}`);

        await retry.waitFor('custom field edit form to exist', async () => {
          return await testSubjects.exists(
            `case-text-custom-field-form-field-${customFields[0].key}`
          );
        });

        const inputField = await testSubjects.find(
          `case-text-custom-field-form-field-${customFields[0].key}`
        );

        await inputField.type(' edited!!');

        // Toggle the toggle field while in section edit mode.
        await testSubjects.click(`case-toggle-custom-field-form-field-${customFields[1].key}`);

        // Save all pending changes. The save button lives in the pinned accordion header which can
        // sit behind the sticky app header — scroll it into the viewport center first.
        const saveBtn = await testSubjects.find('section-edit-save');
        await browser.execute(
          'arguments[0].scrollIntoView({behavior:"instant",block:"center"})',
          saveBtn
        );
        await saveBtn.click();

        await header.waitUntilLoadingHasFinished();

        // Back in view mode: verify the updated values.
        const updatedText = await testSubjects.find(
          `text-custom-field-view-${customFields[0].key}`
        );
        expect(await updatedText.getVisibleText()).equal('this is a text field value edited!!');

        const updatedToggle = await testSubjects.find(
          `toggle-custom-field-view-${customFields[1].key}`
        );
        expect(await updatedToggle.getAttribute('aria-label')).equal('Off');
      });
    });
  });
};
