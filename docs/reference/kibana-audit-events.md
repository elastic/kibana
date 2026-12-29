---
navigation_title: Kibana audit events
applies_to:
  stack: ga
  serverless: ga
---

# Kibana audit events

Audit logging is a [subscription feature](https://www.elastic.co/subscriptions) that you can enable to keep track of security-related events, such as authorization success and failures. Logging these events enables you to monitor Kibana for suspicious activity and provides evidence in the event of an attack.

Refer to [enabling](docs-content://deploy-manage/security/logging-configuration/enabling-audit-logs.md) and [configuring](docs-content://deploy-manage/security/logging-configuration/configuring-audit-logs.md) audit logs for details on activation and tunning.

## Kibana audit events [xpack-security-ecs-audit-logging]

This section describes {{kib}} events that can be logged for auditing purposes.

Each event is broken down into `category`, `type`, `action`, and `outcome` fields to make it easy to filter, query and aggregate the resulting logs. The `trace.id` field (`http.request.id` in {{serverless-full}}) can be used to correlate multiple events that originate from the same request or, for a workload that runs as a service account, from the same run.

Refer to [audit schema](#xpack-security-ecs-audit-schema) for a table of fields logged with audit events.

::::{note}
To ensure that a record of every operation is persisted even in case of an unexpected error, asynchronous write operations are logged immediately after all authorization checks have passed, but before the response from {{es}} is received. Refer to the corresponding {{es}} logs for potential write errors.
::::

### Category: authentication

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `user_login` | `success` | User has logged in successfully. |
| | `failure` | Failed login attempt (e.g. due to invalid credentials). |
| `user_logout` | `unknown` | User is logging out. |
| `session_cleanup` | `unknown` | Removing invalid or expired session. |
| `access_agreement_acknowledged` | n/a | User has acknowledged the access agreement. |
| `service_account_assume` {applies_to}`{stack: ga 9.6+, serverless: ga}` | `success` | Workload [plugin/type/id] is executing as service account [id=x]. Logged when a run starts as a service account. Refer to [Trace what a workload did as a service account](#service-account-assume-details). |
| | `failure` | Workload [plugin/type/id] failed to execute as service account [id=x]. Refer to [Why a run fails](#service-account-assume-failures). |

#### Trace what a workload did as a service account [service-account-assume-details]
```{applies_to}
stack: ga 9.6+
serverless: ga
```

A `service_account_assume` event marks the start of a workload run that executes as a service account. Use it to find everything that run did.

* **Who acted:** The service account is the actor. `user.id` and `user.name` are the account ID, and `user.roles` is omitted.
* **What the run did:** Every event the run causes shares this event's `trace.id` (`http.request.id` in {{serverless-full}}). Search on that value to list them. When the plugin supplies a run ID, it appears in `kibana.workload.execution_id` and in the message as `[executionId=…]`.
* {applies_to}`serverless: unavailable` **How to reduce volume:** A workload that runs often writes one `success` event for each run. To drop them, add this filter to [`xpack.security.audit.ignore_filters`](/reference/configuration-reference/security-settings.md#audit-logging-ignore-filters):

    ```yaml
    xpack.security.audit.ignore_filters:
      - actions: [service_account_assume]
        outcomes: [success]
    ```

$$$service-account-assume-failures$$$
A `failure` event means {{kib}} couldn't run the workload as its service account, or couldn't keep running it. {{kib}} doesn't log a temporary failure, such as an unavailable {{es}} cluster. It logs a permanent failure once for each run. A failure at the start is logged without a request. On {{stack}}, its `trace.id` comes from the active tracing span instead of the run. On {{serverless-full}}, it has no `http.request.id`, but can carry the active span's trace ID in the OpenTelemetry trace context.

When the run starts, a failure means one of these:

* The binding failed integrity verification. The event omits the account, and the message reads `failed to execute as its service account`.
* The binding names a different account than expected.
* The account was deleted, or recreated after the workload was bound.
* The account's credential was refused.

While the run is in progress, a failure means one of these:

* The workload was bound to a different account, or unbound.
* The account was deleted, or recreated.
* The account's credential was refused.

### Category: database
#### Type: creation

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `saved_object_create` | `unknown` | User is creating a saved object. |
| | `failure` | User is not authorized to create a saved object. |
| `saved_object_open_point_in_time` | `unknown` | User is creating a Point In Time to use when querying saved objects. |
| | `failure` | User is not authorized to create a Point In Time for the provided saved object types. |
| `connector_create` | `unknown` | User is creating a connector. |
| | `failure` | User is not authorized to create a connector. |
| `rule_create` | `unknown` | User is creating a rule. |
| | `failure` | User is not authorized to create a rule. |
| `ad_hoc_run_create` | `unknown` | User is creating an ad hoc run. |
| | `failure` | User is not authorized to create an ad hoc run. |
| `space_create` | `unknown` | User is creating a space. |
| | `failure` | User is not authorized to create a space. |
| `case_create` | `unknown` | User is creating a case. |
| | `failure` | User is not authorized to create a case. |
| `case_configuration_create` | `unknown` | User is creating a case configuration. |
| | `failure` | User is not authorized to create a case configuration. |
| `case_comment_create` | `unknown` | User is creating a case comment. |
| | `failure` | User is not authorized to create a case comment. |
| `case_comment_bulk_create` | `unknown` | User is creating multiple case comments. |
| | `failure` | User is not authorized to create multiple case comments. |
| `case_user_action_create_comment` | `success` | User has created a case comment. |
| `case_user_action_create_case` | `success` | User has created a case. |
| `ml_put_ad_job` | `success` | Creating anomaly detection job. |
| | `failure` | Failed to create anomaly detection job. |
| `ml_put_ad_datafeed` | `success` | Creating anomaly detection datafeed. |
| | `failure` | Failed to create anomaly detection datafeed. |
| `ml_put_calendar` | `success` | Creating calendar. |
| | `failure` | Failed to create calendar. |
| `ml_post_calendar_events` | `success` | Adding events to calendar. |
| | `failure` | Failed to add events to calendar. |
| `ml_forecast` | `success` | Creating anomaly detection forecast. |
| | `failure` | Failed to create anomaly detection forecast. |
| `ml_put_filter` | `success` | Creating filter. |
| | `failure` | Failed to create filter. |
| `ml_put_dfa_job` | `success` | Creating data frame analytics job. |
| | `failure` | Failed to create data frame analytics job. |
| `ml_put_trained_model` | `success` | Creating trained model. |
| | `failure` | Failed to create trained model. |
| `product_documentation_create` | `unknown` | User requested to install the product documentation for use in AI Assistants. |
| `knowledge_base_entry_create` | `success` | User has created knowledge base entry [id=x] |
| | `failure` | Failed attempt to create a knowledge base entry |
| `knowledge_base_entry_update` | `success` | User has updated knowledge base entry [id=x] |
| | `failure` | Failed attempt to update a knowledge base entry |
| `knowledge_base_entry_delete` | `success` | User has deleted knowledge base entry [id=x] |
| | `failure` | Failed attempt to delete a knowledge base entry |
| `workflow_create` {applies_to}`stack: preview 9.4+` | `success` | User has created a workflow [id=x]. |
| | `failure` | Failed attempt to create a workflow. |
| `workflow_bulk_create` {applies_to}`stack: preview 9.4+` | `success` | User has created a workflow via bulk import [id=x]. One event is written per workflow. |
| | `failure` | Failed attempt to create a workflow via bulk import. |
| `workflow_clone` {applies_to}`stack: preview 9.4+` | `success` | User has cloned a workflow [sourceId=x] to [id=y]. |
| | `failure` | Failed attempt to clone a workflow [id=x]. |

#### Type: change

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `saved_object_update` | `unknown` | User is updating a saved object. |
| | `failure` | User is not authorized to update a saved object. |
| `saved_object_update_objects_spaces` | `unknown` | User is adding and/or removing a saved object to/from other spaces. |
| | `failure` | User is not authorized to add or remove a saved object to or from other spaces. |
| `saved_object_remove_references` | `unknown` | User is removing references to a saved object. |
| | `failure` | User is not authorized to remove references to a saved object. |
| `saved_object_collect_multinamespace_references` | `success` | User has accessed references to a multi-space saved object. |
| | `failure` | User is not authorized to access references to a multi-space saved object. |
| `connector_update` | `unknown` | User is updating a connector. |
| | `failure` | User is not authorized to update a connector. |
| `rule_update` | `unknown` | User is updating a rule. |
| | `failure` | User is not authorized to update a rule. |
| `rule_update_api_key` | `unknown` | User is updating the API key of a rule. |
| | `failure` | User is not authorized to update the API key of a rule. |
| `rule_enable` | `unknown` | User is enabling a rule. |
| | `failure` | User is not authorized to enable a rule. |
| `rule_disable` | `unknown` | User is disabling a rule. |
| | `failure` | User is not authorized to disable a rule. |
| `rule_mute` | `unknown` | User is muting a rule. |
| | `failure` | User is not authorized to mute a rule. |
| `rule_unmute` | `unknown` | User is unmuting a rule. |
| | `failure` | User is not authorized to unmute a rule. |
| `rule_alert_mute` | `unknown` | User is muting an alert. |
| | `failure` | User is not authorized to mute an alert. |
| `rule_alert_unmute` | `unknown` | User is unmuting an alert. |
| | `failure` | User is not authorized to unmute an alert. |
| `space_update` | `unknown` | User is updating a space. |
| | `failure` | User is not authorized to update a space. |
| `alert_update` | `unknown` | User is updating an alert. |
| | `failure` | User is not authorized to update an alert, or the update request failed. |
| `rule_snooze` | `unknown` | User is snoozing a rule. |
| | `failure` | User is not authorized to snooze a rule. |
| `rule_unsnooze` | `unknown` | User is unsnoozing a rule. |
| | `failure` | User is not authorized to unsnooze a rule. |
| `alert_acknowledge` {applies_to}`stack: ga 9.4+` | `success` | User has acknowledged an alert (workflow status set to acknowledged). |
| `alert_unacknowledge` {applies_to}`stack: ga 9.4+` | `success` | User has unacknowledged an alert (workflow status set to open). |
| `case_update` | `unknown` | User is updating a case. |
| | `failure` | User is not authorized to update a case. |
| `case_push` | `unknown` | User is pushing a case to an external service. |
| | `failure` | User is not authorized to push a case to an external service. |
| `case_configuration_update` | `unknown` | User is updating a case configuration. |
| | `failure` | User is not authorized to update a case configuration. |
| `case_comment_update` | `unknown` | User is updating a case comment. |
| | `failure` | User is not authorized to update a case comment. |
| `case_user_action_add_case_assignees` | `success` | User has added a case assignee. |
| `case_user_action_update_case_connector` | `success` | User has updated a case connector. |
| `case_user_action_update_case_description` | `success` | User has updated a case description. |
| `case_user_action_update_case_settings` | `success` | User has updated the case settings. |
| `case_user_action_update_case_severity` | `success` | User has updated the case severity. |
| `case_user_action_update_case_status` | `success` | User has updated the case status. |
| `case_user_action_pushed_case` | `success` | User has pushed a case to an external service. |
| `case_user_action_add_case_tags` | `success` | User has added tags to a case. |
| `case_user_action_update_case_title` | `success` | User has updated the case title. |
| `ml_open_ad_job` | `success` | Opening anomaly detection job. |
| | `failure` | Failed to open anomaly detection job. |
| `ml_close_ad_job` | `success` | Closing anomaly detection job. |
| | `failure` | Failed to close anomaly detection job. |
| `ml_start_ad_datafeed` | `success` | Starting anomaly detection datafeed. |
| | `failure` | Failed to start anomaly detection datafeed. |
| `ml_stop_ad_datafeed` | `success` | Stopping anomaly detection datafeed. |
| | `failure` | Failed to stop anomaly detection datafeed. |
| `ml_update_ad_job` | `success` | Updating anomaly detection job. |
| | `failure` | Failed to update anomaly detection job. |
| `ml_reset_ad_job` | `success` | Resetting anomaly detection job. |
| | `failure` | Failed to reset anomaly detection job. |
| `ml_revert_ad_snapshot` | `success` | Reverting anomaly detection snapshot. |
| | `failure` | Failed to revert anomaly detection snapshot. |
| `ml_update_ad_datafeed` | `success` | Updating anomaly detection datafeed. |
| | `failure` | Failed to update anomaly detection datafeed. |
| `ml_put_calendar_job` | `success` | Adding job to calendar. |
| | `failure` | Failed to add job to calendar. |
| `ml_delete_calendar_job` | `success` | Removing job from calendar. |
| | `failure` | Failed to remove job from calendar. |
| `ml_update_filter` | `success` | Updating filter. |
| | `failure` | Failed to update filter. |
| `ml_start_dfa_job` | `success` | Starting data frame analytics job. |
| | `failure` | Failed to start data frame analytics job. |
| `ml_stop_dfa_job` | `success` | Stopping data frame analytics job. |
| | `failure` | Failed to stop data frame analytics job. |
| `ml_update_dfa_job` | `success` | Updating data frame analytics job. |
| | `failure` | Failed to update data frame analytics job. |
| `ml_start_trained_model_deployment` | `success` | Starting trained model deployment. |
| | `failure` | Failed to start trained model deployment. |
| `ml_stop_trained_model_deployment` | `success` | Stopping trained model deployment. |
| | `failure` | Failed to stop trained model deployment. |
| `ml_update_trained_model_deployment` | `success` | Updating trained model deployment. |
| | `failure` | Failed to update trained model deployment. |
| `product_documentation_update` | `unknown` | User requested to update the product documentation for use in AI Assistants. |
| `workflow_update` {applies_to}`stack: preview 9.4+` | `success` | User has updated a workflow [id=x]. |
| | `failure` | Failed attempt to update a workflow [id=x]. |
| `workflow_restore` {applies_to}`stack: preview 9.5+` | `success` | User has restored a workflow from history [id=x]. |
| | `failure` | Failed attempt to restore a workflow from history [id=x]. |
| `workflow_run` {applies_to}`stack: preview 9.4+` | `success` | User has started a workflow execution [id=x] [executionId=y]. |
| | `failure` | Failed attempt to run a workflow [id=x]. |
| `workflow_test` {applies_to}`stack: preview 9.4+` | `success` | User has tested a workflow. |
| | `failure` | Failed attempt to test a workflow. |
| `workflow_test_step` {applies_to}`stack: preview 9.4+` | `success` | User has tested a workflow step [stepId=x]. |
| | `failure` | Failed attempt to test a workflow step [stepId=x]. |
| `workflow_execution_cancel` {applies_to}`stack: preview 9.4+` | `success` | User has canceled a workflow execution [executionId=x]. Canceling every active execution writes one event per execution. |
| | `failure` | Failed attempt to cancel a workflow execution. |
| `workflow_execution_resume` {applies_to}`stack: preview 9.4+` | `success` | User has resumed a workflow execution [executionId=x]. |
| | `failure` | Failed attempt to resume a workflow execution [executionId=x]. |
| `workflow_hitl_waiting` {applies_to}`stack: preview 9.5+` | `success` | A workflow execution is waiting for human input or approval [executionId=x]. |
| `workflow_hitl_timed_out` {applies_to}`stack: preview 9.5+` | `success` | A workflow human-input or approval wait has timed out [executionId=x]. |

::::{note}
`alert_update` is written for alert workflow status, tag, and assignee changes made through:
  * The RAC bulk update API (`/internal/rac/alerts/*`)
  * {applies_to}`stack: ga 9.6+` The Security Solution alert routes (`/api/detection_engine/signals/status`, `/api/detection_engine/signals/tags`, `/api/detection_engine/signals/assignees`, `/api/detection_engine/attacks/status`, `/api/detection_engine/attacks/tags`, `/api/detection_engine/attacks/assignees`, and the internal unified alerts status, tag, and assignee routes)

Intent is logged per requested alert ID, or once for query-based updates. Unavailable alert targets and Elasticsearch update failures are logged as failures. Authorization denials of these routes are logged as a single bulk `alert_update` failure before the handler runs.
::::

#### Type: deletion

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `saved_object_delete` | `unknown` | User is deleting a saved object. |
| | `failure` | User is not authorized to delete a saved object. |
| `saved_object_close_point_in_time` | `unknown` | User is deleting a Point In Time that was used to query saved objects. |
| | `failure` | User is not authorized to delete a Point In Time. |
| `connector_delete` | `unknown` | User is deleting a connector. |
| | `failure` | User is not authorized to delete a connector. |
| `rule_delete` | `unknown` | User is deleting a rule. |
| | `failure` | User is not authorized to delete a rule. |
| `ad_hoc_run_delete` | `unknown` | User is deleting an ad hoc run. |
| | `failure` | User is not authorized to delete an ad hoc run. |
| `space_delete` | `unknown` | User is deleting a space. |
| | `failure` | User is not authorized to delete a space. |
| `case_delete` | `unknown` | User is deleting a case. |
| | `failure` | User is not authorized to delete a case. |
| `case_comment_delete_all` | `unknown` | User is deleting all comments associated with a case. |
| | `failure` | User is not authorized to delete all comments associated with a case. |
| `case_comment_delete` | `unknown` | User is deleting a case comment. |
| | `failure` | User is not authorized to delete a case comment. |
| `case_user_action_delete_case_assignees` | `success` | User has removed a case assignee. |
| `case_user_action_delete_comment` | `success` | User has deleted a case comment. |
| `case_user_action_delete_case` | `success` | User has deleted a case. |
| `case_user_action_delete_case_tags` | `success` | User has removed tags from a case. |
| `ml_delete_ad_job` | `success` | Deleting anomaly detection job. |
| | `failure` | Failed to delete anomaly detection job. |
| `ml_delete_model_snapshot` | `success` | Deleting model snapshot. |
| | `failure` | Failed to delete model snapshot. |
| `ml_delete_ad_datafeed` | `success` | Deleting anomaly detection datafeed. |
| | `failure` | Failed to delete anomaly detection datafeed. |
| `ml_delete_calendar` | `success` | Deleting calendar. |
| | `failure` | Failed to delete calendar. |
| `ml_delete_calendar_event` | `success` | Deleting calendar event. |
| | `failure` | Failed to delete calendar event. |
| `ml_delete_filter` | `success` | Deleting filter. |
| | `failure` | Failed to delete filter. |
| `ml_delete_forecast` | `success` | Deleting forecast. |
| | `failure` | Failed to delete forecast. |
| `ml_delete_dfa_job` | `success` | Deleting data frame analytics job. |
| | `failure` | Failed to delete data frame analytics job. |
| `ml_delete_trained_model` | `success` | Deleting trained model. |
| | `failure` | Failed to delete trained model. |
| `product_documentation_delete` | `unknown` | User requested to delete the product documentation for use in AI Assistants. |
| `workflow_delete` {applies_to}`stack: preview 9.4+` | `success` | User has deleted a workflow [id=x]. A forced delete includes `(force)` in the message. |
| | `failure` | Failed attempt to delete a workflow [id=x]. |
| `workflow_bulk_delete` {applies_to}`stack: preview 9.4+` | `success` | User has deleted a workflow via bulk delete [id=x]. One event is written per workflow. |
| | `failure` | Failed attempt to delete a workflow via bulk delete. |

#### Type: access

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `saved_object_get` | `success` | User has accessed a saved object. |
| | `failure` | User is not authorized to access a saved object. |
| `saved_object_resolve` | `success` | User has accessed a saved object. |
| | `failure` | User is not authorized to access a saved object. |
| `saved_object_find` | `success` | User has accessed a saved object as part of a search operation. |
| | `failure` | User is not authorized to search for saved objects. |
| `connector_get` | `success` | User has accessed a connector. |
| | `failure` | User is not authorized to access a connector. |
| `connector_find` | `success` | User has accessed a connector as part of a search operation. |
| | `failure` | User is not authorized to search for connectors. |
| `connector_execute` | `success` | User has executed a spec-based connector. `kibana.connector.spec_version` records the `major.minor.patch` version that ran. Other connector types do not emit this event. |
| | `failure` | Failed attempt to execute a connector. |
| `rule_get` | `success` | User has accessed a rule. |
| | `failure` | User is not authorized to access a rule. |
| `rule_get_execution_log` | `success` | User has accessed execution log for a rule. |
| | `failure` | User is not authorized to access execution log for a rule. |
| `rule_find` | `success` | User has accessed a rule as part of a search operation. |
| | `failure` | User is not authorized to search for rules. |
| `rule_schedule_backfill` | `success` | User has accessed a rule as part of a backfill schedule operation. |
| | `failure` | User is not authorized to access rule for backfill scheduling. |
| `ad_hoc_run_get` | `success` | User has accessed an ad hoc run. |
| | `failure` | User is not authorized to access ad hoc run. |
| `ad_hoc_run_find` | `success` | User has accessed an ad hoc run as part of a search operation. |
| | `failure` | User is not authorized to search for ad hoc runs. |
| `space_get` | `success` | User has accessed a space. |
| | `failure` | User is not authorized to access a space. |
| `space_find` | `success` | User has accessed a space as part of a search operation. |
| | `failure` | User is not authorized to search for spaces. |
| `alert_get` | `success` | User has accessed an alert. |
| | `failure` | User is not authorized to access an alert. |
| `alert_find` | `success` | User has accessed an alert as part of a search operation. |
| | `failure` | User is not authorized to access alerts. |
| `case_get` | `success` | User has accessed a case. |
| | `failure` | User is not authorized to access a case. |
| `case_bulk_get` | `success` | User has accessed multiple cases. |
| | `failure` | User is not authorized to access multiple cases. |
| `case_resolve` | `success` | User has accessed a case. |
| | `failure` | User is not authorized to access a case. |
| `case_find` | `success` | User has accessed a case as part of a search operation. |
| | `failure` | User is not authorized to search for cases. |
| `case_ids_by_alert_id_get` | `success` | User has accessed cases. |
| | `failure` | User is not authorized to access cases. |
| `case_get_metrics` | `success` | User has accessed metrics for a case. |
| | `failure` | User is not authorized to access metrics for a case. |
| `cases_get_metrics` | `success` | User has accessed metrics for cases. |
| | `failure` | User is not authorized to access metrics for cases. |
| `case_configuration_find` | `success` | User has accessed a case configuration as part of a search operation. |
| | `failure` | User is not authorized to search for case configurations. |
| `case_comment_get_metrics` | `success` | User has accessed metrics for case comments. |
| | `failure` | User is not authorized to access metrics for case comments. |
| `case_comment_alerts_attach_to_case` | `success` | User has accessed case alerts. |
| | `failure` | User is not authorized to access case alerts. |
| `case_comment_get` | `success` | User has accessed a case comment. |
| | `failure` | User is not authorized to access a case comment. |
| `case_comment_bulk_get` | `success` | User has accessed multiple case comments. |
| | `failure` | User is not authorized to access multiple case comments. |
| `case_comment_get_all` | `success` | User has accessed case comments. |
| | `failure` | User is not authorized to access case comments. |
| `case_comment_find` | `success` | User has accessed a case comment as part of a search operation. |
| | `failure` | User is not authorized to search for case comments. |
| `case_categories_get` | `success` | User has accessed a case. |
| | `failure` | User is not authorized to access a case. |
| `case_tags_get` | `success` | User has accessed a case. |
| | `failure` | User is not authorized to access a case. |
| `case_reporters_get` | `success` | User has accessed a case. |
| | `failure` | User is not authorized to access a case. |
| `case_find_statuses` | `success` | User has accessed a case as part of a search operation. |
| | `failure` | User is not authorized to search for cases. |
| `case_user_actions_get` | `success` | User has accessed the user activity of a case. |
| | `failure` | User is not authorized to access the user activity of a case. |
| `case_user_actions_find` | `success` | User has accessed the user activity of a case as part of a search operation. |
| | `failure` | User is not authorized to access the user activity of a case. |
| `case_user_action_get_metrics` | `success` | User has accessed metrics for the user activity of a case. |
| | `failure` | User is not authorized to access metrics for the user activity of a case. |
| `case_user_action_get_users` | `success` | User has accessed the users associated with a case. |
| | `failure` | User is not authorized to access the users associated with a case. |
| `case_connectors_get` | `success` | User has accessed the connectors of a case. |
| | `failure` | User is not authorized to access the connectors of a case. |
| `ml_infer_trained_model` | `success` | Inferring using trained model. |
| | `failure` | Failed to infer using trained model. |
| `workflow_get` {applies_to}`stack: preview 9.4+` | `success` | User has accessed a workflow [id=x]. |
| | `failure` | Failed attempt to read a workflow [id=x]. |
| `workflow_mget` {applies_to}`stack: preview 9.4+` | `success` | User has requested workflows by id. The message includes the requested and returned counts. |
| | `failure` | Failed attempt to read workflows by id. |
| `workflow_export` {applies_to}`stack: preview 9.4+` | `success` | User has exported a workflow [id=x]. One event is written per workflow. |
| | `failure` | Failed attempt to export workflows. |

::::{note}
Workflow events (`workflow_*`) are logged after the operation finishes, with `event.outcome` of `success` or `failure`. When no user request is available (for example a human-in-the-loop wait, timeout, or system cancel), the message actor is `System`. Managed workflows append `[managed=true]` to the message, plus `originalWorkflowId`, `ownerPlugin`, `space`, and `reason` when those values are present.
::::

### Category: iam
#### Type: creation

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `service_account_create` {applies_to}`{stack: ga 9.6+, serverless: ga}` | `success` | User has created service account [id=x, name=y]. Logged after the account exists, so the event carries the id the backend assigned. |
| | `failure` | Failed attempt to create service account [name=y]: the user is not authorized. The name is omitted when it did not pass validation. |
| | `unknown` | Failed attempt to create service account [id=x, name=y], which might have been left behind. The create failed after writing to {{es}} and {{kib}} could not confirm that it removed the partially created account. Refer to the {{kib}} server logs. |

#### Type: change

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `service_account_workload_bind` {applies_to}`{stack: ga 9.6+, serverless: ga}` | `unknown` | User is binding service account [id=x] to workload [plugin/type/id]. Binding a workload that is already bound to a different account also writes a `service_account_workload_unbind` event for that account first. |
| | `failure` | Failed attempt to bind service account [id=x] to workload [plugin/type/id]: the user is not authorized. |
| `service_account_workload_unbind` {applies_to}`{stack: ga 9.6+, serverless: ga}` | `unknown` | User is unbinding service account [id=x] from workload [plugin/type/id]. When the workload has no binding, or the stored binding failed integrity verification, the message drops `[id=x]` and `user.target` is omitted. |
| | `failure` | Failed attempt to unbind service account from workload [plugin/type/id]: the user is not authorized.<br>{applies_to}`{stack: ga 9.7+, serverless: ga}` The background cleanup task also logs this outcome when its delete returns an error. The event includes the reason, workload, space, service account, and error. A `failure` does not prove the binding remains: {{es}} can remove it before {{kib}} receives the error. If {{kib}} stops before it receives an outcome, there might be no event. Check the current binding before taking action. |
| | `success` | {applies_to}`{stack: ga 9.7+, serverless: ga}` The background cleanup task logs this outcome when {{kib}} confirms that it removed a stale binding. The message gives the reason. There is no acting user. `user.target.id` identifies the service account and `kibana.space_id` identifies the binding's space. |

#### Type: deletion

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `service_account_delete` {applies_to}`{stack: ga 9.6+, serverless: ga}` | `unknown` | User is deleting service account [id=x]. A forced delete, which skips the check for bound workloads and leaves their bindings behind, appends `[force=true]` to the message. |
| | `failure` | Failed attempt to delete service account [id=x]: the user is not authorized. A forced delete appends `[force=true]` to this message too. |

::::{note}
Following ECS, every event in this category has two values in `event.type`: the type it is listed under and `user`, for example `[user, creation]`. An `ignore_filters` rule that matches on `types` has to list both.

Across the `service_account_create`, `service_account_workload_bind`, `service_account_workload_unbind`, and `service_account_delete` events, `failure` means the user was not authorized, except for the unbind events of the stale binding cleanup. Other errors, such as a missing license or encryption key or an invalid request, leave no event. Binding and delete events follow the convention for writes: `unknown` is logged once the user is authorized and before the write, so it records the attempt, not the result. It is also written when an unbind matches no binding or a delete names no account, and a write that later fails or is refused leaves no further event. Refer to the {{kib}} server logs for write errors. A delete refused because workloads are still bound to the account leaves no event. `service_account_create` is logged after the operation instead, because the backend assigns the id.

The cleanup task logs one event for the response to its delete, either `success` or `failure`. It logs no event for a dry run, a binding it cannot verify, a binding that changed before deletion, or one already gone. An absent event does not prove the binding remains. Refer to [Service account settings](/reference/configuration-reference/security-settings.md#service-account-settings) for cleanup reasons and preview instructions.
::::

### Category: web

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `http_request` | `unknown` | User is making an HTTP request. |

### Category: api

#### Type: access

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `agent_builder_mcp_tool_call` {applies_to}`{stack: ga 9.7+, serverless: ga}` | `success` | User has called tool [id=x] through the MCP server. |
| | `failure` | Failed attempt to call tool [id=x] through the MCP server. The tool returned only errors or threw, its arguments were rejected, the request was rejected before it reached the tool, or the MCP server does not expose a tool with that name. In the last case the message reads "a tool" and the event has no `gen_ai.tool.name`. `error.code` is `tool_error`; the reason of the failure is not logged, as it can quote the arguments of the call. |
| | `unknown` | User is calling tool [id=x] through the MCP server. The client closed the request before the result of the call was known, so the tool may have finished, failed, or still be running. |

::::{note}
An `agent_builder_mcp_tool_call` event is logged once for each `tools/call` request that the Agent Builder MCP server receives, after the call ends. It records which tool was called, by whom, from which client and for how long, and never the arguments or the result of the call. Other MCP requests, such as `initialize` and `tools/list`, leave no such event.

{{kib}} does not know whether a tool reads or writes data, so `event.type` is `access` for every tool, and the event is logged after the call instead of before it. A call that is interrupted because {{kib}} stops leaves no event.
::::

### Category: process and file

```{applies_to}
stack: unavailable
serverless: preview
```

#### Types: start, access, creation and change

| **Action** | **Outcome** | **Description** |
| --- | --- | --- |
| `sandbox_rpc` | `success` | Sandbox RPC [method] finished with gRPC status OK. Logged once for each call a plugin makes to the sandbox, after it finishes. `event.category` is `process` for `RunCommand` and `file` for the file calls. `event.type` is `start` for `RunCommand`, `access` for `ReadFiles` and `StatFiles`, `creation` for `Mkdirs`, and both `creation` and `change` for `WriteFiles`, which creates a file or overwrites one. Refer to [Trace a sandbox call](#sandbox-rpc-details). |
| | `failure` | Sandbox RPC [method] finished with gRPC status [status], for example `UNAVAILABLE`. A call that fails without reaching the sandbox, such as a refused connection, is also logged. |

#### Trace a sandbox call [sandbox-rpc-details]

A `sandbox_rpc` event describes one call from a plugin to the sandbox, not the command or file operation inside it. It records no command, environment variable value, file path or file content.

* **Who issued the call:** `kibana.sandbox_caller` names the plugin, the kind of caller (a tool, a workflow step, or the findings recorder), its ID, and the run it belongs to. Whether the event names who is behind the call depends on the request the caller holds: a request from a signed-in user names that user. A tool call usually runs in an Agent Builder execution on Task Manager, and a workflow step runs with a fake request. A fake request carries no authentication state and no socket, so the event names a service account in `user.id` and `user.name` only when the request is registered as one. Otherwise `user.*` is left out and `client` is empty, as it is for a workflow that runs as a user or a workflow without such a request. Either way the event carries `kibana.space_id`, and the tool call or workflow run in `kibana.sandbox_caller.execution_id`.
* **Find the same call elsewhere:** The proxy's request ID is in `sandbox.proxy_request_id` — not in `http.request.id`, which carries {{kib}}'s own request ID — and the sandbox service logs it under the same name. `sandbox.conversation_id` identifies the conversation in the same way on both sides.


## Audit schema [xpack-security-ecs-audit-schema]

Audit logs are written in JSON using the [Elastic Common Schema (ECS)](ecs://reference/index.md) specification.

{applies_to}`serverless: preview` In {{serverless-full}}, {{kib}} audit logs delivered through [audit trail log delivery](docs-content://deploy-manage/monitor/log-delivery/audit-trail.md) use OpenTelemetry field names. Refer to [Serverless OpenTelemetry field names](#serverless-otel-field-names) for more information.

### Base fields

| **Field** | **Description** |
| --- | --- |
| `@timestamp` | Time when the event was generated.<br>Example: `2016-05-23T08:05:34.853Z` |
| `message` | Human readable description of the event. |

### Event fields

| **Field** | **Description** |
| --- | --- |
| `event.action` | The action captured by the event.<br>Refer to [Audit events](./kibana-audit-events.md#xpack-security-ecs-audit-logging) for a table of possible actions. |
| `event.category` | High level category associated with the event.<br>This field is closely related to `event.type`, which is used as a subcategory.<br>Possible values:`database`,`web`,`authentication`,`iam`,`api`,`process`,`file`.<br>{applies_to}`stack: ga 9.7+` `api` is only used by `agent_builder_mcp_tool_call` events.<br>{applies_to}`stack: unavailable` {applies_to}`serverless: preview` `process` and `file` are only used by `sandbox_rpc` events. |
| `event.type` | Subcategory associated with the event.<br>This field can be used along with the `event.category` field to enable filtering events down to a level appropriate for single visualization.<br>Possible values:`creation`,`access`,`change`,`deletion`,`start`,`user` |
| `event.outcome` | Denotes whether the event represents a success or failure:<br><br>* Any actions that the user is not authorized to perform are logged with outcome:  `failure`<br>* Authorized read operations are only logged after successfully fetching the data from {{es}} with outcome: `success`<br>* Authorized create, update, or delete operations are logged before attempting the operation in {{es}} with outcome: `unknown`, unless the event's own description says otherwise (for example `service_account_create` is logged after the operation)<br><br>Possible values: `success`, `failure`, `unknown`<br> |
| `event.duration` {applies_to}`stack: ga 9.7+` | Duration of the operation the event describes, in nanoseconds. Recorded on `agent_builder_mcp_tool_call` events, where {{kib}} measures it from receiving the request to answering it.<br>{applies_to}`stack: unavailable` {applies_to}`serverless: preview` Also recorded on `sandbox_rpc` events, where {{kib}} measures it from issuing the call to its result. |

### User fields

| **Field** | **Description** |
| --- | --- |
| `user.id` | Unique identifier of the user across sessions (See [user profiles](docs-content://deploy-manage/users-roles/cluster-or-deployment-auth/user-profiles.md)).<br>For a service account, the account id. |
| `user.name` | Login name of the user.<br>Example: `jdoe`<br>For a service account, the account ID. |
| `user.email` | Email address of the user at the time of the event, when provided by the identity source. |
| `user.full_name` | Full name of the user at the time of the event, when provided by the identity source. |
| `user.roles[]` | Set of user roles at the time of the event.<br>Example: `[kibana_admin, reporting_user]` |
| `user.target.id` | ID of the service account the event targets.<br>Example: `kibana/nightshift-relay` |
| `user.target.name` | Name of the service account the event targets.<br>Example: `nightshift-relay` |


### Kibana fields

| **Field** | **Description** |
| --- | --- |
| `kibana.space_id` | ID of the space associated with the event.<br>Example: `default` |
| `kibana.session_id` | ID of the user session associated with the event.<br>Each login attempt results in a unique session id. |
| `kibana.saved_object.type` | Type of saved object associated with the event.<br>Example: `dashboard` |
| `kibana.saved_object.id` | ID of the saved object associated with the event. |
| `kibana.connector.spec_version` | `major.minor.patch` definition version of the spec-based connector that ran, as resolved from the connector's `major.minor` pin.<br>Example: `1.5.1` |
| `kibana.workload.plugin_id` | ID of the plugin that owns the workload a service account is bound to, or is executing for, as part of the event.<br>Example: `workflowsManagement` |
| `kibana.workload.type` | Type of the workload.<br>Example: `workflow` |
| `kibana.workload.id` | ID of the workload. |
| `kibana.workload.execution_id` | ID of the run of the workload, when the plugin executing it supplied one. Recorded on `service_account_assume` events and in their message as `[executionId=…]`. |
| `kibana.sandbox_caller.plugin_id` {applies_to}`stack: unavailable` {applies_to}`serverless: preview` | ID of the plugin that issued the sandbox RPC.<br>Example: `nightshiftInvestigations` |
| `kibana.sandbox_caller.type` {applies_to}`stack: unavailable` {applies_to}`serverless: preview` | Type of the caller that issued the sandbox RPC.<br>Example: `tool`, `workflow_step` or `findings_recorder` |
| `kibana.sandbox_caller.id` {applies_to}`stack: unavailable` {applies_to}`serverless: preview` | ID of the caller: the tool ID for a `tool`, the step type for a `workflow_step`. |
| `kibana.sandbox_caller.execution_id` {applies_to}`stack: unavailable` {applies_to}`serverless: preview` | ID of the run of the caller, when it has one: the tool call ID for a `tool`, the workflow run ID for a `workflow_step`. |
| `kibana.authentication_provider` | Name of the authentication provider associated with the event.<br>Example: `my-saml-provider` |
| `kibana.authentication_type` | Type of the authentication provider associated with the event.<br>Example: `saml` |
| `kibana.authentication_realm` | Name of the Elasticsearch realm that has authenticated the user.<br>Example: `native` |
| `kibana.lookup_realm` | Name of the Elasticsearch realm where the user details were retrieved from.<br>Example: `native` |
| `kibana.add_to_spaces[]` | Set of space IDs that a saved object is being shared to as part of the event.<br>Example: `[default, marketing]` |
| `kibana.delete_from_spaces[]` | Set of space IDs that a saved object is being removed from as part of the event.<br>Example: `[marketing]` |

### Sandbox fields

```{applies_to}
stack: unavailable
serverless: preview
```

| **Field** | **Description** |
| --- | --- |
| `sandbox.conversation_id` | ID of the conversation a sandbox call belongs to, as {{kib}} sends it to the sandbox: `<space>__<conversation>`. Recorded on `sandbox_rpc` events. |
| `sandbox.proxy_request_id` | Request ID the proxy in front of the sandbox assigned to the call. The sandbox service logs it under the same name, so one search finds both sides of a call. Omitted when no response arrived. |
| `rpc.method` | Fully qualified name of the sandbox gRPC method that was called. Follows the [OpenTelemetry RPC semantic conventions](https://opentelemetry.io/docs/specs/semconv/rpc/rpc-spans/).<br>Example: `sandbox.SandboxService/RunCommand` |
| `rpc.status_code` | gRPC status name the call finished with.<br>Example: `OK`, `UNAVAILABLE` |
| `labels.step_id` | ID of the workflow step that issued the call, within its workflow. Recorded on `sandbox_rpc` events of workflow steps. |

### MCP fields

```{applies_to}
stack: ga 9.7+
```

Recorded on `agent_builder_mcp_tool_call` events.

| **Field** | **Description** |
| --- | --- |
| `mcp.method.name` | MCP method of the request. Follows the [OpenTelemetry MCP semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/mcp.md).<br>Example: `tools/call` |
| `gen_ai.tool.name` | ID of the Agent Builder tool that was called. Omitted when the MCP server does not expose a tool with the requested name.<br>Example: `platform.core.search` |
| `user_agent.original` | `User-Agent` header that the MCP client sent, when it sent one. |

### Error fields

| **Field** | **Description** |
| --- | --- |
| `error.code` | Error code describing the error. |
| `error.message` | Error message. |


### HTTP and URL fields

| **Field** | **Description** |
| --- | --- |
| `client.ip` | Client IP address. |
| `http.request.method` | HTTP request method.<br>Example: `get`, `post`, `put`, `delete` |
| `http.request.headers.x-forwarded-for` | `X-Forwarded-For` request header used to identify the originating client IP address when connecting through proxy servers.<br>Example: `161.66.20.177, 236.198.214.101` |
| `url.domain` | Domain of the URL.<br>Example: `www.elastic.co` |
| `url.path` | Path of the request.<br>Example: `/search` |
| `url.port` | Port of the request.<br>Example: `443` |
| `url.query` | The query field describes the query string of the request.<br>Example: `q=elasticsearch` |
| `url.scheme` | Scheme of the request.<br>Example: `https` |


### Tracing fields

| **Field** | **Description** |
| --- | --- |
| `trace.id` | Unique identifier allowing events of the same transaction from {{kib}} and {{es}} to be correlated. For a workload that runs as a service account, the events of one run share it. In {{serverless-full}}, this field is delivered as `http.request.id`. Refer to [Trace what a workload did as a service account](#service-account-assume-details). |

### Serverless OpenTelemetry field names [serverless-otel-field-names]

```{applies_to}
serverless: preview
```

In {{serverless-full}}, {{kib}} audit logs are delivered through [audit trail log delivery](docs-content://deploy-manage/monitor/log-delivery/audit-trail.md) and use the following OpenTelemetry field names instead of the ECS fields in the [audit schema](#xpack-security-ecs-audit-schema). This mapping is specific to {{serverless-full}}. On self-managed and {{ech}} deployments, the `otel` appender ships the ECS audit schema fields unchanged.

| **Audit schema field** | **OpenTelemetry field** |
| --- | --- |
| `trace.id` | `http.request.id` |
| `kibana.space_id` | `kibana.space.id` |
| `kibana.session_id` | `kibana.session.id` |
| `kibana.authentication_type` | `authentication.type` |
| `kibana.authentication_realm` | `user.domain` |
| `http.request.headers.x-forwarded-for` | `network.forwarded_ip` |
| `client.ip` | `source.address` and `source.ip` |
| `url.scheme`, `url.domain`, and `url.path` | Omitted. `url.original` is added when all three are non-empty strings. |
| `url.port` | Omitted |
| `url.query` | Omitted |
| `kibana.authentication_provider` | Omitted |
| `kibana.lookup_realm` | Omitted |

`url.original` is written when `url.scheme`, `url.domain`, and `url.path` are all non-empty strings. The value is `scheme://domain/path`, as in `https://www.elastic.co/search`. `url.scheme`, `url.domain`, `url.path`, `url.port`, and `url.query` are removed from the log record.

`http.request.method` uses uppercase values, such as `GET`, `POST`, `PUT`, and `DELETE`.

`user.id` is the user's login name, the same value as `user.name`. When the event has no login name, the log record omits `user.id`.

`user.domain` is the name of the {{es}} realm that authenticated the user. It is present on successful `user_login` events and on events logged for authenticated requests. Events that do not carry the realm, such as `user_logout` and `session_cleanup`, omit it even when `user.name` is set.

When the event has no `event.type`, the log record sets `event.type` to `["access"]`. When the event has no `log.type`, the log record sets `log.type` to `audit`.

The log resource includes only `service.name`, set to `serverless-kibana`, and `service.type`, set to `kibana`, so detected attributes such as `host.name` stay off the resource. `project.id` is written on each log record rather than on the resource. `service.version` is removed from the log record.
