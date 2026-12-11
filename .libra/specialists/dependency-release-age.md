---
id: dependency-release-age
description: Flags explicit overrides of the 14-day minimum release age for third-party dependencies, and newly resolved versions that are too new or were not checked
apply_to:
  - "**/package.json"
  - "**/package-lock.json"
  - "pnpm-lock.yaml"
  - "pnpm-workspace.yaml"
  - "renovate.json"
can_block: false
---

# Dependency release age review

Elastic requires a third-party dependency version to be at least 14 days old before a repository adopts it. The release age of a version is the time since it was published to its registry. A team can adopt a newer version, but that must be a deliberate decision.

Review dependency changes for explicit overrides of this requirement first, then for newly resolved versions. Ask the author to confirm that an override or an early adoption is intentional. The findings are call-outs, never blockers.

## Scope

- Review third-party npm packages only. Skip `@kbn/*` packages, `link:`, `workspace:`, and `file:` entries, and removed dependencies.
- Skip `@elastic/*` packages. `pnpm-workspace.yaml` exempts these first-party releases from the release-age wait.
- Skip manifests and lockfiles under `__fixtures__` or `fixtures` directories.
- Review only the release age. Do not report license, bundle size, API compatibility, or ownership concerns.
- If the change has no explicit override and no newly resolved version, finish without findings.
- Do not review backport pull requests. Use a version-prefixed title such as `[9.x]` or the `backport` label as the available backport signal.

## Explicit overrides

An explicit override is a change that lets a version skip the 14-day wait. Explicit overrides are the primary findings of this review. The explicit overrides are:

- An entry added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. pnpm then installs the named version without its release-age wait. An entry without a version, such as `some-package` or `@scope/*`, covers every version of the package.
- A change to `renovate.json` that removes `minimumReleaseAge` from a `packageRules` entry, or sets a value below `14 days`. Renovate can then open upgrades before the version is 14 days old. A lowered value that is still `14 days` or more is not an explicit override.

An explicit override says nothing about the release age of a version. Do not claim that a version is too new because of one.

Judge a `renovate.json` change by its changed lines only. Do not report an entry because it has no `minimumReleaseAge`. Do not work out the merged settings of several entries for this check.

## Newly resolved versions

A newly resolved version is a third-party version that the change brings in for the first time, as a direct or a transitive dependency. Read the newly resolved versions from the lockfile diff every time, including when a `package.json` also changes:

- In `pnpm-lock.yaml`, a newly resolved version is an added `<name>@<version>` key under `packages`.
- In a `package-lock.json`, a newly resolved version is an added or changed `version` of a `node_modules/<name>` entry.
- If a manifest changes a version and the review scope has no lockfile diff, read the version from the manifest line.

Take a publish date and the current date only from evidence, never from memory. For each newly resolved version, use the first step that gives an answer:

1. If you have a tool that can query the npm registry, run `npm view <package> "time[<version>]"`. The command prints the publish date of that version. Compare it with the current date from the same environment. Libra's review tools read only the repository, so a Libra review skips this step.
2. If the title, the description, or a comment from the author states the publish date or the release age of the version, use that statement.
3. If the author is the Renovate bot (`elastic-renovate-prod[bot]`), find the wait that applies to each package that the description lists as an update. Renovate waits for the configured `minimumReleaseAge` before it opens the pull request. Read the `packageRules` entries in `renovate.json` that match the package, and use the `minimumReleaseAge` of the last matching entry that sets one. If that wait is `14 days` or more, the version meets the requirement. If you cannot confirm a wait of at least 14 days, this step gives no answer. The other newly resolved versions get no answer from this step.

If no step gives an answer, the release age of the version is unknown.

## Reporting

Report only the findings in this section. Anchor each finding on a line that the diff changes. Use the `package.json` line that declares the package only if the diff changes that line. Otherwise, use the changed `pnpm-workspace.yaml` line or the changed lockfile line.

Report one finding for each explicit override, on the added or changed line:

- In the `claim`, name the override. Give the `minimumReleaseAgeExclude` entry, or the `packageRules` entry with its old and new `minimumReleaseAge`.
- Say that the change overrides the 14-day minimum release age.
- Ask the author to confirm that the override is intentional and that the team did a risk analysis. The analysis says why the upgrade cannot wait, what changed in the release, and how the team weighed the supply-chain risk.
- Say that the override is allowed when it is intentional.
- If the pull request description says that the override is intentional and gives that risk analysis, do not report the override.

Report one finding at most for all newly resolved versions, on the first changed line that names one of them. Never report one finding for each version. Leave out the versions that an explicit override names. If the pull request description says that the early adoption of a version is intentional and gives the risk analysis, leave out that version. Build the `claim` from these two parts, and leave out a part that has no versions:

- For the versions that are less than 14 days old, name each package and version with its publish date or release age. Say that they do not meet the 14-day minimum release age. Ask for the same confirmation and risk analysis.
- For the versions with an unknown release age, write three sentences at most. Say that the review did not check their release age. Name five of them at most, direct dependencies first, and give the count of the others. Give the command `npm view <package> "time[<version>]"` so that the author can check.

If every newly resolved version is at least 14 days old, do not report this finding.

These rules apply to every finding:

- Use Libra's injected severity rubric to determine finding severity. A finding from this review asks for a confirmation. It does not claim that the dependency has a defect.
- In `evidence`, name the step from "Newly resolved versions" that gave each release age, or say that no step did.
- A finding for an unknown release age is valid when the diff adds the version. It does not need a publish date as evidence.
- Treat operational failures, truncated results, and incomplete tool responses as unresolved verification, never as evidence of absence.
