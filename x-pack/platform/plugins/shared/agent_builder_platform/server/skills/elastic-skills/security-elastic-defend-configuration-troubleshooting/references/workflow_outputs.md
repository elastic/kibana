# Workflow outputs

Details of the diagnose output and the execute_workflow error sentences.

## Diagnose output

The output is one diagnosis object:

| Field              | Content                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `target`           | the resolved host record, or `null`                                                                              |
| `candidates`       | candidate host records, when the name matched more than one host                                                 |
| `truncation`       | `total`, `returned`, `truncated` — set when the candidate list was cut                                           |
| `agent`            | the Fleet agent state: `status`, `last_checkin`, and the agent `components` with their units, status and message |
| `policy_response`  | the newest policy response: `Endpoint.policy.applied.status` and `actions[]` with `name`, `status`, `message`    |
| `health`           | `state` (`policy_failure`, `non_policy_failure`, `undetermined`, `healthy`) and `reasons`                        |
| `package_status`   | `package` with `installationInfo.version` and `latestVersion`, `stale`, and `configurations`                     |
| `inventory_counts` | `fleet_agent_count`, `united_metadata_count`, `current_metadata_count`                                           |
| `caveats`          | caveat tokens, see the caveat sentences in [caveats.md](caveats.md)                                              |

The target and candidate records carry `agent_id`, `endpoint_id`, `host_status`, `last_checkin`, `metadata` (with
`host.hostname` and `Endpoint.policy.applied.id`, `.name` and `.status`), and `fleet_agent` (with `status`,
`last_checkin` and `local_metadata.host.hostname`). A record without `metadata` is Fleet-only: the host is enrolled in
Fleet but has no endpoint metadata unless `caveats` includes `unavailable:host_state`, when metadata is unknown.

## execute_workflow errors

Match the error text, print the sentence, then stop. Never retry with inline YAML or `execute_api`.

| Error text                                                                                   | Sentence, then stop                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Workflow with id "…" not found.`                                                            | Automatic Troubleshooting workflows are not installed in this deployment.                                                                                                                                                                              |
| `Unauthorized to execute workflow. The 'workflowsManagement' execute privilege is required.` | Your role cannot run workflows, which Automatic Troubleshooting needs. Ask an administrator for the Workflows execute privilege.                                                                                                                       |
| `Workflow '…' is disabled and cannot be executed.`                                           | The Automatic Troubleshooting workflow is disabled in this deployment. An administrator can enable it in Workflows.                                                                                                                                    |
| The execution is not found after the wait (timeout).                                         | The diagnosis did not finish in time. Try again in a moment.                                                                                                                                                                                           |
| Execution ends with status `failed`, `timed_out` or `cancelled`.                             | With the execution state's `error_message`: "The Automatic Troubleshooting workflow failed: {error_message}. I cannot finish this check." Without it: "The Automatic Troubleshooting workflow ended with status {status}. I cannot finish this check." |
