# Endpoint artifacts

The artifact type map, symptom-to-list mapping, rendering rules, Custom YARA signature rules, and the interim list, show
and deployment check.

## Type map

| Artifact type             | `list_id`                            |
| ------------------------- | ------------------------------------ |
| Endpoint exceptions       | `endpoint_list`                      |
| Trusted applications      | `endpoint_trusted_apps`              |
| Trusted devices           | `endpoint_trusted_devices`           |
| Event filters             | `endpoint_event_filters`             |
| Host isolation exceptions | `endpoint_host_isolation_exceptions` |
| Blocklist                 | `endpoint_blocklists`                |
| Custom YARA signatures    | `endpoint_custom_yara_signatures`    |

## Symptom types

When a symptom names no artifact type, search these lists:

| Symptom                                                                        | `list_id` values                               |
| ------------------------------------------------------------------------------ | ---------------------------------------------- |
| Still alerting, or a false positive                                            | `endpoint_list`, `endpoint_trusted_apps`       |
| Allowed or blocked when it should not be                                       | `endpoint_blocklists`, `endpoint_trusted_apps` |
| Events missing                                                                 | `endpoint_event_filters`                       |
| An isolated host cannot reach a destination                                    | `endpoint_host_isolation_exceptions`           |
| Device access                                                                  | `endpoint_trusted_devices`                     |
| A custom YARA signature does not match or alert, or a YARA alert is unexpected | `endpoint_custom_yara_signatures`              |
| Unclear                                                                        | All seven, with `limit: 5`                     |

## Rendered fields

Render an item from the projected `summaries` only, and only these fields: the name, the OS, the scope, and the entries
summary; include the disabled state when answering a state question. The scope reads `policy_scope`: say "global" when
`policy_scope.kind` is `all`; say "not assigned to any policy" when it is `unassigned`; otherwise list the
`policy_scope.policy_ids`, followed by "and {policy_scope.policy_ids_total - policy_ids.length} more" when
`policy_scope.policy_ids_total` is present — the find output has no policy names.

## Unauthorized lists

When the find output has `unauthorized: true`, print "I cannot read the {type} list, because your role does not have
access to endpoint artifacts." (with the artifact type) and do not say that the list is empty. For Custom YARA
signatures, use the sentence in [Custom YARA signatures](#custom-yara-signatures) instead.

## Custom YARA signatures

Follow the artifact-symptom route with `list_id: endpoint_custom_yara_signatures`. Name the Custom YARA signatures tab
of the Artifacts page instead of a menu path when directing users there, because navigation menus differ by deployment.

- Use exact `name` matches, never rule-text hits; `name_truncated` cannot prove absence. If absent from the
  host-policy-filtered result, find by name without `policy_id`. Judge assignment from the exact match's `policy_scope`,
  not filtered absence: `kind: all` means global, not wrong assignment; `kind: unassigned` gets the advice below. For
  `kind: policies`, the host's policy in `policy_ids` means assigned; otherwise, absent `policy_ids_total` means wrong
  assignment; present means cannot tell — ask the user to check assignment in the Artifacts page's Custom YARA
  signatures tab. If confirmed missing, say it does not exist in this space (wrong name, deleted or in another space)
  and point to the Custom YARA signatures tab of the Artifacts page. Never diagnose, recommend fixes for, or list
  details of another signature after that.
- `disabled: true` means the signature is not packed and never runs; recommend enabling it. For
  `policy_scope.kind: unassigned`, recommend assigning it to the affected hosts' policy or making it global.
- In the host alert search, request `rule.custom_yara_signature.entry_id`, `rule.custom_yara_signature.entry_name` and
  `rule.custom_yara_signature.rule_identifier`. Match `entry_id` to summary `id`, never `item_id`. `entry_name` is the
  packed-time name: do not use it to find the signature. If no summary from the symptom find matches `entry_id`, find on
  the YARA list with `saved_object_ids: [entry_id]` and no other filters, to read its current name, scope and state. An
  ID in `not_found_ids` may have been deleted or is not visible in this space. Missing alert fields prove nothing.
- Treat `entries_summary` as a preview; ask for full-rule review in the Artifacts page's Custom YARA signatures tab.
- Packing validation may skip enabled, assigned signatures; only Kibana server logs show this. Ask the user to confirm
  `memory_protection.custom_yara_signatures` in the policy: it cannot be read. Knowledge has no YARA-specific content.
- For `unauthorized: true`, replace the fixed unauthorized sentence with "I cannot read the Custom YARA signatures list,
  because your role, license or add-on does not allow it." Do not call the list empty.

## Until the Endpoint artifacts skill ships

For list or show requests of a named artifact type, or questions about a named artifact's scope, OS, state or entries,
with no symptom, run find-artifacts only with that type's `list_id` and the artifact name as `search` when named. This
includes Custom YARA signatures; apply [Custom YARA signatures](#custom-yara-signatures) to their results. For "did
Custom YARA signatures reach a host", without a named host ask which host and run no workflow. Otherwise, diagnose it;
apply the unresolved-target guard and candidate selection, then read
`policy_response.Endpoint.policy.applied.artifacts.user.identifiers`; match names by the prefix `endpoint-yararules-`,
never build an OS suffix from host metadata. Below, `identifiers` and `identifiers_total` are fields of that `user`.

- A matching name means the YARA artifact is applied, not that a given signature is inside it.
- With `identifiers` but no `identifiers_total` or match, it is not applied in the latest policy response; an Endpoint
  version without YARA support can also cause this.
- `identifiers` not reported, or `identifiers_total` present with no matching name, means cannot tell, not not applied.
- Report a non-success `download_user_artifacts` action as the delivery failure.
