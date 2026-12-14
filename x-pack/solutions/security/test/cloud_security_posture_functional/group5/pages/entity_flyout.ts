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
import { testSubjectIds } from '../../constants/test_subject_ids';
import type { SecurityTelemetryFtrProviderContext } from '../../config.base';
import type { EsArchiveVariant } from '../../constants/es_archive_variants';
import { ES_ARCHIVES, ES_ARCHIVE_VARIANTS } from '../../constants/es_archive_variants';
import { createEsArchiveLoader } from '../../utils/es_archive_loader';

const {
  VISUALIZATIONS_SECTION_HEADER_TEST_ID,
  VISUALIZATIONS_SECTION_CONTENT_TEST_ID,
  GRAPH_PREVIEW_CONTENT_TEST_ID,
  GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID,
  GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID,
} = testSubjectIds;

// eslint-disable-next-line import/no-default-export
export default function (context: SecurityTelemetryFtrProviderContext) {
  // FTR allows a single top-level suite per file: one nested suite runs per fixture variant
  describe('Security Entity Analytics - Entity Flyout Graph', function () {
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
  const kibanaServer = getService('kibanaServer');
  const testSubjects = getService('testSubjects');
  const pageObjects = getPageObjects([
    'common',
    'header',
    'expandedFlyoutGraph',
    'entityFlyout',
    'timePicker',
  ]);
  const expandedFlyoutGraph = pageObjects.expandedFlyoutGraph;
  const entityFlyout = pageObjects.entityFlyout;

  describe(indexMode, function () {
    before(async () => {
      await waitForPluginInitialized({ retry, supertest, logger });

      await kibanaServer.uiSettings.update({
        'securitySolution:enableAssetInventory': true,
        'securitySolution:entityStoreEnableV2': true,
      });

      // Initialize security-solution-default data-view (required by entity store)
      const dataView = dataViewRouteHelpersFactory(supertest);
      await dataView.create('security-solution');

      // Install Entity Store V2 and initialize engines so the entities table is visible
      await installEntityStoreV2({ supertest, logger });
      await waitForEntityStoreV2Running({ supertest, retry, logger });
    });

    after(async () => {
      await uninstallEntityStoreV2({ supertest, logger });
      await kibanaServer.uiSettings.update({
        'securitySolution:enableAssetInventory': false,
        'securitySolution:entityStoreEnableV2': false,
      });
    });

    describe('entity relationships', () => {
      before(async () => {
        await esArchiver.load(ES_ARCHIVES.entityStoreV2);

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

      it('should group same-type actors and isolate the pinned origin actor (actor grouping & pinning)', async () => {
        // Scenario (matching the API integration test in graph.ts):
        // - origin-pinned-server (Linux Server / AWS EC2 Instance) is the origin entity.
        //   It is auto-pinned by the frontend when the entity flyout opens.
        //   It has a communicates_with relationship to relationship-target-server.
        // - grouped-actor-server-1 and grouped-actor-server-2 share the same type/subtype
        //   and both communicate with relationship-target-server.
        //   They should collapse into a single grouped relationship node.
        // - different-subtype-actor-server has a different subtype (GCP Compute Instance)
        //   and should produce its own separate relationship node.
        // - administers-target-server-admin (User / AWS IAM User) administers
        //   relationship-target-server, exercising a second relationship type (administers)
        //   on the same target — added to cover ENTITY_RELATIONSHIP_FIELDS growing past the
        //   ES|QL FORK 8-branch limit (see fetch_entity_relationships_graph.ts batching).
        //
        // Expected graph after opening the entity flyout for origin-pinned-server
        // and clicking "show entity relationships" on relationship-target-server:
        //   Entity nodes (5):
        //     - origin-pinned-server (solo, pinned as origin)
        //     - grouped-actor-server-1 + grouped-actor-server-2 (merged group, count=2)
        //     - different-subtype-actor-server (solo, different subtype)
        //     - administers-target-server-admin (solo, administers relationship)
        //     - relationship-target-server (target)
        //   Relationship nodes (4): one per distinct actor group/relationship type

        // Navigate directly to the entity analytics home page with the entity flyout
        // open for origin-pinned-server (host type). The legacy `flyout` URL parameter is
        // translated by the flyout v2 legacy-URL interop into the new (EUI) host flyout, so it
        // opens without needing to interact with the datagrid.
        await pageObjects.common.navigateToUrlWithBrowserHistory(
          'securitySolution',
          '/entity_analytics_home_page',
          `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:host-panel,params:(contextID:entity-analytics-home-table,entityId:%27host:origin-pinned-server%27,hostName:origin-pinned-server,scopeId:entity-analytics-home-table)))`,
          { ensureCurrentUrl: false }
        );
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Wait for the host entity flyout to open
        await entityFlyout.assertEntityPanelIsOpen('host');

        // Expand the Visualizations section in the flyout if it is collapsed
        // (same pattern as NetworkEventsPageObject.flyout.expandVisualizations)
        const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
        const isVizVisible = (await vizContent.getSize()).height > 0;
        if (!isVizVisible) {
          await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
        }

        // Wait for the graph preview to appear, then expand to full view
        await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
        await expandedFlyoutGraph.expandGraph();
        await expandedFlyoutGraph.waitGraphIsLoaded();

        // Initial graph: origin-pinned-server → (relationship-target-server as target entity from entityIds)
        // The origin entity is pinned automatically, so it appears as a solo node.

        // Show entity relationships for relationship-target-server
        await expandedFlyoutGraph.showEntityRelationships('host:relationship-target-server');
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Assert 5 entity nodes: origin (solo), group of 2, different-subtype (solo),
        // administers-target-server-admin (solo), target
        await expandedFlyoutGraph.assertGraphNodesNumber(
          5 + // entity nodes
            4 // relationship nodes (one per actor group/relationship type)
        );

        // origin-pinned-server must exist as its own solo node (pinned, never merged)
        await expandedFlyoutGraph.assertNodeExists('host:origin-pinned-server');

        // relationship-target-server is the target
        await expandedFlyoutGraph.assertNodeExists('host:relationship-target-server');

        // different-subtype-actor-server appears as a solo node (different subtype)
        await expandedFlyoutGraph.assertNodeExists('host:different-subtype-actor-server');

        // administers-target-server-admin appears as a solo node (administers relationship,
        // different actor type from the communicates_with hosts)
        await expandedFlyoutGraph.assertNodeExists('user:administers-target-server-admin');

        // 4 relationship nodes: 3 with label "Communicates with", 1 with label "Administers"
        const relationshipNodeIds = [
          'rel(host:origin-pinned-server-communicates_with)',
          'rel(host:different-subtype-actor-server-communicates_with)',
          'rel(user:administers-target-server-admin-administers)',
        ];
        for (const nodeId of relationshipNodeIds) {
          await expandedFlyoutGraph.assertNodeExists(nodeId);
        }

        // The merged group node ID is the SHA-256 hash of the two actor IDs
        // (grouped-actor-server-1 and grouped-actor-server-2), stable across runs.
        const mergedGroupNodeId =
          '963a0686f85174e29eab1617a99b27256d5c627b666ea55e67aa3299d70c227e';
        await expandedFlyoutGraph.assertNodeExists(mergedGroupNodeId);

        // --- Phase 2: open the grouped node preview panel and show entity relationships
        //              for the first entity in the group ---
        // showEntityDetails clicks the node expand button then "Show entity details",
        // which opens the grouped preview panel listing both members.
        await expandedFlyoutGraph.showEntityDetails(mergedGroupNodeId);
        await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

        // Click the actions (⋯) button on the first entity row in the panel,
        // then select "Show entity relationships" from the popover.
        // This pins that entity so it splits out of the group into its own node.
        const groupedItemRows = await testSubjects.findAll(
          'GraphGroupedNodePreviewPanelGroupedItem'
        );
        const actionsBtn = await groupedItemRows[0].findByTestSubject(
          'GraphGroupedNodePreviewPanelGroupedItemActionsButton'
        );
        await actionsBtn.click();
        // Scope within the open popover panel to avoid matching NodeToolbar buttons in the graph
        // (which share the same data-test-subj but are always in the DOM with isVisible={true}).
        const showRelPanel1 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await showRelPanel1.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // --- Phase 4: hide entity relationships from the same grouped panel row ---
        // The grouped panel is still open. Click the actions button on the same row
        // and select "Hide entity relationships" — this unpins the entity and it
        // merges back into the group.
        await actionsBtn.click();
        // Scope within the open popover panel to avoid cross-node toolbar mis-clicks.
        const hideRelPanel1 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await hideRelPanel1.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Close the grouped node panel to return to the graph and fit the graph into view
        await expandedFlyoutGraph.closeChildFlyout();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // --- Phase 3+4 combined assertion ---
        // After hiding, the entity rejoins the group: back to the original 9 nodes
        //   Entity nodes (5): origin-pinned-server, merged-group (count=2),
        //                     different-subtype-actor-server, administers-target-server-admin,
        //                     target
        //   Relationship nodes (4): back to the original 4
        await expandedFlyoutGraph.assertGraphNodesNumber(5 + 4);
        await expandedFlyoutGraph.assertNodeExists(mergedGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('host:relationship-target-server');
        await expandedFlyoutGraph.assertNodeExists('host:origin-pinned-server');
        await expandedFlyoutGraph.assertNodeExists('host:different-subtype-actor-server');
        await expandedFlyoutGraph.assertNodeExists('user:administers-target-server-admin');
      });

      it('should group same-type targets and isolate a pinned target (target grouping & pinning)', async () => {
        // Scenario:
        // - platform-admin-role (IAM Role) supervises app-team-lead and db-team-lead.
        // - security-admin-group (IAM Group) supervises the same two targets.
        // - app-team-lead and db-team-lead share the same type/sub_type (User / AWS IAM User),
        //   so they collapse into a single grouped TARGET node.
        //
        // Phase 1 — open the entity flyout for platform-admin-role (the origin, auto-pinned):
        //   platform-admin-role → supervises → grouped[app-team-lead, db-team-lead]
        //
        // Phase 2 — open the grouped target preview and click "show entity relationships" on
        //   the first member (db-team-lead, which pins that target). Now security-admin-group is
        //   pulled in. The relationships query only returns rows touching the requested entity IDs
        //   (platform-admin-role and the pinned db-team-lead), so security-admin-group's edge to
        //   app-team-lead is filtered out. The resulting graph is:
        //   - platform-admin-role (pinned origin actor) → grouped[app-team-lead, db-team-lead]
        //     (the pinned origin's own targets stay grouped)
        //   - security-admin-group → db-team-lead (solo pinned target)

        // Navigate directly to the entity analytics home page with the entity flyout open for
        // platform-admin-role (user type).
        await pageObjects.common.navigateToUrlWithBrowserHistory(
          'securitySolution',
          '/entity_analytics_home_page',
          `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:user-panel,params:(contextID:entity-analytics-home-table,scopeId:entity-analytics-home-table,userName:platform-admin-role,entityId:%27user:platform-admin-role%27)))`,
          { ensureCurrentUrl: false }
        );
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Wait for the user entity flyout to open
        await entityFlyout.assertEntityPanelIsOpen('user');

        // Expand the Visualizations section in the flyout if it is collapsed
        const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
        const isVizVisible = (await vizContent.getSize()).height > 0;
        if (!isVizVisible) {
          await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
        }

        // Wait for the graph preview to appear, then expand to full view
        await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
        await expandedFlyoutGraph.expandGraph();
        await expandedFlyoutGraph.waitGraphIsLoaded();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // The merged TARGET group node ID is the SHA-256 hash of the two sorted target IDs
        // (user:app-team-lead and user:db-team-lead), stable across runs.
        const mergedTargetGroupNodeId =
          '386380dd630642e9f92ec82c7fed634b62981c3fd0c47bc97842f9887a5e9344';

        // Phase 1: platform-admin-role → supervises → grouped[app-team-lead, db-team-lead]
        //   Entity nodes (2): platform-admin-role (origin), merged target group (count=2)
        //   Relationship nodes (1): rel(platform-admin-role-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(2 + 1);
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');

        // Phase 2: open the grouped target preview panel and show relationships of the first
        // member (pins it). showEntityDetails clicks the node expand button then
        // "Show entity details", opening the grouped preview panel listing both members.
        await expandedFlyoutGraph.showEntityDetails(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

        // Click the actions (⋯) button on the first entity row in the panel, then select
        // "Show entity relationships" — this pins that target so it splits out of the group.
        const groupedItemRows = await testSubjects.findAll(
          'GraphGroupedNodePreviewPanelGroupedItem'
        );
        const actionsBtn = await groupedItemRows[0].findByTestSubject(
          'GraphGroupedNodePreviewPanelGroupedItemActionsButton'
        );
        await actionsBtn.click();
        // Scope within the open popover panel to avoid matching NodeToolbar buttons in the graph
        // (which share the same data-test-subj but are always in the DOM with isVisible={true}).
        const showRelPanel2 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await showRelPanel2.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();
        await expandedFlyoutGraph.closeChildFlyout();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Phase 2 assertions:
        //   Entity nodes (4): platform-admin-role, merged target group (count=2 — from the pinned
        //                     origin actor, its targets stay grouped), security-admin-group,
        //                     app-team-lead (solo, the pinned target)
        //   Relationship nodes (2): rel(platform-admin-role-supervises),
        //                           rel(security-admin-group-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(4 + 2);

        // platform-admin-role (pinned origin actor) still points at the grouped target node
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');

        // security-admin-group is pulled in and supervises the pinned target as a SEPARATE solo
        // node. The pinned target (app-team-lead) can no longer merge with its same-type peer for
        // security-admin-group's edge, so it splits out into its own node.
        await expandedFlyoutGraph.assertNodeExists('user:security-admin-group');
        await expandedFlyoutGraph.assertNodeExists('rel(user:security-admin-group-supervises)');
        await expandedFlyoutGraph.assertNodeExists('user:app-team-lead');
        // db-team-lead does NOT appear as its own solo node — only app-team-lead was pinned; the
        // relationships query returns only rows touching the requested entity IDs, so db-team-lead
        // stays merged inside platform-admin-role's grouped target node.
        await expandedFlyoutGraph.assertNodeDoesNotExist('user:db-team-lead');

        // --- Phase 3: hide entity relationships of the same target to unpin it ---
        // Re-open the grouped target preview panel (it still lists both members, since
        // platform-admin-role's grouped node kept app-team-lead and db-team-lead together).
        // Select the same first member and click "Hide entity relationships" — this unpins
        // app-team-lead, which re-merges it with db-team-lead and removes security-admin-group
        // (it was only in the graph because of the pin).
        await expandedFlyoutGraph.showEntityDetails(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

        const groupedItemRowsAfterPin = await testSubjects.findAll(
          'GraphGroupedNodePreviewPanelGroupedItem'
        );
        const hideActionsBtn = await groupedItemRowsAfterPin[0].findByTestSubject(
          'GraphGroupedNodePreviewPanelGroupedItemActionsButton'
        );
        await hideActionsBtn.click();
        // Scope within the open popover panel to avoid matching NodeToolbar buttons in the graph
        // (which share the same data-test-subj but are always in the DOM with isVisible={true}).
        const hideRelPanel3 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await hideRelPanel3.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();
        await expandedFlyoutGraph.closeChildFlyout();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Back to the original 3 nodes:
        //   Entity nodes (2): platform-admin-role, merged target group (count=2)
        //   Relationship nodes (1): rel(platform-admin-role-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(2 + 1);
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');
      });

      describe('entity actions across EUID ranking arms', () => {
        // Three Okta events all target the same host (see es_archives/logs_okta_system):
        //   doc A  user.email alice@example.com  -> user:alice@example.com@okta  (ranking pos 0)
        //   doc B  user.name  alice@example.com  -> user:alice@example.com@okta  (ranking pos 3)
        //   doc C  user.email bob@example.com    -> user:bob@example.com@okta
        //
        // A and B are the same entity reached through different ranking arms, and C is a
        // look-alike that shares B's login-shaped `user.name`. Pivoting from the shared host
        // therefore surfaces all three, which is what makes this a useful counterpart to the
        // events-flyout tests: those assert the filter text, this asserts what the filter finds.
        // The entity store archive is already loaded by the enclosing `entity relationships`
        // block; only the Okta events are specific to this test.
        before(async () => {
          await archiveLoader.loadLogs(ES_ARCHIVES.logsOktaSystem);
        });

        after(async () => {
          await esArchiver.unload(ES_ARCHIVES.logsOktaSystem);
        });

        it('expands from an entity to its events and then to the other actors on the same target', async () => {
          const ALICE = 'user:alice@example.com@okta';
          const HOST = 'host:okta-demo-host-1';
          const RELATIONSHIP_TARGET = 'host:relationships-target-host-1';
          const OWNER = 'user:relationships-test-user@gcp';

          await pageObjects.common.navigateToUrlWithBrowserHistory(
            'securitySolution',
            '/entity_analytics_home_page',
            // `userName` and `entityId` both contain `@` and `.`, which RISON requires to be quoted
            // (%27) — an unquoted value silently fails to parse and the flyout never opens.
            `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:user-panel,params:(contextID:entity-analytics-home-table,scopeId:entity-analytics-home-table,userName:%27alice@example.com%27,entityId:%27${ALICE}%27)))`,
            { ensureCurrentUrl: false }
          );
          await pageObjects.header.waitUntilLoadingHasFinished();

          await entityFlyout.assertEntityPanelIsOpen('user');

          const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
          const isVizVisible = (await vizContent.getSize()).height > 0;
          if (!isVizVisible) {
            await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
          }

          await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();

          // The entity graph hardcodes a `now-30d` range (see graph_visualization.tsx) and ignores
          // the `timerange` URL param, so the fixtures' absolute timestamps fall outside it. Widen
          // the range through the picker the graph actually reads — it lives inside the graph's
          // search bar, which is collapsed by default and must be opened first.
          await expandedFlyoutGraph.showSearchBar();
          await pageObjects.timePicker.setAbsoluteRange(
            'Jan 1, 2022 @ 00:00:00.000',
            'Dec 31, 2026 @ 23:59:59.999'
          );
          await expandedFlyoutGraph.waitGraphIsLoaded();

          // The entity flyout graph opens with the entity's events already loaded: the full graph
          // seeds the same actor and target filters that "Show this entity's actions" and "Show
          // actions done to this entity" add, so the origin's toolbar offers to hide both from the
          // start. No click is needed (clicking "Show this entity's actions" would now hide them).
          // Fit the view first: the graph only renders nodes inside the viewport, and alice's node
          // sits off-screen until it is fitted, so its toolbar would not be in the DOM. Waiting for
          // the expected node count before the toolbar assertions makes sure the graph has settled.
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          // The seeded filter resolves alice through the arm that identified her in the store
          // (user.email, ranking position 0), so it finds doc A only — not doc B, which resolves to
          // the same entity through user.name. That cross-arm gap is the known limitation tracked in
          // https://github.com/elastic/kibana/issues/262882.
          // The origin entity's own relationships are always part of the graph (the same way
          // `rel(platform-admin-role-supervises)` is there on open in the test above), so alice's
          // `administers` edge to a host none of her events touch is loaded together with her events.
          // 5 nodes: the doc A label, alice (actor), the host doc A targeted, and the Administers
          // relationship node with its target.
          await expandedFlyoutGraph.assertGraphNodesNumber(3 + 2);
          await expandedFlyoutGraph.assertEntityFilterToggleIsActive(ALICE, 'actor');
          await expandedFlyoutGraph.assertEntityFilterToggleIsActive(ALICE, 'target');
          await expandedFlyoutGraph.assertNodeExists(ALICE);
          await expandedFlyoutGraph.assertNodeExists(HOST);
          await expandedFlyoutGraph.assertNodeExists(
            'label(device.user.add)ln(euid-okta-doc-a)oe(0)oa(0)'
          );
          await expandedFlyoutGraph.assertNodeExists(`rel(${ALICE}-administers)`);
          await expandedFlyoutGraph.assertNodeExists(RELATIONSHIP_TARGET);

          // "Show entity relationships" still works on top of the pre-fetched events. It is disabled
          // for alice herself (the investigation entity's relationships cannot be hidden), so use the
          // host her relationship reaches: `relationships-test-user` owns it.
          await expandedFlyoutGraph.showEntityRelationships(RELATIONSHIP_TARGET);
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          await expandedFlyoutGraph.assertGraphNodesNumber(5 + 2);
          await expandedFlyoutGraph.assertNodeExists(OWNER);
          await expandedFlyoutGraph.assertNodeExists(`rel(${OWNER}-owns)`);

          // The events and relationships that were already loaded are untouched.
          await expandedFlyoutGraph.assertNodeExists(ALICE);
          await expandedFlyoutGraph.assertNodeExists(HOST);
          await expandedFlyoutGraph.assertNodeExists(
            'label(device.user.add)ln(euid-okta-doc-a)oe(0)oa(0)'
          );
          await expandedFlyoutGraph.assertNodeExists(`rel(${ALICE}-administers)`);
          await expandedFlyoutGraph.assertEntityFilterToggleIsActive(ALICE, 'actor');

          // Pivoting on the host pulls in every event that targeted it, which reaches the two docs
          // alice's own filter could not: doc B (same entity, different arm) and doc C (the
          // look-alike sharing her login-shaped user.name but resolving to bob).
          await expandedFlyoutGraph.showActionsOnEntity(HOST);
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          // 11 rendered nodes — react-flow renders the stacking container as a node too:
          //   7 from the events: 3 label nodes (docs A, B, C), 3 entity nodes (alice, bob, host),
          //     1 group container. Docs A and B stack together because they share the same
          //     actor→target pair.
          //   4 from the relationships that stay visible while the events are expanded: alice's
          //     Administers node and its target host, and the Owns node and owner we showed.
          await expandedFlyoutGraph.assertGraphNodesNumber(7 + 4);

          // bob is now present as his own node: doc C shares alice's `user.name` but carries
          // `user.email: bob@example.com`, so the EUID ranking resolves it to a different entity.
          await expandedFlyoutGraph.assertNodeExists('user:bob@example.com@okta');
          await expandedFlyoutGraph.assertNodeExists(ALICE);
          await expandedFlyoutGraph.assertNodeExists(HOST);

          // doc B is reachable from the host even though alice's own actions filter missed it.
          await expandedFlyoutGraph.assertNodeExists(
            'label(user.lifecycle.activate)ln(euid-okta-doc-b)oe(0)oa(0)'
          );
          await expandedFlyoutGraph.assertNodeExists(
            'label(device.user.add)ln(euid-okta-doc-c)oe(0)oa(0)'
          );

          // The relationships loaded earlier survive the pivot.
          await expandedFlyoutGraph.assertNodeExists(`rel(${ALICE}-administers)`);
          await expandedFlyoutGraph.assertNodeExists(RELATIONSHIP_TARGET);
          await expandedFlyoutGraph.assertNodeExists(`rel(${OWNER}-owns)`);
        });
      });
    });
  });
};
