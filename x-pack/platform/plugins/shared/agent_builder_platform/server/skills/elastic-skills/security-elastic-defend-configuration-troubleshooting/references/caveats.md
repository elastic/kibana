# Caveats

The diagnosis carries caveat tokens. Print the sentence for each token that has one, exactly as written;
`target_ambiguous` has no sentence — the candidate list is the message.

## `target_not_found`

`{name}` is the value the lookup used: the `agent_id` input when one was given, else the `hostname` input. An agent id
does not get around space filtering, so the sentence does not suggest it:

```text
I could not find an Elastic Defend host that matches "{name}" in this space. Check the name, and check that the host is managed in this space.
```

## `host_unenrolled`

`{host}` is `target.metadata.host.hostname`, or `target.fleet_agent.local_metadata.host.hostname` for a Fleet-only
record, else `target.agent_id`. `{state}` is "uninstalled" when `target.fleet_agent.status` is `uninstalled`, else
"unenrolled from Fleet":

```text
The Elastic Agent on {host} is {state}, so the host no longer receives policy updates or sends health status.
```

## `unauthorized:<part>` and `unavailable:<part>`

Treat unavailable evidence as missing, not proof that the host does not exist.

`{part label}` and `{privilege}` come from the part table:

```text
I could not read {part label}, because your role does not have {privilege}.
I could not read {part label} because of an error, so this part of the diagnosis is missing.
```

When `target` is `null`, `candidates` is empty, and `caveats` includes `unavailable:host_enrollments`, replace the
generic `unavailable:host_enrollments` sentence with the following. Use `{name}` as defined for `target_not_found`; do
not infer whether an enrollment read failed or the name search reached its limit:

```text
I could not check every Fleet enrollment for "{name}", so I cannot tell whether this host exists in this space. Give its agent ID.
```

| Part                       | Part label                                         | Privilege                                                                                                                                                      |
| -------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host_state`               | the endpoint host details                          | Security read                                                                                                                                                  |
| `host_enrollments`         | the Fleet enrollment records of this host          | Fleet agents read                                                                                                                                              |
| `agent_components`         | the Elastic Agent component health                 | Fleet agents read                                                                                                                                              |
| `policy_response`          | the endpoint policy response                       | Security read                                                                                                                                                  |
| `package_freshness`        | the Elastic Defend integration version             | Security read or Fleet integrations read                                                                                                                       |
| `package_configurations`   | the current transform, index and pipeline settings | cluster monitor and read access to `metrics-endpoint.metadata*`                                                                                                |
| `package_default_settings` | the default transform settings of the integration  | Fleet integrations read                                                                                                                                        |
| `fleet_agent_count`        | the Fleet agent count                              | Fleet integrations read, or Elastic Defend policy management or artifact read                                                                                  |
| `united_metadata_count`    | the Endpoint list count                            | Security read                                                                                                                                                  |
| `current_metadata_count`   | the count of the current metadata index            | all of: Fleet integrations read, or Elastic Defend policy management or artifact read; Fleet agents read; read access to `metrics-endpoint.metadata_current_*` |
