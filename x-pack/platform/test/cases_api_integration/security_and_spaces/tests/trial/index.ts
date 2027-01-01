/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '../../../common/ftr_provider_context';
import {
  createSpacesAndUsers,
  deleteSpacesAndUsers,
  activateUserProfiles,
} from '../../../common/lib/authentication';

export default ({ loadTestFile, getService }: FtrProviderContext): void => {
  describe('cases security and spaces enabled: trial', function () {
    before(async () => {
      await createSpacesAndUsers(getService);
      // once a user profile is created the only way to remove it is to delete the user and roles, so best to activate
      // before all the tests
      await activateUserProfiles(getService);
    });

    after(async () => {
      await deleteSpacesAndUsers(getService);
    });

    // Trial
    loadTestFile(require.resolve('./cases/import_export_templates'));
    loadTestFile(require.resolve('./cases/public_template_crud'));
    loadTestFile(require.resolve('./cases/public_field_definitions_crud'));
    loadTestFile(require.resolve('./cases/user_actions/find_user_actions'));
    loadTestFile(require.resolve('./cases/assignees'));
    loadTestFile(require.resolve('./cases/find_cases'));
    loadTestFile(require.resolve('./cases/post_case'));
    loadTestFile(require.resolve('./cases/create_case_from_template'));
    loadTestFile(require.resolve('./cases/patch_case'));
    // Public API — the fields a caller may apply to a case's `extended_fields`.
    loadTestFile(require.resolve('./cases/applicable_fields'));
    loadTestFile(require.resolve('./configure'));
    loadTestFile(require.resolve('./registered_attachments'));
    // sub privileges are only available with a license above basic
    loadTestFile(require.resolve('./delete_sub_privilege'));
    loadTestFile(require.resolve('./create_comment_sub_privilege.ts'));
    loadTestFile(require.resolve('./manage_templates_sub_privilege.ts'));
    loadTestFile(require.resolve('./templates_input_validation.ts'));
    loadTestFile(require.resolve('./user_profiles/get_current'));
    // case observables are only available with a license above basic
    loadTestFile(require.resolve('./internal/observables'));
    // end-to-end observable extraction via the attachment bulkCreate side effect
    loadTestFile(require.resolve('./internal/extract_observables'));
    // case responses list observables from the case field and the `cases-observables` type
    loadTestFile(require.resolve('./internal/observables_preview'));
    // observable writes act on whichever store holds the observable
    loadTestFile(require.resolve('./internal/observables_across_stores'));
    // The enabled writer runs separately under config_trial_observables_type_writes.ts.
    loadTestFile(require.resolve('./internal/observables_legacy_writes'));
    // the bulk create route reports the observables it skipped; config_trial_observables_type_writes.ts covers the enabled writer
    loadTestFile(require.resolve('./internal/bulk_create_observables'));
    // the case view lists observables of both stores a page at a time
    loadTestFile(require.resolve('./internal/find_observables'));
    // the similar cases flyout lists the observables a case shares with another a page at a time
    loadTestFile(require.resolve('./internal/find_shared_observables'));
    // the cases list search finds cases by observable value in both stores
    loadTestFile(require.resolve('./internal/search_cases_by_observable'));
    // similar cases match on observables of both stores
    loadTestFile(require.resolve('./internal/similar_cases'));
    loadTestFile(require.resolve('./internal/similar_cases_across_stores'));
    // `cases-observables` objects follow their case through case delete, export, import and space delete
    loadTestFile(require.resolve('./cases/observables_delete_import_export'));

    // Internal routes
    loadTestFile(require.resolve('./internal/get_user_action_stats'));
    loadTestFile(require.resolve('./internal/suggest_user_profiles'));
    loadTestFile(require.resolve('./internal/get_connectors'));
    loadTestFile(require.resolve('./internal/user_actions_get_users'));
    loadTestFile(require.resolve('./internal/bulk_delete_file_attachments'));
    loadTestFile(require.resolve('./internal/field_definitions'));
    loadTestFile(require.resolve('./internal/extended_fields_global'));
    loadTestFile(require.resolve('./internal/field_pairing_errors'));
    loadTestFile(require.resolve('./internal/find_user_actions_extended_fields'));
    loadTestFile(require.resolve('./internal/required_on_close'));
    loadTestFile(require.resolve('./internal/search_cases_extended_fields'));
    // workflow execution API — trial-only because workflowsManagement sub-feature privileges
    // (workflow_execute) require at least a trial license
    loadTestFile(require.resolve('./internal/run_workflow'));

    /**
     * Telemetry
     */
    loadTestFile(require.resolve('./telemetry'));

    // Connectors
    loadTestFile(require.resolve('./connectors/cases/cases_connector'));

    // NOTE: These need to be at the end because they could delete the .kibana index and inadvertently remove the users and spaces
    loadTestFile(require.resolve('../common/migrations'));
  });
};
