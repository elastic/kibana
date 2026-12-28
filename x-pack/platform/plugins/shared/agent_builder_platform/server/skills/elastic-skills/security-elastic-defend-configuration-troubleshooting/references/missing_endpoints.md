# Endpoints missing from the endpoint list

Never name a cause from a difference between counts: the counts cover different sets of hosts, so a difference alone
does not show why a host is missing. Report facts only.

## Counts

Report only the counts that are present — an unread count is absent and has its caveat — each with what it covers:

- `fleet_agent_count` — Elastic Defend agents with `active: true` (enrolled, not unenrolled), which includes agents
  whose status is inactive or uninstalled. It covers this space when Fleet space awareness is on, and every space when
  it is off.
- `united_metadata_count` — the hosts on this space's Endpoint list: active agents with both an agent document and
  endpoint metadata, without the placeholder agent ids.
- `current_metadata_count` — current endpoint metadata documents of the Elastic Defend agents, including unenrolled
  agents that the list excludes, in this space when Fleet space awareness is on, and in every space when it is off.

## Transforms

Report each `package_status.configurations.transforms[]` row with `failing: true`, with its `id`, `state` and `reason`,
stated as a fact that can stop hosts from reaching the list. For the row whose `id` starts with
`endpoint.metadata_united-default`, when present, also report `stats.documents_processed`; report `frequency`,
`sync.time.delay` and `settings.max_page_search_size` only when neither `unauthorized:package_configurations` nor
`unavailable:package_configurations` is present.

## Named host

- A resolved record with `metadata`: the host is on the Endpoint list. Say so and ask what the user sees.
- A Fleet-only record (no `metadata`): when `caveats` includes `unavailable:host_state`, say "{hostname} is in Fleet,
  but I could not read the Endpoint list, so I cannot tell whether it has endpoint metadata"; otherwise say "{hostname}
  is in Fleet but has no endpoint metadata on the Endpoint list"; either way with its `host_status` and `last_checkin`.
  When `fleet_agent.status` is `unenrolled`, also say that an unenrolled host is not shown on the list. When it is
  `uninstalled`, say that Fleet reports the Elastic Agent as uninstalled, and do not give that as the reason for the
  missing list entry — `host_status` cannot tell the two states apart.
- `target_not_found`: print the not-found caveat sentence.

With no named host, end by asking which host is missing, then diagnose it by the named-host routing row. Use the
knowledge-search results only as documentation of possible causes, never as a conclusion drawn from the counts.
