/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  waitForPluginInitialized,
  waitForEntityDataIndexed,
  dataViewRouteHelpersFactory,
  installEntityStoreV2,
  uninstallEntityStoreV2,
  waitForEntityStoreV2Running,
} from '../../../cloud_security_posture_api/utils';
import type { SecurityTelemetryFtrProviderContext } from '../../config.base';
import type { EsArchiveVariant } from '../../constants/es_archive_variants';
import { ES_ARCHIVES, ES_ARCHIVE_VARIANTS } from '../../constants/es_archive_variants';
import { createEsArchiveLoader } from '../../utils/es_archive_loader';

// eslint-disable-next-line import/no-default-export
export default function (context: SecurityTelemetryFtrProviderContext) {
  // FTR allows a single top-level suite per file: one nested suite runs per fixture variant
  describe('Security Alerts Page - Graph visualization', function () {
    this.tags(['cloud_security_posture_graph_viz']);

    ES_ARCHIVE_VARIANTS.forEach((variant) => defineSuite(context, variant));
  });
}

const defineSuite = (
  { getPageObjects, getService }: SecurityTelemetryFtrProviderContext,
  variant: EsArchiveVariant
) => {
  const { indexMode } = variant;
  const archiveLoader = createEsArchiveLoader({ getService }, variant);
  const es = getService('es');
  const retry = getService('retry');
  const logger = getService('log');
  const supertest = getService('supertest');
  const esArchiver = getService('esArchiver');
  const ebtUIHelper = getService('kibana_ebt_ui');
  const kibanaServer = getService('kibanaServer');
  const pageObjects = getPageObjects([
    'common',
    'header',
    'alerts',
    'expandedFlyoutGraph',
    'timeline',
  ]);
  const alertsPage = pageObjects.alerts;
  const expandedFlyoutGraph = pageObjects.expandedFlyoutGraph;
  const timelinePage = pageObjects.timeline;

  describe(indexMode, function () {
    before(async () => {
      // Clean up any leftover alerts indices from previous failed runs
      for (const suffix of ['000001', '000002']) {
        try {
          await es.indices.delete({
            index: `.internal.alerts-security.alerts-default-${suffix}`,
          });
        } catch (e) {
          // Ignore if index doesn't exist
        }
      }

      // security_alerts_modified_mappings - contains mappings for actor and target
      // security_alerts - does not contain mappings for actor and target
      await archiveLoader.loadAlerts(ES_ARCHIVES.securityAlertsModifiedMappings);
      await archiveLoader.loadLogs(ES_ARCHIVES.logsGcpAudit);

      await waitForPluginInitialized({ retry, supertest, logger });
      await ebtUIHelper.setOptIn(true); // starts the recording of events from this moment

      // Enable asset inventory and entity store v2 settings
      await kibanaServer.uiSettings.update({
        'securitySolution:enableAssetInventory': true,
        'securitySolution:entityStoreEnableV2': true,
      });

      // Initialize security-solution-default data-view (required by entity store)
      const dataView = dataViewRouteHelpersFactory(supertest);
      await dataView.create('security-solution');

      // Install Entity Store V2 (required for graph visualization)
      await installEntityStoreV2({ supertest, logger });
      await waitForEntityStoreV2Running({ supertest, retry, logger });
    });

    after(async () => {
      await uninstallEntityStoreV2({ supertest, logger });
      await es.deleteByQuery({
        index: '.internal.alerts-*',
        query: { match_all: {} },
        conflicts: 'proceed',
      });
      await esArchiver.unload(ES_ARCHIVES.logsGcpAudit);
    });

    it('expanded flyout - filter by node', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await alertsPage.navigateToAlertsPage(
        `${alertsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${alertsPage.getFlyoutFilter(
          '589e086d7ceec7d4b353340578bd607e96fbac7eab9e2926f110990be15122f1'
        )}`
      );
      await alertsPage.waitForListToHaveAlerts();

      await alertsPage.flyout.expandVisualizations();
      await alertsPage.flyout.assertGraphPreviewVisible();
      await alertsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);
      await expandedFlyoutGraph.toggleSearchBar();

      // Entity filters come from the Entity Store's EUID logic, so they carry more than the bare
      // identity field: a namespace disjunction (so the same id in another namespace is a
      // different entity) and, when the entity resolved below the top ranking position, guards
      // excluding the higher-ranked fields it fell through. `admin@example.com` has no
      // `user.email`, so it resolves via `user.id` and picks up the `NOT user.email` guard.
      const NAMESPACE = '(event.module: gcp OR data_stream.dataset: gcp.audit)';
      const ACTOR = `user.id: admin@example.com AND ${NAMESPACE} AND NOT user.email: exists`;
      const TARGET = `user.target.id: admin@example.com AND ${NAMESPACE} AND NOT user.target.email: exists`;
      const RELATED = 'related.user: admin@example.com';
      const ACTION = 'event.action: google.iam.admin.v1.CreateRole';

      // A filter rendered on its own shows no outer parentheses, but once it becomes one arm of
      // an OR the UI wraps every arm that is itself a conjunction, to make precedence explicit.
      // Single-clause arms (related.user, event.action) are left bare.
      const orOf = (...arms: string[]) =>
        arms.map((arm) => (arm.includes(' AND ') ? `(${arm})` : arm)).join(' OR ');

      // The chip label already spells out the whole expression, so asserting it is enough;
      // reopening the filter editor to read the same string back adds no coverage.
      const expectFilter = async (expected: string) =>
        expandedFlyoutGraph.expectFilterTextEquals(0, expected);

      // Show actions by entity
      await expandedFlyoutGraph.showActionsByEntity('user:admin@example.com@gcp');
      await expectFilter(ACTOR);

      // Show actions on entity
      await expandedFlyoutGraph.showActionsOnEntity('user:admin@example.com@gcp');
      await expectFilter(orOf(ACTOR, TARGET));

      // Explore related entities
      await expandedFlyoutGraph.exploreRelatedEntities('user:admin@example.com@gcp');
      await expectFilter(orOf(ACTOR, TARGET, RELATED));

      // Show events with the same action
      await expandedFlyoutGraph.showEventsOfSameAction(
        'label(google.iam.admin.v1.CreateRole)ln(b0f4971b57721f2778832a4f81523af433a4f974671ce49770e1846d12e20760)oe(1)oa(1)'
      );
      await expectFilter(orOf(ACTOR, TARGET, RELATED, ACTION));

      await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

      await expandedFlyoutGraph.showEntityDetails(
        '788e996886e5d4eea273c24f7d591159076bca81e76bde03cf2936802da9c701'
      );
      // check the grouped node panel items rendered correctly
      await alertsPage.flyout.assertPreviewPanelGroupedItemsNumber(4);
      await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleTextNumber(4);

      await expandedFlyoutGraph.closeChildFlyout();
      // Hide events with the same action
      await expandedFlyoutGraph.hideEventsOfSameAction(
        'label(google.iam.admin.v1.CreateRole)ln(b0f4971b57721f2778832a4f81523af433a4f974671ce49770e1846d12e20760)oe(1)oa(1)'
      );
      await expectFilter(orOf(ACTOR, TARGET, RELATED));

      // Hide actions on entity
      await expandedFlyoutGraph.hideActionsOnEntity('user:admin@example.com@gcp');
      await expectFilter(orOf(ACTOR, RELATED));

      // Clear filters
      await expandedFlyoutGraph.clearAllFilters();

      // Add custom filter
      await expandedFlyoutGraph.addFilter({
        field: 'user.id',
        operation: 'is',
        value: 'admin2@example.com',
      });
      await pageObjects.header.waitUntilLoadingHasFinished();

      await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();
      await expandedFlyoutGraph.assertGraphNodesNumber(5);

      // Open timeline
      await expandedFlyoutGraph.clickOnInvestigateInTimelineButton();
      await timelinePage.ensureTimelineIsOpen();
      await timelinePage.waitForEvents();
      await timelinePage.closeTimeline();

      // Test query bar
      await expandedFlyoutGraph.setKqlQuery('cannotFindThis');
      await expandedFlyoutGraph.clickOnInvestigateInTimelineButton();
      await timelinePage.ensureTimelineIsOpen();
      await timelinePage.waitForEvents();
    });

    it('expanded flyout - show alert details', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await alertsPage.navigateToAlertsPage(
        `${alertsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${alertsPage.getFlyoutFilter(
          '589e086d7ceec7d4b353340578bd607e96fbac7eab9e2926f110990be15122f1'
        )}`
      );
      await alertsPage.waitForListToHaveAlerts();

      await alertsPage.flyout.expandVisualizations();
      await alertsPage.flyout.assertGraphPreviewVisible();
      await alertsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.showEventOrAlertDetails(
        'label(google.iam.admin.v1.CreateRole)ln(b0f4971b57721f2778832a4f81523af433a4f974671ce49770e1846d12e20760)oe(1)oa(1)'
      );
      // An alert is always coupled with an event, so we open the grouped node panel instead of the alert flyout
      await alertsPage.flyout.assertPreviewPanelIsOpen('group');
      await alertsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);

      // assert the grouped items are rendered correctly
      await alertsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
      await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);
      await expandedFlyoutGraph.assertGroupedItemActorAndTargetValues(
        2,
        'admin@example.com',
        'projects/your-project-id/roles/customRole'
      );
      // The event and its alert show the action, the source IP and the country from their documents
      await expandedFlyoutGraph.assertGroupedItemsMetadata([
        { title: 'google.iam.admin.v1.CreateRole', ip: '10.0.0.1', country: 'United States' },
        { title: 'google.iam.admin.v1.CreateRole', ip: '10.0.0.1', country: 'United States' },
      ]);
    });

    it('show related alerts', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await alertsPage.navigateToAlertsPage(
        `${alertsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${alertsPage.getFlyoutFilter(
          '589e086d7ceec7d4b353340578bd607e96fbac7eab9e2926f110990be15122f1'
        )}`
      );
      await alertsPage.waitForListToHaveAlerts();

      await alertsPage.flyout.expandVisualizations();
      await alertsPage.flyout.assertGraphPreviewVisible();
      await alertsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.showActionsOnEntity('projects/your-project-id/roles/customRole');

      await expandedFlyoutGraph.showEventOrAlertDetails(
        'label(google.iam.admin.v1.CreateRole2)ln(fe63b16ddd48d7792e4391e9067cdf4f273045a23d5596074c89afe7c03b3083)oe(0)oa(0)'
      );
      // An alert is always coupled with an event, so we open the grouped node panel instead of the alert flyout
      await alertsPage.flyout.assertPreviewPanelIsOpen('group');
      await alertsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
    });

    describe('ECS fields only', function () {
      // Entity store v2 is installed at the parent level for graph visibility.
      // Enrichment tests use LOOKUP JOIN (v2) with custom entity data loaded via esArchiver.
      before(async () => {
        await es.deleteByQuery({
          index: '.internal.alerts-*',
          query: { match_all: {} },
          conflicts: 'proceed',
        });

        // Load alerts data
        await archiveLoader.loadAlerts(ES_ARCHIVES.securityAlertsEcsOnlyMappings);
      });

      // Shared test suite that registers all test cases - called from both v1 and v2 describe blocks
      const runEnrichmentTests = () => {
        it('expanded flyout - entity enrichment for multiple generic targets - single target field', async () => {
          await alertsPage.navigateToAlertsPage(
            `${alertsPage.getAbsoluteTimerangeFilter(
              '2024-09-01T00:00:00.000Z',
              '2024-09-02T00:00:00.000Z'
            )}&${alertsPage.getFlyoutFilter(
              'new-schema-alert-789xyz456abc123def789ghi012jkl345mno678pqr901stu234vwx567'
            )}`
          );
          await alertsPage.waitForListToHaveAlerts();

          await alertsPage.flyout.expandVisualizations();

          await alertsPage.flyout.assertGraphPreviewVisible();
          // We expect 5 nodes total in the graph:
          // 1. Actor node (serviceaccount@example.com - user)
          // 2. Grouped target node (3 service accounts grouped by same type/subtype)
          // 3. Entity node (api-service full path)
          // 4-5. Two label nodes
          await alertsPage.flyout.assertGraphNodesNumber(5);

          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();
          await expandedFlyoutGraph.assertGraphNodesNumber(5);
          await expandedFlyoutGraph.toggleSearchBar();

          // Test filter actions - Show actions by entity.
          // The emitted filter uses only the highest-ranking identity field present, per the
          // entity type's EUID ranking (for `user`, user.email outranks user.id and user.name).
          // Filtering on the lower-ranked fields as well would match documents that resolve to a
          // different entity — see https://github.com/elastic/kibana/issues/262882.
          //
          // The namespace disjunction is appended so the same email in the okta / entra_id
          // namespaces (distinct entities) is not matched. No `NOT ...: exists` guards appear
          // here because user.email is the top-ranked field — nothing was fallen through.
          const expectedFilter =
            'user.email: serviceaccount@example.com AND (event.module: gcp OR data_stream.dataset: gcp.audit)';
          await expandedFlyoutGraph.showActionsByEntity('user:serviceaccount@example.com@gcp');
          await expandedFlyoutGraph.showSearchBar();
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();
          await expandedFlyoutGraph.expectFilterTextEquals(0, expectedFilter);
          await expandedFlyoutGraph.expectFilterPreviewEquals(0, expectedFilter);

          await expandedFlyoutGraph.showEntityDetails(
            'aee6fb9ccf55bf0e3e974083019a0a1ba7786ef99ed3fe59a1504f22ac94ee31'
          );
          // check the grouped node panel items rendered correctly
          await alertsPage.flyout.assertPreviewPanelGroupedItemsNumber(3);
          await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(3);

          await expandedFlyoutGraph.closeChildFlyout();

          // Clear filters to reset state
          await expandedFlyoutGraph.clearAllFilters();

          // Test custom filter in query bar
          await expandedFlyoutGraph.addFilter({
            field: 'user.id',
            operation: 'is',
            value: 'serviceaccount@example.com',
          });
          await pageObjects.header.waitUntilLoadingHasFinished();
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          // Open timeline to verify integration
          await expandedFlyoutGraph.clickOnInvestigateInTimelineButton();
          await timelinePage.ensureTimelineIsOpen();
          await timelinePage.waitForEvents();
          await timelinePage.closeTimeline();

          // Test query bar with KQL
          await expandedFlyoutGraph.setKqlQuery(
            'event.action: "google.iam.admin.v1.UpdateServiceAccount"'
          );
          await expandedFlyoutGraph.clickOnInvestigateInTimelineButton();
          await timelinePage.ensureTimelineIsOpen();
          await timelinePage.waitForEvents();
          await timelinePage.closeTimeline();

          // Test query bar with non-matching query
          await expandedFlyoutGraph.setKqlQuery('cannotFindThis');
          await expandedFlyoutGraph.clickOnInvestigateInTimelineButton();
          await timelinePage.ensureTimelineIsOpen();
          await timelinePage.waitForEvents();
        });

        it('expanded flyout - entity enrichment for service actor with multiple host targets - single target field', async () => {
          // Navigate to alerts page with the multi-target alert
          await alertsPage.navigateToAlertsPage(
            `${alertsPage.getAbsoluteTimerangeFilter(
              '2024-09-01T00:00:00.000Z',
              '2024-09-02T00:00:00.000Z'
            )}&${alertsPage.getFlyoutFilter(
              'multi-target-alert-id-xyz123abc456def789ghi012jkl345mno678pqr901stu234'
            )}`
          );
          await alertsPage.waitForListToHaveAlerts();

          await alertsPage.flyout.expandVisualizations();
          await alertsPage.flyout.assertGraphPreviewVisible();
          // Should have 1 service actor (1 node) + 2 host targets grouped (1 node) + 1 label (1 node) = 3 nodes
          await alertsPage.flyout.assertGraphNodesNumber(3);

          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();
          await expandedFlyoutGraph.assertGraphNodesNumber(3);

          // Verify first entity node - Service actor
          await expandedFlyoutGraph.assertNodeEntityTag('service:ApiServiceAccount', 'Service');
          await expandedFlyoutGraph.assertNodeEntityDetails(
            'service:ApiServiceAccount',
            'ApiServiceAccount'
          );

          // Verify second entity node - Host target
          // get Node by sha256 hash of host:host-instance-1 and host:host-instance-2
          await expandedFlyoutGraph.assertNodeEntityDetails(
            '081f21718bb4b854bda72b01719d0febe88b10520dede17fc2640260002ea339',
            'GCP Compute Instance'
          );
        });
      };

      describe('via LOOKUP JOIN (v2)', () => {
        before(async () => {
          // Load v2 entity data into the entity store index created by v2 install
          await esArchiver.load(ES_ARCHIVES.entityStoreV2);

          // Wait for entity data to be fully indexed
          await waitForEntityDataIndexed({
            es,
            logger,
            retry,
            entitiesIndex: '.entities.v2.latest.*',
            expectedCount: 51,
          });
        });

        after(async () => {
          await esArchiver.unload(ES_ARCHIVES.entityStoreV2);
        });

        runEnrichmentTests();
      });
    });
  });
};
