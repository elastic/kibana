/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  waitForPluginInitialized,
  waitForFleetSetup,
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
import { createRiskScoreFixtures, getReferenceScoreTime } from '../../utils/risk_score_fixtures';

// eslint-disable-next-line import/no-default-export
export default function (context: SecurityTelemetryFtrProviderContext) {
  // FTR allows a single top-level suite per file: one nested suite runs per fixture variant
  describe('Security Network Page - Graph visualization', function () {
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
    'networkEvents',
    'expandedFlyoutGraph',
    'entityFlyout',
    'timeline',
  ]);
  const networkEventsPage = pageObjects.networkEvents;
  const expandedFlyoutGraph = pageObjects.expandedFlyoutGraph;
  const entityFlyout = pageObjects.entityFlyout;
  const timelinePage = pageObjects.timeline;

  describe(indexMode, function () {
    before(async () => {
      // This suite is the first to run in its config, right after Kibana is ready, and the logs
      // archive below needs the Fleet final pipeline, which Fleet's setup creates asynchronously.
      await waitForFleetSetup({ supertest, logger });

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
      // Using unload destroys index's alias of .alerts-security.alerts-default which causes a failure in other tests
      // Instead we delete all alerts from the index
      await es.deleteByQuery({
        index: '.internal.alerts-*',
        query: { match_all: {} },
        conflicts: 'proceed',
      });
      await esArchiver.unload(ES_ARCHIVES.logsGcpAudit);
    });

    it('expanded flyout - filter by node', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await networkEventsPage.navigateToNetworkEventsPage(
        `${networkEventsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${networkEventsPage.getFlyoutFilter('1')}`
      );
      await networkEventsPage.waitForListToHaveEvents();

      await networkEventsPage.flyout.expandVisualizations();
      await networkEventsPage.flyout.assertGraphPreviewVisible();
      await networkEventsPage.flyout.assertGraphNodesNumber(3);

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
        'label(google.iam.admin.v1.CreateRole)ln(b0f4971b57721f2778832a4f81523af433a4f974671ce49770e1846d12e20760)oe(1)oa(0)'
      );
      await expectFilter(orOf(ACTOR, TARGET, RELATED, ACTION));

      await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

      // Hide events with the same action
      await expandedFlyoutGraph.hideEventsOfSameAction(
        'label(google.iam.admin.v1.CreateRole)ln(b0f4971b57721f2778832a4f81523af433a4f974671ce49770e1846d12e20760)oe(1)oa(0)'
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

    it('expanded flyout - show event details', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await networkEventsPage.navigateToNetworkEventsPage(
        `${networkEventsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${networkEventsPage.getFlyoutFilter('5')}`
      );
      await networkEventsPage.waitForListToHaveEvents();

      await networkEventsPage.flyout.expandVisualizations();
      await networkEventsPage.flyout.assertGraphPreviewVisible();
      await networkEventsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.showEventOrAlertDetails(
        'label(google.iam.admin.v1.CreateRole)ln(5)oe(1)oa(0)'
      );
      await networkEventsPage.flyout.assertPreviewPanelIsOpen('event');
    });

    it('expanded flyout - show grouped event details', async () => {
      // Navigate to events page with filters for specific event action and actor entity
      await networkEventsPage.navigateToNetworkEventsPage(
        `${networkEventsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${networkEventsPage.getFlyoutFilter('1')}`
      );
      await networkEventsPage.waitForListToHaveEvents();

      await networkEventsPage.flyout.expandVisualizations();
      await networkEventsPage.flyout.assertGraphPreviewVisible();

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();

      // Add filter for actor entity
      await expandedFlyoutGraph.showSearchBar();
      await expandedFlyoutGraph.addFilter({
        field: 'user.id',
        operation: 'is',
        value: 'admin3@example.com',
      });

      await pageObjects.header.waitUntilLoadingHasFinished();
      await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

      // Graph should render 5 nodes:
      // - 2 actor entity nodes
      // - 1 label node that groups 2 non-origin events
      // - 1 label node (the origin event, separated from the group) that contains 1 event and 1 alert
      // - 1 target entity node
      await expandedFlyoutGraph.assertGraphNodesNumber(5);
      // when we deduct alerts from the events count, this will become 1
      await expandedFlyoutGraph.assertGraphGroupNodesNumber(2);

      // Show event details from group node
      await expandedFlyoutGraph.showEventOrAlertDetails(
        'label(google.iam.admin.v1.CreateRole)ln(5cc3ec012284b76c9ebb137c692826dcba12e4cc6792de419b51667b02df4b58)oe(0)oa(0)'
      );
      await networkEventsPage.flyout.assertPreviewPanelIsOpen('group');
      await networkEventsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
      // The action and the source IP are read from the documents, whatever the index mode
      await expandedFlyoutGraph.assertGroupedItemsMetadata([
        { title: 'google.iam.admin.v1.CreateRole', ip: '10.0.0.3' },
        { title: 'google.iam.admin.v1.CreateRole', ip: '10.0.0.1' },
      ]);
    });

    it('expanded flyout - test IP popover functionality', async () => {
      await networkEventsPage.navigateToNetworkEventsPage(
        `${networkEventsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${networkEventsPage.getFlyoutFilter('1')}`
      );
      await networkEventsPage.waitForListToHaveEvents();

      await networkEventsPage.flyout.expandVisualizations();
      await networkEventsPage.flyout.assertGraphPreviewVisible();
      await networkEventsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.addFilter({
        field: 'event.action',
        operation: 'is',
        value: 'google.iam.admin.v1.CreateRole',
      });
      await pageObjects.header.waitUntilLoadingHasFinished();
      await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

      await expandedFlyoutGraph.clickOnIpsPlusButton();
      await expandedFlyoutGraph.assertIpsPopoverIsOpen();
      await expandedFlyoutGraph.assertIpsPopoverContainsIps(['10.0.0.1', '10.0.0.3']);
      await expandedFlyoutGraph.clickOnFirstIpInPopover();
      await expandedFlyoutGraph.assertNetworkFlyoutIsOpen();
    });

    it('show related alerts', async () => {
      // Setting the timerange to fit the data and open the flyout for a specific alert
      await networkEventsPage.navigateToNetworkEventsPage(
        `${networkEventsPage.getAbsoluteTimerangeFilter(
          '2024-09-01T00:00:00.000Z',
          '2024-09-02T00:00:00.000Z'
        )}&${networkEventsPage.getFlyoutFilter('6')}`
      );
      await networkEventsPage.waitForListToHaveEvents();

      await networkEventsPage.flyout.expandVisualizations();
      await networkEventsPage.flyout.assertGraphPreviewVisible();
      await networkEventsPage.flyout.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.expandGraph();
      await expandedFlyoutGraph.waitGraphIsLoaded();
      await expandedFlyoutGraph.assertGraphNodesNumber(3);

      await expandedFlyoutGraph.showEventOrAlertDetails(
        'label(google.iam.admin.v1.CreateRole2)ln(fe63b16ddd48d7792e4391e9067cdf4f273045a23d5596074c89afe7c03b3083)oe(1)oa(0)'
      );
      // An alert is always coupled with an event, so we open the grouped node panel instead of the alert flyout
      await networkEventsPage.flyout.assertPreviewPanelIsOpen('group');
      await networkEventsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
    });

    describe('ECS fields only', function () {
      // Entity store v2 is installed at the parent level for graph visibility.
      // Enrichment tests use LOOKUP JOIN (v2) with custom entity data loaded via esArchiver.

      // Shared test suite that registers all test cases - called from both v1 and v2 describe blocks
      const runEnrichmentTests = () => {
        it('expanded flyout - entity enrichment for multiple actors and targets', async () => {
          // Navigate to events page with the multi-actor multi-target event
          await networkEventsPage.navigateToNetworkEventsPage(
            `${networkEventsPage.getAbsoluteTimerangeFilter(
              '2024-09-01T00:00:00.000Z',
              '2024-09-02T00:00:00.000Z'
            )}&${networkEventsPage.getFlyoutFilter('MultiActorMultiTargetEvent123')}`
          );
          await networkEventsPage.waitForListToHaveEvents();

          await networkEventsPage.flyout.expandVisualizations();
          await networkEventsPage.flyout.assertGraphPreviewVisible();
          // Expected nodes:
          // - 1 grouped actor node (2 actors: multi-actor-1, multi-actor-2 - same Identity/GCP IAM User)
          // - 1 grouped storage node (2 buckets: target-bucket-1, target-bucket-2 - same Storage/GCP Storage Bucket)
          // - 1 single service node (service:TargetMultiService1 - Service)
          // - 1 label node (actor group -> storage group and service node)
          const expectedNodes = 4;
          await networkEventsPage.flyout.assertGraphNodesNumber(expectedNodes);

          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();
          await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodes);

          const actorNodeId = '0dd7df1e4e0a04a8dcde50181928557ceff5b21dfa0a46b1e173feef4bb3ddbc';
          await expandedFlyoutGraph.assertNodeEntityDetails(actorNodeId, 'GCP IAM User');

          // The event's user.email / user.id / user.name are all multi-value, so MV_EXPAND
          // produces a Cartesian product of rows for only 2 real actors. The node counter and the
          // grouped-entities flyout must both report 2 — the flyout previously listed one item per
          // Cartesian row (8) instead of one per entity id.
          await expandedFlyoutGraph.assertNodeEntityTagCount(actorNodeId, 2);
          await expandedFlyoutGraph.showEntityDetails(actorNodeId);
          await networkEventsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
          // Both actors are enriched, so their titles render as links to the entity flyout.
          await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);
          await expandedFlyoutGraph.closeChildFlyout();

          const storageBucketNodeId =
            '1abcf2b7cb329695e152ab9f1838188e0f61f5796fd20518c73488748e05b935';
          await expandedFlyoutGraph.assertNodeEntityDetails(
            storageBucketNodeId,
            'GCP Storage Bucket'
          );

          // The two buckets come from a single multi-value field (entity.target.id), so there is no
          // cross-product to collapse — but the counter and flyout must still agree.
          await expandedFlyoutGraph.assertNodeEntityTagCount(storageBucketNodeId, 2);
          await expandedFlyoutGraph.showEntityDetails(storageBucketNodeId);
          await networkEventsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
          await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);
          await expandedFlyoutGraph.closeChildFlyout();

          const serviceNodeId = 'service:TargetMultiService1';
          await expandedFlyoutGraph.assertNodeEntityTag(serviceNodeId, 'Service');
          await expandedFlyoutGraph.assertNodeEntityDetails(serviceNodeId, 'TargetMultiService1');
        });

        it('expanded flyout - MV_EXPAND deduplication: single label node for targets with different entity types', async () => {
          // This test verifies the fix for GitHub issue #245739
          // A single document with targets that have DIFFERENT entity types after enrichment
          // should create only ONE label node (not multiple) because they share the same document ID
          //
          // Document: MvExpandBugTest123
          // - Actor: mv-expand-test-actor@example.com (Identity/GCP IAM User)
          // - Target 1: mv-expand-target-identity (Identity/GCP IAM User)
          // - Target 2: mv-expand-target-storage (Storage/GCP Storage Bucket)
          //
          // Before fix: MV_EXPAND creates 2 rows, which after enrichment have different targetEntityType,
          // causing ESQL to create 2 separate groups -> 2 label nodes
          //
          // After fix: Both rows share the same labelNodeId (document ID "MvExpandBugTest123"),
          // so only ONE label node is created with edges to both targets

          await networkEventsPage.navigateToNetworkEventsPage(
            `${networkEventsPage.getAbsoluteTimerangeFilter(
              '2024-09-01T00:00:00.000Z',
              '2024-09-02T00:00:00.000Z'
            )}&${networkEventsPage.getFlyoutFilter('MvExpandBugTest123')}`
          );
          await networkEventsPage.waitForListToHaveEvents();

          await networkEventsPage.flyout.expandVisualizations();
          await networkEventsPage.flyout.assertGraphPreviewVisible();

          // Expected nodes with the fix:
          // - 1 actor node (mv-expand-test-actor@example.com - Identity/GCP IAM User)
          // - 1 target node (mv-expand-target-identity - Identity/GCP IAM User)
          // - 1 target node (mv-expand-target-storage - Storage/GCP Storage Bucket)
          // - 1 label node (shared by both edges because they come from the same document)
          //
          // Before the fix, this would incorrectly create 5 nodes (2 label nodes instead of 1)
          const expectedNodes = 4;
          await networkEventsPage.flyout.assertGraphNodesNumber(expectedNodes);

          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();
          await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodes);

          // Verify actor node
          const actorNodeId = 'user:mv-expand-test-actor@example.com@gcp';
          await expandedFlyoutGraph.assertNodeEntityTag(actorNodeId, 'Identity');
          await expandedFlyoutGraph.assertNodeEntityDetails(actorNodeId, 'MvExpandTestActor');

          // Verify first target (Identity type - user entity in entity store)
          const identityTargetNodeId = 'user:mv-expand-target-identity@gcp';
          await expandedFlyoutGraph.assertNodeEntityTag(identityTargetNodeId, 'Identity');
          await expandedFlyoutGraph.assertNodeEntityDetails(
            identityTargetNodeId,
            'MvExpandTargetIdentity'
          );

          // Verify second target (Storage type - different from first target!)
          const storageTargetNodeId = 'mv-expand-target-storage';
          await expandedFlyoutGraph.assertNodeEntityTag(storageTargetNodeId, 'Storage');
          await expandedFlyoutGraph.assertNodeEntityDetails(
            storageTargetNodeId,
            'MvExpandTargetStorage'
          );

          // Verify the label node exists
          // Format: label(action)ln(labelNodeId)oe(isOrigin)oa(isOriginAlert)
          // The labelNodeId is the document ID since there's only one document
          const labelNodeId =
            'label(google.iam.admin.v1.MvExpandTest)ln(MvExpandBugTest123)oe(1)oa(0)';
          await expandedFlyoutGraph.assertNodeExists(labelNodeId);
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

        describe('EUID ranking arms - user identifiers (Okta)', () => {
          // Okta is the interesting integration for namespace handling. The Entity Store derives
          // the `okta` namespace from two sources (`event.module` exactly, `data_stream.dataset`
          // by its first chunk) across two accepted values (`okta`, `entityanalytics_okta`), and
          // the filter reconstructs every combination — it describes which documents *could*
          // resolve to this namespace, not which fields this one document happened to carry. So
          // the `event.module` arms appear even though no Okta document sets that field; they are
          // OR'd, never match here, and would match a different Okta integration that does set it.
          //
          // The `data_stream.dataset` arms are prefixes, which Kibana's filter bar cannot express
          // (there is no "starts with" operator), so the graph substitutes the observed value.
          // Only the arm whose prefix the value satisfies is kept: `okta.system` replaces the
          // `okta*` arm, and the `entityanalytics_okta*` arm is dropped rather than taking a value
          // it would never have matched.
          //
          // The three documents (see es_archives/logs_okta_system):
          //   doc A  user.email alice@example.com  -> user:alice@example.com@okta  (ranking pos 0)
          //   doc B  user.name  alice@example.com  -> user:alice@example.com@okta  (ranking pos 3)
          //   doc C  user.email bob@example.com    -> user:bob@example.com@okta
          // A and B are the SAME entity reached through different ranking arms. C shares B's
          // login-shaped `user.name` but resolves elsewhere because it has an email.
          const NAMESPACE =
            '(event.module: okta OR data_stream.dataset: okta.system OR event.module: entityanalytics_okta)';
          const ALICE = 'user:alice@example.com@okta';

          before(async () => {
            await archiveLoader.loadLogs(ES_ARCHIVES.logsOktaSystem);
          });

          after(async () => {
            await esArchiver.unload(ES_ARCHIVES.logsOktaSystem);
          });

          it('filters on the ranking arm that resolved the opened document, not every identity field', async () => {
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter(
                'euid-okta-doc-a',
                'logs-okta.system-default'
              )}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();
            await expandedFlyoutGraph.showSearchBar();

            // Doc A resolved at ranking position 0, so only `user.email` is filtered on and no
            // exclusion guards are needed. Crucially the namespace arm is an exact phrase on
            // data_stream.dataset — a prefix clause could not be rendered as a filter chip.
            await expandedFlyoutGraph.showActionsByEntity(ALICE);
            await expandedFlyoutGraph.expectFilterTextEquals(
              0,
              `user.email: alice@example.com AND ${NAMESPACE}`
            );
          });

          it('guards the arms it fell through, so a look-alike sharing user.name is excluded', async () => {
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter(
                'euid-okta-doc-b',
                'logs-okta.system-default'
              )}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();
            await expandedFlyoutGraph.showSearchBar();

            // Doc B has no email and no id, so it resolves at ranking position 3 (`user.name`) and
            // the filter carries guards for every higher-ranked field it skipped. Those guards are
            // what keep doc C out: C shares this exact `user.name` but has a `user.email`, so it
            // resolves to a different entity and `NOT user.email: exists` excludes it.

            await expandedFlyoutGraph.showActionsByEntity(ALICE);
            await expandedFlyoutGraph.expectFilterTextEquals(
              0,
              `user.name: alice@example.com AND ${NAMESPACE} AND NOT user.email: exists AND NOT user.id: exists AND NOT user.domain: exists`
            );
          });
        });

        describe('EUID ranking arms - host identifiers (GCP)', () => {
          // The host EUID ranking is host.id -> host.name -> host.hostname, and unlike `user` it
          // composes no namespace, so these filters carry no namespace clause at all.
          //
          // The expanded graph derives its own range from the origin document's timestamp
          // (`timestamp ||-30m` to `||+30m`, see graph_visualization.tsx) and ignores the
          // `timerange` URL param, so these four fixtures are timestamped within ten minutes of
          // each other — otherwise a filter added in the graph cannot reach the sibling documents.
          //
          // Four documents (see es_archives/logs_gcp_audit, ids euid-host-arm-1..4), all with the
          // same actor `service:deploy-pipeline`:
          //   doc 1  host.target.id web-1 + host.target.name web-1  -> host:web-1  (ranking pos 0)
          //   doc 2  host.id web-1 (ACTOR) -> service:metrics-collector
          //   doc 3  host.target.name web-1, no id                  -> host:web-1  (ranking pos 1)
          //   doc 4  host.target.id web-2 + host.target.name web-1  -> host:web-2  (ranking pos 0)
          //
          // Docs 1 and 3 are the same entity reached through different arms: identical literal
          // value AND identical composed EUID, differing only in which field carried it. Doc 1
          // satisfies the bare `host.target.name: web-1` clause, so doc 3's filter is correct only
          // because of its `NOT host.target.id: exists` guard — that guard is what this suite
          // exercises. Doc 4 shares doc 1 and 3's `host.target.name` but resolves at position 0 via
          // its own id, so it is separated by value rather than by any guard.
          const SERVICE_ACTOR = 'service:deploy-pipeline';

          it('guards the arm it fell through, so a look-alike carrying host.target.id is excluded', async () => {
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter('euid-host-arm-3')}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();
            await expandedFlyoutGraph.showSearchBar();

            // Doc 3's target has no host.target.id, so it resolves at ranking position 1 and the
            // filter guards the position it skipped. No namespace clause: the host EUID composes
            // none, so `event.module`/`data_stream.dataset` never reach the filter even though the
            // node's sourceFields carry them.
            await expandedFlyoutGraph.showActionsOnEntity('host:web-1');
            await expandedFlyoutGraph.expectFilterTextEquals(
              0,
              'host.target.name: web-1 AND NOT host.target.id: exists'
            );

            // Only doc 3 matches. Doc 1 carries the same host.target.name and composes the same
            // `host:web-1` EUID, and is kept out by the guard alone.
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();
            await expandedFlyoutGraph.assertGraphNodesNumber(3);
            await expandedFlyoutGraph.assertNodeExists(SERVICE_ACTOR);
            await expandedFlyoutGraph.assertNodeExists('host:web-1');
          });

          it('filters on the id arm when the document carries one, and ORs across popover actions', async () => {
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter('euid-host-arm-4')}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();
            await expandedFlyoutGraph.showSearchBar();
            await expandedFlyoutGraph.assertGraphNodesNumber(3);

            // web-2 has no entity store record, so the target renders unenriched — the node id is
            // still the composed EUID, which is what the filter is built from.
            await expandedFlyoutGraph.assertNodeExists('host:web-2');

            // Position 0, so no guards. Doc 4 shares `host.target.name: web-1` with docs 1 and 3
            // but its own id puts it on a different entity, and the value alone separates them.
            await expandedFlyoutGraph.showActionsOnEntity('host:web-2');
            await expandedFlyoutGraph.expectFilterTextEquals(0, 'host.target.id: web-2');

            // The filter matches only the already-visible doc 4, so the graph is unchanged.
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();
            await expandedFlyoutGraph.assertGraphNodesNumber(3);

            // Adding the actor's own filter must OR with the target filter, not AND. The service is
            // the actor of docs 1, 3 and 4, so this pulls in docs 1 and 3 — which group into a
            // single label node, since they share an action and a resolved target.
            await expandedFlyoutGraph.showActionsByEntity(SERVICE_ACTOR);
            await expandedFlyoutGraph.expectFilterTextEquals(
              0,
              'host.target.id: web-2 OR service.name: deploy-pipeline'
            );

            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();
            // - 1 service actor node
            // - 1 label node for doc 4, with its unenriched host:web-2 target
            // - 1 label node grouping docs 1 and 3 (same action, both resolving to host:web-1)
            // - host:web-2 and host:web-1 target nodes
            await expandedFlyoutGraph.assertGraphNodesNumber(5);
            await expandedFlyoutGraph.assertNodeExists('host:web-1');
            await expandedFlyoutGraph.assertNodeExists('host:web-2');
          });
        });

        describe('Entity Relationships', () => {
          it('expanded flyout - event with service target and entity relationships', async () => {
            // Navigate to events page with the SetIamPolicy event
            // Note: getFlyoutFilter uses document id, not event.id
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter('multi-relationships-event-1')}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            // Expected nodes:
            // - 1 actor node (gcp-admin-user)
            // - 1 service target node (data-pipeline)
            // - 1 label node (SetIamPolicy action)
            const expectedNodes = 3;
            await networkEventsPage.flyout.assertGraphNodesNumber(expectedNodes);

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();
            await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodes);
            // Verify actor node
            const actorNodeId = 'user:gcp-admin-user@my-gcp-project.iam.gserviceaccount.com@gcp';
            await expandedFlyoutGraph.assertNodeEntityTag(actorNodeId, 'Service Account');
            await expandedFlyoutGraph.assertNodeEntityDetails(actorNodeId, 'GCP Admin User');

            // Verify service target node (user type entity in entity store)
            const serviceTargetNodeId =
              'user:data-pipeline@my-gcp-project.iam.gserviceaccount.com@gcp';
            await expandedFlyoutGraph.assertNodeEntityTag(serviceTargetNodeId, 'Service Account');
            await expandedFlyoutGraph.assertNodeEntityDetails(
              serviceTargetNodeId,
              'data-pipeline Service Account'
            );

            await expandedFlyoutGraph.showEntityDetails(
              'user:data-pipeline@my-gcp-project.iam.gserviceaccount.com@gcp'
            );
            await entityFlyout.assertEntityPanelIsOpen('user');

            await expandedFlyoutGraph.closeChildFlyout();

            await expandedFlyoutGraph.showEntityRelationships(
              'user:data-pipeline@my-gcp-project.iam.gserviceaccount.com@gcp'
            );

            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            // Expected nodes:
            // - 1 actor node (gcp-admin-user)
            // - 1 service target node (data-pipeline)
            // - 1 label node (SetIamPolicy action)
            // - 2 relationship nodes (Owns, Communicates_with)
            // - 2 grouped target nodes (Owns targets: 3 items, Communicates_with targets: 2 items)
            const expectedNodesWithRelationships = 7;
            await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodesWithRelationships);

            const communicatesWithRelationshipNodeId =
              'rel(user:data-pipeline@my-gcp-project.iam.gserviceaccount.com@gcp-communicates_with)';
            await expandedFlyoutGraph.assertNodeExists(communicatesWithRelationshipNodeId);

            const ownsRelationshipNodeId =
              'rel(user:data-pipeline@my-gcp-project.iam.gserviceaccount.com@gcp-owns)';
            await expandedFlyoutGraph.assertNodeExists(ownsRelationshipNodeId);

            const communicatesWithIdRelationshipTargetNodeId =
              'c7d2fb4084505889f751c7a8ffcee9eb7d836a60c2e34f751b64faf34ac0b932';
            await expandedFlyoutGraph.assertNodeEntityDetails(
              communicatesWithIdRelationshipTargetNodeId,
              'GCP Compute Instance'
            );
            await expandedFlyoutGraph.assertNodeEntityTagCount(
              communicatesWithIdRelationshipTargetNodeId,
              2
            );

            const ownsIdRelationshipTargetNodeId =
              'f30eb27265a364641d6b15acdf5cffc78f581d08acfa6af82b26587f6b3c353b';
            await expandedFlyoutGraph.assertNodeEntityDetails(
              ownsIdRelationshipTargetNodeId,
              'GCP Compute Instance'
            );
            await expandedFlyoutGraph.assertNodeEntityTagCount(ownsIdRelationshipTargetNodeId, 3);

            // Click on "Show this entity's actions" for data-pipeline entity
            // This should reveal another event where data-pipeline is the actor
            await expandedFlyoutGraph.showActionsByEntity(serviceTargetNodeId);

            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            // Expected nodes after showing entity's actions:
            // - 1 actor node (gcp-admin-user)
            // - 1 service target node (data-pipeline) - now also an actor
            // - 1 label node (SetIamPolicy action)
            // - 2 relationship nodes (Owns, Communicates_with)
            // - 2 grouped target nodes (Owns targets: 3 items, Communicates_with targets: 2 items)
            // - 1 new label node (google.storage.buckets.update action)
            // - 1 new target node (db-server-prod-1)
            const expectedNodesWithActions = 9;
            await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodesWithActions);

            const eventTargetNodeId =
              'host:projects/my-gcp-project/zones/us-west1-a/instances/db-server-prod-1';
            await expandedFlyoutGraph.assertNodeEntityTag(eventTargetNodeId, 'Host');
            await expandedFlyoutGraph.assertNodeEntityDetails(
              eventTargetNodeId,
              'db-server-prod-1'
            );

            // assrt that that existing grouped target nodes still exist
            await expandedFlyoutGraph.assertNodeEntityDetails(
              communicatesWithIdRelationshipTargetNodeId,
              'GCP Compute Instance'
            );
            await expandedFlyoutGraph.assertNodeEntityTagCount(
              communicatesWithIdRelationshipTargetNodeId,
              2
            );

            await expandedFlyoutGraph.assertNodeEntityDetails(
              ownsIdRelationshipTargetNodeId,
              'GCP Compute Instance'
            );
            await expandedFlyoutGraph.assertNodeEntityTagCount(ownsIdRelationshipTargetNodeId, 3);
          });

          it('expanded flyout - hierarchical relationships with grouped targets and event', async () => {
            // Test scenario matching the API integration test:
            // - Root user owns 3 entities (Host, Service, Identity) - each with different type
            // - Each of those 3 entities communicates_with 2 entities of the same type (grouped)
            // - Identity-1 also supervises AND depends_on a delegate entity (different type: User)
            // - Root user performs an action (event) targeting host-1 and identity-1
            // - Identity-1 performs 2 different actions targeting delegate-1 (these get stacked)
            // - External-caller has Communicates_with relationship targeting identity-1

            // Navigate to the event - include all 3 events
            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter('rel-hierarchy-event-ftr-1')}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();

            // Expected nodes:
            // - 1 actor node: root user
            // - 1 label node: for the event action (google.iam.admin.v1.UpdatePolicy)
            // - 2 target nodes: host-1 and identity-1
            // Total: 4 nodes
            const expectedTotalNodes = 4;
            await expandedFlyoutGraph.assertGraphNodesNumber(expectedTotalNodes);

            // Verify root user (actor) node
            const rootNodeId = 'user:rel-hierarchy-root-user@gcp';
            await expandedFlyoutGraph.assertNodeEntityTag(rootNodeId, 'Identity');
            await expandedFlyoutGraph.assertNodeEntityDetails(rootNodeId, 'Hierarchy Root User');

            // Verify intermediate identity node
            const hostNodeId = 'user:rel-hierarchy-identity-1@gcp';
            await expandedFlyoutGraph.assertNodeEntityTag(hostNodeId, 'Identity');
            await expandedFlyoutGraph.assertNodeEntityDetails(hostNodeId, 'Hierarchy Identity 1');

            // Verify intermediate host node
            const serviceNodeId = 'host:rel-hierarchy-host-1';
            await expandedFlyoutGraph.assertNodeEntityTag(serviceNodeId, 'Host');
            await expandedFlyoutGraph.assertNodeEntityDetails(serviceNodeId, 'Hierarchy Host 1');

            await expandedFlyoutGraph.showEntityRelationships('user:rel-hierarchy-root-user@gcp');
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            const expectedNodesWithSingleOwnsRelationship = 6;
            await expandedFlyoutGraph.assertGraphNodesNumber(
              expectedNodesWithSingleOwnsRelationship
            );

            const ownsRelationshipNodeId = 'rel(user:rel-hierarchy-root-user@gcp-owns)';
            await expandedFlyoutGraph.assertNodeExists(ownsRelationshipNodeId);

            await expandedFlyoutGraph.showEntityRelationships(hostNodeId);
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            await expandedFlyoutGraph.showEntityRelationships(serviceNodeId);
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            await expandedFlyoutGraph.showEntityRelationships('service:Hierarchy Service 1');
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            // Expected nodes with multiple relationships:
            // - 9 entity nodes: root + 3 intermediate + 3 grouped targets + 1 delegate + 1 external-caller
            // - 7 relationship nodes: 1 Owns + 4 Communicates_with + 1 Supervises + 1 Depends_on
            // - 1 label node: UpdatePolicy (not stacked)
            // - 1 group node: for stacking Supervises and Depends_on (same source-target pair)
            const expectedNodesWithMultipleRelationships = 18;
            await expandedFlyoutGraph.assertGraphNodesNumber(
              expectedNodesWithMultipleRelationships
            );

            // rel-hierarchy-identity-1 entity has the following relationships:
            // - Supervises: rel-hierarchy-delegate-1
            // - Depends_on: rel-hierarchy-delegate-1
            // - Communicates_with: rel-hierarchy-network-1, rel-hierarchy-network-2
            // Supervises and Depends_on share the same target (delegate-1), so they are stacked in a group
            const supervisesRelationshipNodeId =
              'rel(user:rel-hierarchy-identity-1@gcp-supervises)';
            await expandedFlyoutGraph.assertNodeExists(supervisesRelationshipNodeId);

            const dependsOnRelationshipNodeId = 'rel(user:rel-hierarchy-identity-1@gcp-depends_on)';
            await expandedFlyoutGraph.assertNodeExists(dependsOnRelationshipNodeId);

            const communicatesWithRelationshipNodeId =
              'rel(user:rel-hierarchy-identity-1@gcp-communicates_with)';
            await expandedFlyoutGraph.assertNodeExists(communicatesWithRelationshipNodeId);

            const delegateTargetNodeId = 'user:rel-hierarchy-delegate-1@gcp';
            await expandedFlyoutGraph.assertNodeEntityTag(delegateTargetNodeId, 'User');
            await expandedFlyoutGraph.assertNodeEntityDetails(
              delegateTargetNodeId,
              'Hierarchy Delegate Agent'
            );

            const communicatesWithIdRelationshipTargetNodeId =
              '28ddbf3f780ac0c16071a33d0ae9d8d92ed7bf0c28ed9ad9b606f9ddacdb589b';
            await expandedFlyoutGraph.assertNodeEntityDetails(
              communicatesWithIdRelationshipTargetNodeId,
              'AWS VPC'
            );

            await expandedFlyoutGraph.showEntityDetails(communicatesWithIdRelationshipTargetNodeId);
            // check the grouped node panel items rendered correctly
            await networkEventsPage.flyout.assertPreviewPanelIsOpen('group');
            await networkEventsPage.flyout.assertPreviewPanelGroupedItemsNumber(2);
            await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

            await expandedFlyoutGraph.closeChildFlyout();

            const communicatesWithHostRelationshipNodeId =
              'rel(host:rel-hierarchy-host-1-communicates_with)';
            await expandedFlyoutGraph.assertNodeExists(communicatesWithHostRelationshipNodeId);

            const communicatesWithStorageRelationshipNodeId =
              'rel(service:Hierarchy Service 1-communicates_with)';
            await expandedFlyoutGraph.assertNodeExists(communicatesWithStorageRelationshipNodeId);

            // Verify external-caller entity and its relationship
            const externalCallerNodeId = 'service:Hierarchy External Caller';
            await expandedFlyoutGraph.assertNodeEntityTag(externalCallerNodeId, 'Service');
            await expandedFlyoutGraph.assertNodeEntityDetails(
              externalCallerNodeId,
              'Hierarchy External Caller'
            );

            const externalCallerRelationshipNodeId =
              'rel(service:Hierarchy External Caller-communicates_with)';
            await expandedFlyoutGraph.assertNodeExists(externalCallerRelationshipNodeId);
            // Show actions by identity-1 to see the two new events (AuditLog and UserOperation)
            await expandedFlyoutGraph.showActionsByEntity(hostNodeId);
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            // Expected nodes after showing entity's actions:
            // Previous 18 nodes + 2 new label nodes (join existing relationship group) = 20
            const expectedNodesAfterShowingActions = 20;
            await expandedFlyoutGraph.assertGraphNodesNumber(expectedNodesAfterShowingActions);

            await expandedFlyoutGraph.assertNodeEntityTag(delegateTargetNodeId, 'User');

            await expandedFlyoutGraph.showEntityRelationships('user:rel-hierarchy-identity-1@gcp');
            await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

            // Verify the group node exists that contains 2 label and 2 relationship nodes
            // (stacked together because they share the same source-target pair: identity-1 → delegate-1)
            const stackedGroupNodeId =
              'grp(5984ac700cba276bc19d9466132abd9809f6342b58a5294a695be4957d9eb8b0)';
            await expandedFlyoutGraph.assertNodeExists(stackedGroupNodeId);

            // hide entity relationships
            await expandedFlyoutGraph.assertNodeDoesNotExist(supervisesRelationshipNodeId);
            await expandedFlyoutGraph.assertNodeDoesNotExist(dependsOnRelationshipNodeId);
            await expandedFlyoutGraph.assertNodeDoesNotExist(communicatesWithRelationshipNodeId);

            await expandedFlyoutGraph.assertNodeExists(delegateTargetNodeId);
            await expandedFlyoutGraph.assertNodeDoesNotExist(
              communicatesWithIdRelationshipTargetNodeId
            );
          });
        });

        describe('entity AI summary, header badges and risk score on the actor of the origin event', () => {
          // The summaries live in the entity store metadata data stream of the (default) space.
          const METADATA_DATA_STREAM = '.entities.v2.metadata.default';
          const ORIGIN_EVENT_ID = 'rel-hierarchy-event-ftr-1';
          const GCP_AUDIT_DATA_STREAM = 'logs-gcp.audit-default';
          // The actor is in the entity store archive: score 74.5, level High.
          const ACTOR_RISK_SCORE = '74.50';
          const ACTOR_REFERENCE_SCORE = 54.5;
          const ACTOR_ENTITY_ID = 'user:rel-hierarchy-root-user@gcp';
          const TARGET_ENTITY_IDS = [
            'user:rel-hierarchy-identity-1@gcp',
            'host:rel-hierarchy-host-1',
          ];
          const SUMMARY_TEXT =
            'Frequent policy updates from this identity across several projects.';
          const seededSummaryIds: string[] = [];
          const riskScoreFixtures = createRiskScoreFixtures({ getService });

          // The graph of an event spans 30 minutes either side of the event (see
          // graph_visualization.tsx) and reads the reference score in the 2 hours before its
          // start, so a score 60 minutes before the start is in that window. The event time is
          // read from the loaded archive rather than repeated here.
          const seedActorReferenceScore = async (): Promise<void> => {
            const { hits } = await es.search<{ '@timestamp': string }>({
              index: GCP_AUDIT_DATA_STREAM,
              query: { ids: { values: [ORIGIN_EVENT_ID] } },
              _source: ['@timestamp'],
            });
            const eventTimestamp = hits.hits[0]?._source?.['@timestamp'];
            if (eventTimestamp === undefined) {
              throw new Error(`Event ${ORIGIN_EVENT_ID} is not in ${GCP_AUDIT_DATA_STREAM}`);
            }
            const graphRangeStart = new Date(eventTimestamp).getTime() - 30 * 60 * 1000;
            await riskScoreFixtures.seedReferenceScore({
              entityType: 'user',
              entityId: ACTOR_ENTITY_ID,
              name: 'rel-hierarchy-root-user',
              score: ACTOR_REFERENCE_SCORE,
              level: 'Moderate',
              timestamp: getReferenceScoreTime(graphRangeStart),
            });
          };

          const seedActorAiSummary = async (): Promise<void> => {
            const now = new Date();
            const { _id: summaryId } = await es.index({
              index: METADATA_DATA_STREAM,
              // Data streams only accept `create` operations.
              op_type: 'create',
              document: {
                '@timestamp': now.toISOString(),
                'event.kind': 'event',
                'event.action': 'ai_summary_generated',
                'entity.id': ACTOR_ENTITY_ID,
                'entity.type': 'user',
                'Ai_summary.generated_by': 'manual',
                'Ai_summary.generated_at': now.getTime(),
                'Ai_summary.highlights': [{ title: 'Policy activity', text: SUMMARY_TEXT }],
                'Ai_summary.staleness': { enabled_signals: [], snapshot: {} },
              },
              refresh: true,
            });
            seededSummaryIds.push(summaryId);
          };

          before(async () => {
            await riskScoreFixtures.ensureIndex();
          });

          after(async () => {
            await riskScoreFixtures.removeCreatedIndex();
          });

          afterEach(async () => {
            await riskScoreFixtures.deleteSeededScores();
            if (seededSummaryIds.length === 0) return;
            await es.deleteByQuery({
              index: METADATA_DATA_STREAM,
              query: { ids: { values: seededSummaryIds } },
              refresh: true,
              conflicts: 'proceed',
            });
            seededSummaryIds.length = 0;
          });

          it('shows the summary, header badges and risk score on the actor of the origin event only and opens the entity details from it', async () => {
            await seedActorAiSummary();
            await seedActorReferenceScore();

            await networkEventsPage.navigateToNetworkEventsPage(
              `${networkEventsPage.getAbsoluteTimerangeFilter(
                '2024-09-01T00:00:00.000Z',
                '2024-09-02T00:00:00.000Z'
              )}&${networkEventsPage.getFlyoutFilter('rel-hierarchy-event-ftr-1')}`
            );
            await networkEventsPage.waitForListToHaveEvents();

            await networkEventsPage.flyout.expandVisualizations();
            await networkEventsPage.flyout.assertGraphPreviewVisible();
            // The non-interactive graph preview in the flyout shows no summary, badges or risk score.
            await expandedFlyoutGraph.assertPreviewHasNoAiSummary();
            await expandedFlyoutGraph.assertPreviewHasNoHeaderBadges();
            await expandedFlyoutGraph.assertPreviewHasNoRiskScoreSection();

            await expandedFlyoutGraph.expandGraph();
            await expandedFlyoutGraph.waitGraphIsLoaded();

            // The actor of the origin event shows its summary, the header badges and its risk
            // score, up by 20 since the score before the range. The targets show none of them.
            await expandedFlyoutGraph.assertNodeAiSummary(ACTOR_ENTITY_ID, SUMMARY_TEXT);
            await expandedFlyoutGraph.assertNodeHeaderBadges(ACTOR_ENTITY_ID, {
              type: 'User',
              source: 'Entity Store',
              riskLevel: 'High',
            });
            await expandedFlyoutGraph.assertNodeRiskScoreSection(ACTOR_ENTITY_ID, {
              score: ACTOR_RISK_SCORE,
              change: '+20.00 ↑',
            });
            for (const targetEntityId of TARGET_ENTITY_IDS) {
              await expandedFlyoutGraph.assertNodeHasNoAiSummary(targetEntityId);
              await expandedFlyoutGraph.assertNodeHasNoHeaderBadges(targetEntityId);
              await expandedFlyoutGraph.assertNodeHasNoRiskScoreSection(targetEntityId);
            }

            await expandedFlyoutGraph.clickNodeAiSummaryViewDetails(ACTOR_ENTITY_ID);
            await entityFlyout.assertEntityPanelIsOpen('user');
          });
        });
      });
    });
  });
};
