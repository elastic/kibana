/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';
import {
  AttachmentType,
  CaseSeverity,
  CaseStatuses,
  CustomFieldTypes,
} from '@kbn/cases-plugin/common/types/domain';
import { setTimeout as setTimeoutAsync } from 'timers/promises';

import { OBSERVABLE_TYPE_IPV4 } from '@kbn/cases-plugin/common/constants';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import {
  createUsersAndRoles,
  deleteUsersAndRoles,
} from '../../../../cases_api_integration/common/lib/authentication';
import { addObservable, seedObservables } from '../../../../cases_api_integration/common/lib/api';
import type { FtrProviderContext } from '../../../ftr_provider_context';
import { users, roles, casesAllUser, casesAllUser2 } from '../common';

const LOGSTASH_ES_ARCHIVE = 'x-pack/platform/test/fixtures/es_archives/logstash_functional';
const LENS_BASIC_KBN_ARCHIVE =
  'x-pack/platform/test/functional/fixtures/kbn_archives/lens/lens_basic.json';
// Title of the XY Lens saved object in LENS_BASIC_KBN_ARCHIVE
const LENS_BASIC_XY_VIS_TITLE = 'lnsXYvis';

export default ({ getPageObject, getService }: FtrProviderContext) => {
  const header = getPageObject('header');
  const testSubjects = getService('testSubjects');
  const find = getService('find');
  const cases = getService('cases');
  const retry = getService('retry');
  const comboBox = getService('comboBox');
  const browser = getService('browser');
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');

  const hasFocus = async (testSubject: string) => {
    const targetElement = await testSubjects.find(testSubject);
    const activeElement = await find.activeElement();
    return (await targetElement._webElement.getId()) === (await activeElement._webElement.getId());
  };

  describe('View case', () => {
    describe('page', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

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
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

      it('edits a case title from the case view page', async () => {
        const newTitle = `test-${uuidv4()}`;

        await cases.common.editCaseTitle(newTitle);
        await cases.common.assertCaseTitle(newTitle);

        // validate user action
        await find.byCssSelector('[data-test-subj*="title-update-action"]');
      });

      it('shows error when description is empty strings, trims the description value on submit', async () => {
        await testSubjects.click('description-edit-icon');

        await header.waitUntilLoadingHasFinished();

        const editCommentTextArea = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await editCommentTextArea.focus();
        await editCommentTextArea.clearValue();
        await editCommentTextArea.type('   ');

        const error = await find.byCssSelector('.euiFormErrorText');
        expect(await error.getVisibleText()).equal('A description is required.');

        await editCommentTextArea.type('Description with space     ');

        await retry.waitFor('description save button to be enabled', () =>
          testSubjects.isEnabled('editable-save-markdown')
        );
        await testSubjects.click('editable-save-markdown');
        await header.waitUntilLoadingHasFinished();

        await retry.tryForTime(10000, async () => {
          const desc = await find.byCssSelector(
            '[data-test-subj="description"] [data-test-subj="scrollable-markdown"]'
          );
          expect(await desc.getVisibleText()).equal('Description with space');
        });
      });

      it('comment area does not have focus on page load', async () => {
        await browser.refresh();
        expect(await hasFocus('euiMarkdownEditorTextArea')).to.be(false);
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

      it('quotes a comment on a case', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        await testSubjects.click('property-actions-user-action-ellipses');
        await testSubjects.click('property-actions-user-action-quote');

        expect(await commentArea.getVisibleText()).equal('> Test comment from automation ');
        expect(await hasFocus('euiMarkdownEditorTextArea')).to.be(true);
      });

      it('adds a category to a case', async () => {
        const category = uuidv4();
        await cases.common.addCategory(category);

        // validate user action
        await find.byCssSelector('[data-test-subj*="category-update-action"]');
      });

      it('deletes a category from a case', async () => {
        await cases.common.removeCategory();

        // validate user action
        await find.byCssSelector('[data-test-subj*="category-delete-action"]');
      });

      it('adds a tag to a case', async () => {
        const tag = uuidv4();
        await cases.common.addTag(tag);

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
        it('changes a case status to in-progress via dropdown menu', async () => {
          await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses['in-progress']);
          // validate user action
          await find.byCssSelector(
            '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-in-progress"]'
          );
        });

        it('changes a case status to closed via dropdown-menu', async () => {
          await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses.closed);

          // validate user action
          await find.byCssSelector(
            '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-closed"]'
          );
        });

        it('reopens a closed case via the status dropdown', async () => {
          await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses.open);
          await header.waitUntilLoadingHasFinished();

          // validate user action appears in the activity list
          await find.byCssSelector(
            '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-open"]'
          );
        });
      });
    });

    describe('draft comments', () => {
      createOneCaseBeforeEachDeleteAllAfterEach(getPageObject, getService);

      it('persists new comment when status is updated in dropdown', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type('Test comment from automation');

        await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses['in-progress']);
        // validate user action
        await find.byCssSelector(
          '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-in-progress"]'
        );
        // validates the status badge in the app header
        expect(await testSubjects.getVisibleText('case-view-status-badge')).to.be('In progress');

        await testSubjects.click('submit-comment');

        // validate user action
        const newComment = await find.byCssSelector(
          '[data-test-subj="comment-comment-comment"] [data-test-subj="scrollable-markdown"]'
        );
        expect(await newComment.getVisibleText()).equal('Test comment from automation');
      });

      it('persists new comment when case is closed through the close case button', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type('Test comment from automation');

        await cases.common.changeCaseStatusViaDropdownAndVerify(CaseStatuses['in-progress']);
        await header.waitUntilLoadingHasFinished();
        await testSubjects.click('case-view-status-action-button');
        await header.waitUntilLoadingHasFinished();

        await retry.waitFor('status badge to read Closed', async () => {
          return (await testSubjects.getVisibleText('case-view-status-badge')) === 'Closed';
        });

        // validate user action
        await find.byCssSelector(
          '[data-test-subj*="status-update-action"] [data-test-subj="case-status-badge-closed"]'
        );
        // validates the status badge in the app header
        expect(await testSubjects.getVisibleText('case-view-status-badge')).to.be('Closed');

        const draftArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        expect(await draftArea.getVisibleText()).equal('Test comment from automation');

        await testSubjects.click('submit-comment');

        // validate user action
        const newComment = await find.byCssSelector(
          '[data-test-subj="comment-comment-comment"] [data-test-subj="scrollable-markdown"]'
        );
        expect(await newComment.getVisibleText()).equal('Test comment from automation');
      });

      it('persists new comment to the case when user goes to case list table and comes back to the case', async () => {
        const comment = 'Test comment from automation';

        let commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type(comment);

        /**
         * We need to wait for some time to
         * give the localStorage a change to persist
         * the comment. Otherwise, the test navigates to
         * fast to the cases table and the comment is not
         * persisted
         */
        await setTimeoutAsync(2000);

        await testSubjects.click('breadcrumb');

        await cases.casesTable.waitForCasesToBeListed();
        await cases.casesTable.goToFirstListedCase();
        await header.waitUntilLoadingHasFinished();

        commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        expect(await commentArea.getVisibleText()).equal(comment);

        await testSubjects.click('submit-comment');

        // validate user action
        const newComment = await find.byCssSelector(
          '[data-test-subj="comment-comment-comment"] [data-test-subj="scrollable-markdown"]'
        );

        expect(await newComment.getVisibleText()).equal(comment);
      });

      it('shows unsaved comment message when page is refreshed', async () => {
        await cases.singleCase.addComment('my comment');
        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('property-actions-user-action-ellipses');
        await header.waitUntilLoadingHasFinished();
        await testSubjects.click('property-actions-user-action-pencil');
        await header.waitUntilLoadingHasFinished();

        const editCommentTextArea = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await editCommentTextArea.focus();
        await editCommentTextArea.type('Edited comment');

        /**
         * We need to wait for some time to
         * give the localStorage a change to persist
         * the comment. Otherwise, the test navigates to
         * fast to the cases table and the comment is not
         * persisted
         */
        await setTimeoutAsync(2000);

        await header.waitUntilLoadingHasFinished();
        await browser.refresh();

        await header.waitUntilLoadingHasFinished();

        await testSubjects.existOrFail('user-action-comment-unsaved-draft');
      });

      it('shows unsaved description message when page is refreshed', async () => {
        await testSubjects.click('description-edit-icon');

        await header.waitUntilLoadingHasFinished();

        const editCommentTextArea = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await editCommentTextArea.focus();
        await editCommentTextArea.type('Edited description');

        /**
         * We need to wait for some time to
         * give the localStorage a change to persist
         * the comment. Otherwise, the test navigates to
         * fast to the cases table and the comment is not
         * persisted
         */
        await setTimeoutAsync(2000);

        await header.waitUntilLoadingHasFinished();

        await browser.refresh();

        await header.waitUntilLoadingHasFinished();

        await testSubjects.existOrFail('description-unsaved-draft');
      });

      it('should persist the draft of new comment while old comment is updated', async () => {
        await cases.singleCase.addComment('my first comment');

        let commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        await commentArea.focus();
        await commentArea.clearValue();
        await commentArea.type('Test comment from automation');

        await testSubjects.click('property-actions-user-action-ellipses');
        await header.waitUntilLoadingHasFinished();
        await testSubjects.click('property-actions-user-action-pencil');
        await header.waitUntilLoadingHasFinished();

        const editCommentTextArea = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await editCommentTextArea.focus();
        await editCommentTextArea.type('Edited comment');

        await testSubjects.click('editable-save-markdown');
        await header.waitUntilLoadingHasFinished();

        /**
         * We need to wait for some time to
         * give the localStorage a change to persist
         * the comment. Otherwise, the test navigates to
         * fast to the cases table and the comment is not
         * persisted
         */
        await setTimeoutAsync(2000);

        await header.waitUntilLoadingHasFinished();

        await browser.refresh();

        await header.waitUntilLoadingHasFinished();

        commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        expect(await commentArea.getVisibleText()).to.be('Test comment from automation');
      });

      it('should persist the draft of new comment while description is updated', async () => {
        let commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        await commentArea.focus();
        await commentArea.type('Test comment from automation');

        await testSubjects.click('description-edit-icon');

        await header.waitUntilLoadingHasFinished();

        const description = await find.byCssSelector(
          '[data-test-subj*="editable-markdown-form"] textarea.euiMarkdownEditorTextArea'
        );

        await header.waitUntilLoadingHasFinished();

        await description.focus();
        await description.type('Edited description');

        await testSubjects.click('editable-save-markdown');
        await header.waitUntilLoadingHasFinished();

        await browser.refresh();
        await header.waitUntilLoadingHasFinished();

        commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );

        expect(await commentArea.getVisibleText()).to.be('Test comment from automation');
      });
    });

    describe('actions', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

      it('deletes the case successfully', async () => {
        await cases.singleCase.deleteCase();
        await cases.casesTable.waitForTableToFinishLoading();
        await cases.casesTable.validateCasesTableHasNthRows(0);
      });
    });

    describe('Lens visualization', () => {
      before(async () => {
        await esArchiver.loadIfNeeded(LOGSTASH_ES_ARCHIVE);
        await kibanaServer.importExport.load(LENS_BASIC_KBN_ARCHIVE);
        // The inserted lens block records the global time filter, and the
        // chart only renders when that range holds data.
        await kibanaServer.uiSettings.update({
          'timepicker:timeDefaults':
            '{ "from": "2015-09-19T06:31:44.000Z", "to": "2015-09-23T18:31:44.000Z"}',
        });
      });

      after(async () => {
        await kibanaServer.uiSettings.unset('timepicker:timeDefaults');
        await kibanaServer.importExport.unload(LENS_BASIC_KBN_ARCHIVE);
        await esArchiver.unload(LOGSTASH_ES_ARCHIVE);
      });

      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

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

        await cases.singleCase.findAndSaveVisualization(LENS_BASIC_XY_VIS_TITLE);

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('editable-save-markdown');

        await header.waitUntilLoadingHasFinished();

        const description = await find.byCssSelector('[data-test-subj="description"]');

        await description.findByCssSelector('[data-test-subj="xyVisChart"]');
      });

      it('adds lens visualization in existing comment', async () => {
        const commentArea = await find.byCssSelector(
          '[data-test-subj="add-comment"] textarea.euiMarkdownEditorTextArea'
        );
        await commentArea.focus();
        await commentArea.type('Test comment from automation');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('submit-comment');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('property-actions-user-action-ellipses');

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('property-actions-user-action-pencil');

        await header.waitUntilLoadingHasFinished();

        const editComment = await find.byCssSelector('[data-test-subj*="editable-markdown-form"]');

        const addVisualizationButton = await editComment.findByCssSelector(
          '[data-test-subj="euiMarkdownEditorToolbarButton"][aria-label="Visualization"]'
        );
        await addVisualizationButton.click();

        await cases.singleCase.findAndSaveVisualization(LENS_BASIC_XY_VIS_TITLE);

        await header.waitUntilLoadingHasFinished();

        await testSubjects.click('editable-save-markdown');

        await header.waitUntilLoadingHasFinished();

        const createdComment = await find.byCssSelector(
          '[data-test-subj="comment-comment-comment"] [data-test-subj="scrollable-markdown"]'
        );

        await createdComment.findByCssSelector('[data-test-subj="xyVisChart"]');
      });

      it('adds lens visualization in new comment', async () => {
        // The case is shared, so earlier comments may already hold a chart
        const chartSelector =
          '[data-test-subj="comment-comment-comment"] [data-test-subj="xyVisChart"]';
        const chartsBefore = (await find.allByCssSelector(chartSelector)).length;

        await cases.singleCase.addVisualizationToNewComment(LENS_BASIC_XY_VIS_TITLE);

        await header.waitUntilLoadingHasFinished();

        await retry.try(async () => {
          expect((await find.allByCssSelector(chartSelector)).length).to.be(chartsBefore + 1);
        });
      });
    });

    describe('Severity field', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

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

    describe('filter activity', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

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

        const userActionsList = await find.byCssSelector('[data-test-subj="user-actions-list"]');
        const actionList = await userActionsList.findAllByClassName('euiComment');

        expect(await actionList[0].getAttribute('data-test-subj')).contain('status-update-action');
      });
    });

    describe('pagination', () => {
      let createdCase: any;

      before(async () => {
        await cases.navigation.navigateToApp();
        createdCase = await cases.api.createCase({ title: 'Pagination feature' });
        await cases.casesTable.waitForCasesToBeListed();
        await cases.casesTable.goToFirstListedCase();
        await header.waitUntilLoadingHasFinished();
      });

      after(async () => {
        await cases.api.deleteAllCases();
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

        // show-more button appears inside the single list when there are more items than the page size
        await testSubjects.existOrFail('cases-show-more-user-actions');

        const countBefore = (
          await (
            await find.byCssSelector('[data-test-subj="user-actions-list"]')
          ).findAllByCssSelector('li')
        ).length;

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
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

      it('shows the "activity" tab by default', async () => {
        await testSubjects.existOrFail('case-view-tab-title-activity');
        await testSubjects.existOrFail('case-view-tab-content-activity');
      });

      it("shows the 'attachments' tab when clicked", async () => {
        await testSubjects.click('case-view-tab-title-attachments');
        await testSubjects.existOrFail('case-view-attachments');
      });

      describe('Query params', () => {
        it('renders the activity tab when the query parameter tabId=activity', async () => {
          const theCase = await createAndNavigateToCase(getPageObject, getService);

          await cases.navigation.navigateToSingleCase('cases', theCase.id, 'activity');
          await testSubjects.existOrFail('case-view-tab-title-activity');
        });

        it('renders the activity tab when the query parameter tabId=alerts', async () => {
          const theCase = await createAndNavigateToCase(getPageObject, getService);

          await cases.navigation.navigateToSingleCase('cases', theCase.id, 'alerts');
          await testSubjects.existOrFail('case-view-tab-title-activity');
        });

        it('renders the activity tab when the query parameter tabId=files', async () => {
          const theCase = await createAndNavigateToCase(getPageObject, getService);

          await cases.navigation.navigateToSingleCase('cases', theCase.id, 'files');
          await testSubjects.existOrFail('case-view-tab-content-files');
        });

        it('renders the activity tab when the query parameter tabId has an unknown value', async () => {
          const theCase = await createAndNavigateToCase(getPageObject, getService);

          await cases.navigation.navigateToSingleCase('cases', theCase.id, 'fake');
          await testSubjects.existOrFail('case-view-tab-title-activity');
        });
      });
    });

    describe('Observables', () => {
      const es = getService('es');
      const supertest = getService('supertest');
      const FIELD_VALUES = ['10.0.0.1', '10.0.0.2', '10.0.0.3'];
      // Older than the observables added to the case field, so they sort after them, newest first.
      const TYPE_OBSERVABLES = Array.from({ length: 60 }, (_, index) => ({
        id: `type-observable-${index}`,
        typeKey: 'observable-type-hostname',
        value: `host-${String(index).padStart(2, '0')}`,
        createdAt: new Date(Date.UTC(2020, 0, 1, 0, index)).toISOString(),
      }));
      let theCase: Case;

      const pageRange = () => testSubjects.getVisibleText('cases-observables-table-page-range');
      const values = async () =>
        Promise.all(
          (await testSubjects.findAll('cases-observables-table-value')).map((cell) =>
            cell.getVisibleText()
          )
        );

      before(async () => {
        await cases.navigation.navigateToApp();
        theCase = await cases.api.createCase();

        for (const value of FIELD_VALUES) {
          await addObservable({
            supertest,
            caseId: theCase.id,
            params: { observable: { typeKey: OBSERVABLE_TYPE_IPV4.key, value, description: null } },
          });
        }

        await seedObservables({
          es,
          caseId: theCase.id,
          observables: TYPE_OBSERVABLES,
          owner: theCase.owner,
        });
      });

      beforeEach(async () => {
        await cases.navigation.navigateToSingleCase('cases', theCase.id, 'attachments');
        await header.waitUntilLoadingHasFinished();
        await testSubjects.existOrFail('cases-observables-table');
      });

      after(async () => {
        await cases.api.deleteAllCases();
      });

      it('lists the newest observables of both stores first and counts every one', async () => {
        expect(await testSubjects.getVisibleText('case-view-attachment-badge-observables')).to.be(
          '63'
        );
        expect(await pageRange()).to.be('1–50 of 63');
        expect((await values()).slice(0, 4)).to.eql([
          '10.0.0.3',
          '10.0.0.2',
          '10.0.0.1',
          'host-59',
        ]);
      });

      it('moves to the next page and back', async () => {
        await testSubjects.click('cases-observables-table-next-page');

        await retry.try(async () => {
          expect(await pageRange()).to.be('51–63 of 63');
        });
        expect((await values())[0]).to.be('host-12');
        expect(await testSubjects.isEnabled('cases-observables-table-next-page')).to.be(false);

        await testSubjects.click('cases-observables-table-previous-page');

        await retry.try(async () => {
          expect(await pageRange()).to.be('1–50 of 63');
        });
      });

      it('shows fewer rows per page', async () => {
        await testSubjects.click('cases-observables-table-page-size');
        await testSubjects.click('cases-observables-table-page-size-10');

        await retry.try(async () => {
          expect(await pageRange()).to.be('1–10 of 63');
        });
      });

      it('sorts by value', async () => {
        await find.clickByCssSelector('[data-test-subj="tableHeaderCell_value_0"] button');

        await retry.try(async () => {
          expect((await values()).slice(0, 2)).to.eql(['10.0.0.1', '10.0.0.2']);
        });
      });

      it('filters by type', async () => {
        await testSubjects.click('cases-observables-type-filter-button');
        await testSubjects.click(
          `cases-observables-type-filter-option-${OBSERVABLE_TYPE_IPV4.key}`
        );
        await browser.pressKeys(browser.keys.ESCAPE);

        await retry.try(async () => {
          expect(await pageRange()).to.be('1–3 of 3');
        });
      });

      it('searches by the start of the value, ignoring case', async () => {
        await cases.casesFilesTable.searchByFileName('HOST-5');

        await retry.try(async () => {
          expect(await testSubjects.getVisibleText('case-view-attachment-badge-observables')).to.be(
            '10'
          );
          expect(await pageRange()).to.be('1–10 of 10');
        });
      });
    });

    describe('Files', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);
      before(async () => {
        // open attachments to have access to the files tab
        await testSubjects.click('case-view-tab-title-attachments');
      });

      it('adds a file to the case', async () => {
        await cases.casesFilesTable.addFile(require.resolve('./elastic_logo.png'));

        // The files accordion only renders when the case has at least one
        // file, so confirm it appears after the upload.
        await testSubjects.existOrFail('case-view-attachment-accordion-file');

        // make sure the uploaded file is displayed on the table
        await find.byButtonText('elastic_logo.png');
      });

      it('search by file name', async () => {
        await cases.casesFilesTable.searchByFileName('foobar');

        await cases.casesFilesTable.emptyOrFail();

        await cases.casesFilesTable.searchByFileName('elastic');

        await find.byButtonText('elastic_logo.png');
      });

      it('displays the file preview correctly', async () => {
        await cases.casesFilesTable.openFilePreview(0);

        await testSubjects.existOrFail('cases-files-image-preview');
      });

      it('pressing escape key closes the file preview', async () => {
        await testSubjects.existOrFail('cases-files-image-preview');

        await browser.pressKeys(browser.keys.ESCAPE);

        await testSubjects.missingOrFail('cases-files-image-preview');
      });

      it('files added to a case can be deleted', async () => {
        await cases.casesFilesTable.deleteFile(0);

        await cases.casesFilesTable.emptyOrFail();
      });

      describe('Files User Activity', () => {
        it('file user action is displayed correctly', async () => {
          await cases.casesFilesTable.addFile(require.resolve('./elastic_logo.png'));

          await testSubjects.click('case-view-tab-title-activity');
          await testSubjects.existOrFail('case-view-tab-content-activity');

          await find.byButtonText('elastic_logo.png');
        });
      });
    });

    describe('breadcrumbs', () => {
      after(async () => {
        await cases.api.deleteAllCases();
      });

      it('should set the cases title', async () => {
        const theCase = await createAndNavigateToCase(getPageObject, getService);
        const firstBreadcrumb = await testSubjects.getVisibleText('breadcrumb first');
        const middleBreadcrumb = await testSubjects.getVisibleText('breadcrumb');
        const lastBreadcrumb = await testSubjects.getVisibleText('breadcrumb last');

        expect(firstBreadcrumb).to.be('Management');
        expect(middleBreadcrumb).to.be('Cases');
        expect(lastBreadcrumb).to.be(theCase.title);
      });
    });

    describe('reporter', () => {
      createOneCaseBeforeDeleteAllAfter(getPageObject, getService);

      it('should render the reporter correctly', async () => {
        expect(await cases.singleCase.getReporterName()).to.be('elastic');
      });
    });

    describe('participants', () => {
      before(async () => {
        await createUsersAndRoles(getService, users, roles);
        await cases.api.activateUserProfiles([casesAllUser, casesAllUser2]);
        // Wait for ES to index the user profiles; without this the suggest
        // API returns no results immediately after login.
        await retry.waitFor('user profiles to be searchable', async () => {
          const results = await cases.api.suggestUserProfiles({
            name: casesAllUser.username,
            owners: ['cases'],
          });
          return results.length > 0;
        });
      });

      afterEach(async () => {
        await cases.api.deleteAllCases();
      });

      after(async () => {
        await deleteUsersAndRoles(getService, users, roles);
      });

      it('should render the participants correctly', async () => {
        const theCase = await createAndNavigateToCase(getPageObject, getService);
        await cases.api.createAttachment({
          caseId: theCase.id,
          params: {
            type: AttachmentType.user,
            comment: 'test',
            owner: 'cases',
          },
          auth: { user: casesAllUser, space: 'default' },
        });

        await cases.singleCase.refresh();
        await header.waitUntilLoadingHasFinished();

        const participantsPanel = await testSubjects.find('case-view-participants-field-panel');
        await participantsPanel.findByCssSelector(
          '[data-test-subj="case-user-profile-avatar-cases_all_user"]'
        );
      });

      it('should render assignees in the participants section', async () => {
        await createAndNavigateToCase(getPageObject, getService);

        await cases.singleCase.openAssigneesPopover();
        await cases.common.setSearchTextInAssigneesPopover('cases_all_user');
        await cases.common.selectUserInAssigneesPopover('cases_all_user');
        await cases.singleCase.closeAssigneesPopover();
        await header.waitUntilLoadingHasFinished();
        await retry.waitFor('assignee avatar to appear in the participants panel', async () => {
          const panel = await testSubjects.find('case-view-participants-field-panel');
          return panel
            .findByCssSelector('[data-test-subj="case-user-profile-avatar-cases_all_user"]')
            .then(() => true)
            .catch(() => false);
        });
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
        {
          key: 'valid_key_3',
          label: 'Sync',
          type: CustomFieldTypes.NUMBER as const,
          defaultValue: 123,
          required: true,
        },
      ];

      before(async function () {
        await cases.navigation.navigateToApp();
        // showLegacyCustomFields requires the Cases app origin to be loaded first.
        await cases.common.showLegacyCustomFields('cases');
        await cases.api.createConfigWithCustomFields({ customFields, owner: 'cases' });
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
            {
              key: 'valid_key_3',
              type: CustomFieldTypes.NUMBER,
              value: 1234,
            },
          ],
        });
        await cases.casesTable.waitForCasesToBeListed();
        // Pre-open the legacy custom-fields accordion so it is ready when the case view loads.
        await cases.common.openLegacyCustomFieldsAccordion('cases');
        await cases.casesTable.goToFirstListedCase();
        await header.waitUntilLoadingHasFinished();
      });

      after(async () => {
        await cases.api.deleteAllCases();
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

      it('updates a number custom field correctly', async () => {
        // Section starts in view mode — use the view-mode selector to read the initial value.
        const numberViewEl = await testSubjects.find(
          `text-custom-field-view-${customFields[2].key}`
        );
        expect(await numberViewEl.getVisibleText()).equal('1234');

        // Enter section edit mode by clicking the number field row.
        await testSubjects.click(`template-field-edit-${customFields[2].key}`);

        await retry.waitFor('custom field edit form to exist', async () => {
          return await testSubjects.exists(
            `case-number-custom-field-form-field-${customFields[2].key}`
          );
        });

        const inputField = await testSubjects.find(
          `case-number-custom-field-form-field-${customFields[2].key}`
        );

        await inputField.type('12345');

        // Save via the section-level save button.
        const saveBtnNumber = await testSubjects.find('section-edit-save');
        await browser.execute(
          'arguments[0].scrollIntoView({behavior:"instant",block:"center"})',
          saveBtnNumber
        );
        await saveBtnNumber.click();

        await header.waitUntilLoadingHasFinished();

        // Back in view mode: verify the updated value.
        const updatedEl = await testSubjects.find(`text-custom-field-view-${customFields[2].key}`);
        expect(await updatedEl.getVisibleText()).equal('123412345');
      });
    });
  });
};

const createOneCaseBeforeDeleteAllAfter = (
  getPageObject: FtrProviderContext['getPageObject'],
  getService: FtrProviderContext['getService']
) => {
  const cases = getService('cases');

  before(async () => {
    await createAndNavigateToCase(getPageObject, getService);
  });

  after(async () => {
    await cases.api.deleteAllCases();
  });
};

const createOneCaseBeforeEachDeleteAllAfterEach = (
  getPageObject: FtrProviderContext['getPageObject'],
  getService: FtrProviderContext['getService']
) => {
  const cases = getService('cases');

  beforeEach(async () => {
    await createAndNavigateToCase(getPageObject, getService);
  });

  afterEach(async () => {
    await cases.api.deleteAllCases();
  });
};

const createAndNavigateToCase = async (
  getPageObject: FtrProviderContext['getPageObject'],
  getService: FtrProviderContext['getService']
) => {
  const header = getPageObject('header');
  const cases = getService('cases');

  await cases.navigation.navigateToApp();
  const theCase = await cases.api.createCase();
  await cases.casesTable.waitForCasesToBeListed();
  await cases.casesTable.goToFirstListedCase();
  await header.waitUntilLoadingHasFinished();

  return theCase;
};
