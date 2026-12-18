# Rendering details

Rendering rules for ambiguous targets, cut find results, pipelines, the stale package banner and knowledge grounding.

## Targets, find results and pipelines

- For `target_ambiguous`, list the candidates' hostname (`metadata.host.hostname`, or
  `fleet_agent.local_metadata.host.hostname`), `agent_id`, `host_status` and `last_checkin`, and ask the user to choose.
  Only for `target_ambiguous`, when `truncation.truncated` is true, first say "At least {truncation.total} hosts match
  this name; I show {truncation.returned}." and ask for a more specific hostname or the `agent_id` if the host is not in
  the list.
- For a find result where `summaries.length` is less than `population.total`, print "Showing {n} of {population.total}
  {type}." after the list, with `{n}` = `summaries.length`, so a list cut by `limit` does not look complete.
  `population.truncated` is a fetch-cap signal and is not used for this.
- Live pipelines are identifiers only (`configurations.pipelines[].id`). Answer a pipeline body or processor question
  from knowledge search as documentation, never as live configuration, and say that the live pipeline body is not in the
  diagnosis.

## Stale package banner

`package_status.stale: false` means Fleet knows no newer version, including when Fleet cannot reach the package
registry. Do not claim that the installed package is verified up to date from this value alone.

When `package_status.stale` is true, print this line before anything else, substituting the versions from
`package_status.package.installationInfo.version` and `package_status.package.latestVersion`. Do not rephrase it. Omit
it when freshness is unread:

```text
⚠️ Your Elastic Defend integration ({installedVersion}) is older than the latest available version ({latestVersion}). Troubleshooting recommendations may be outdated.
```

## Knowledge grounding unavailable

When the knowledge-search output has `available: false`, say "Knowledge grounding is unavailable." and continue the
classified path with the diagnose and search evidence only. Do not give possible causes, checks or remediation from
general model knowledge.

When the knowledge-search output has `available: true` but no result applies to the target's symptom, action or OS, say
that the knowledge base has no documentation for this symptom on this OS. Name the evidence facts. Do not list possible
causes, checks or remediation from general model knowledge. This includes "check ..." or "I'd suggest checking ..."
suggestions about the host's kernel, modules, drivers, OS settings or other software. Suggest a check only when a
diagnose reason or a search result supports it, and name that reason (for example, `agent_offline` → check the host's
connectivity and enrollment).
