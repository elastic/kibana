/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  START_MIGRATION_FROM_FLYOUT_BTN,
  START_MIGRATION_MODAL,
  TRANSLATED_WORKFLOWS_RESULT_TABLE,
  WORKFLOW_MIGRATION_READY_PANEL,
  WORKFLOWS_FLYOUT_TRANSLATE_BTN,
} from '../../../../screens/siem_migrations';
import { deleteConnectors } from '../../../../tasks/api_calls/common';
import { suppressGlobalAnnouncements } from '../../../../tasks/api_calls/suppress_global_announcements';
import { createBedrockConnector } from '../../../../tasks/api_calls/connectors';
import { cleanWorkflowsMigrationData } from '../../../../tasks/api_calls/siem_migrations';
import { visit } from '../../../../tasks/navigation';
import {
  openUploadWorkflowsFlyout,
  saveDefaultMigrationName,
  selectMigrationConnector,
  startWorkflowMigrationFromFlyout,
  uploadTinesStories,
} from '../../../../tasks/siem_migrations';
import { GET_STARTED_URL, TRANSLATED_WORKFLOWS_PAGE_URL } from '../../../../urls/navigation';
import { role } from '../common/role';
import { TINES_TEST_STORY } from './mock';

// Run Script is reported during preparation, so starting a migration never calls an external model.
const storyWithUnsupportedAction = {
  ...TINES_TEST_STORY,
  agents: [
    TINES_TEST_STORY.agents[0],
    { type: 'Agents::RunScriptAgent', name: 'Run Script', guid: 'agent-2', options: {} },
  ],
};

// TODO: https://github.com/elastic/kibana/issues/228940 remove @skipInServerlessMKI tag when privileges issue is fixed
describe(
  'Workflow Migrations - Translated Workflows Page',
  {
    tags: ['@ess', '@serverless', '@skipInServerlessMKI'],
    env: {
      ftrConfig: {
        kbnServerArgs: [
          `--xpack.securitySolution.enableExperimental=${JSON.stringify([
            'tinesWorkflowsMigration',
          ])}`,
        ],
      },
    },
  },
  () => {
    before(() => {
      role.setup();
    });

    beforeEach(() => {
      role.login();
      suppressGlobalAnnouncements();
    });

    afterEach(() => {
      cleanWorkflowsMigrationData();
    });

    after(() => {
      role.teardown();
    });

    describe('starting a migration', () => {
      let connectorId: string;

      beforeEach(() => {
        deleteConnectors();
        cy.waitUntil(
          () =>
            createBedrockConnector().then((response) => {
              connectorId = response.body.id;
              return true;
            }),
          { interval: 500, timeout: 12000 }
        );
        visit(`${GET_STARTED_URL}/siem_migrations`);
        selectMigrationConnector();
        openUploadWorkflowsFlyout();
        saveDefaultMigrationName();
        uploadTinesStories(storyWithUnsupportedAction);
        cy.intercept('POST', '**/siem_migrations/workflows/*/start').as('startWorkflowMigration');
      });

      afterEach(() => {
        deleteConnectors();
      });

      const expectMigrationStarted = () => {
        cy.wait('@startWorkflowMigration').then(({ request, response }) => {
          expect(request.body.settings.connector_id).to.equal(connectorId);
          expect(response?.body.started).to.equal(true);
        });
      };

      it('should start the uploaded migration from the flyout with the selected connector', () => {
        startWorkflowMigrationFromFlyout();
        expectMigrationStarted();
        visit(TRANSLATED_WORKFLOWS_PAGE_URL);
        cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.WORKFLOW_NAME).should(
          'contain.text',
          storyWithUnsupportedAction.name
        );
        cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.STATUS('untranslatable')).should('have.length', 1);
      });

      it('should start from the page after closing the upload flyout', () => {
        cy.get(WORKFLOWS_FLYOUT_TRANSLATE_BTN).should('not.be.disabled');
        cy.get('[data-test-subj="workflowDataFlyoutCloseButton"]').click();
        visit(TRANSLATED_WORKFLOWS_PAGE_URL);
        cy.get(WORKFLOW_MIGRATION_READY_PANEL).should('exist');
        cy.get(START_MIGRATION_FROM_FLYOUT_BTN).click();
        cy.get(START_MIGRATION_MODAL.START_MIGRATION_BTN).click();
        expectMigrationStarted();
        cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.ROWS, { timeout: 60000 }).should('have.length', 1);
      });
    });

    it('should show the translated workflow and its full status in the table', () => {
      // Load documents only, without resetting other .kibana indices.
      cy.task('esArchiverLoad', {
        archiveName: 'siem_migrations/workflows',
        docsOnly: true,
        skipExisting: true,
      });
      visit(TRANSLATED_WORKFLOWS_PAGE_URL);
      cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.ROWS).should('have.length', 1);
      cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.WORKFLOW_NAME).should(
        'contain.text',
        'Kibana Alert Automation'
      );
      cy.get(TRANSLATED_WORKFLOWS_RESULT_TABLE.STATUS('full')).should('have.length', 1);
    });
  }
);
