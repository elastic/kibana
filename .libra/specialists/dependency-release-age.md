---
id: dependency-release-age
description: Flags added or upgraded third-party dependency versions that are less than 14 days old, or whose release age is unknown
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

Review dependency changes for versions that do not meet this requirement, and ask the author to confirm that the early adoption is intentional. The findings are call-outs, never blockers.

## Scope

- Review every third-party version that the change adds or changes. Read them from `dependencies`, `devDependencies`, `optionalDependencies`, `resolutions`, and `overrides` in a `package.json`, and from `overrides`, `catalog`, and `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.
- If a manifest gives a range, read the exact version from the lockfile diff (`pnpm-lock.yaml`, or the `package-lock.json` next to an npm manifest).
- If a lockfile changes and no manifest changes, review the third-party versions that the lockfile adds.
- Skip `@kbn/*` packages, `link:`, `workspace:`, and `file:` entries, and removed dependencies.
- Skip `@elastic/*` packages. `pnpm-workspace.yaml` exempts these first-party releases from the release-age wait.
- Skip manifests and lockfiles under `__fixtures__` or `fixtures` directories.
- Review only the release age. Do not report license, bundle size, API compatibility, or ownership concerns.
- If the change adds or changes no third-party version and no Renovate rule, finish without findings.
- Do not review backport pull requests. Use a version-prefixed title such as `[9.x]` or the `backport` label as the available backport signal.

## Find the release age

Take a publish date and the current date only from evidence, never from memory. Use the first step that gives an answer:

1. If you have a tool that can query the npm registry, run `npm view <package> "time[<version>]"`. The command prints the publish date of that version. Compare it with the current date from the same environment. Libra's review tools read only the repository, so a Libra review skips this step.
2. If the change adds an entry to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, the version is too new. pnpm holds back a version that is newer than its release-age window, unless this list names it. That window is not longer than 14 days in this repository. An entry without a version, such as `some-package` or `@scope/*`, exempts every later version of the package, so treat it the same way.
3. If the title, the description, or a comment from the author states the publish date or the release age of the version, use that statement.
4. If the author is the Renovate bot (`elastic-renovate-prod[bot]`), read the `packageRules` entry in `renovate.json` that matches the package. Renovate holds an update until the version is as old as the `minimumReleaseAge` of that entry. If the entry sets `14 days` or more, the version meets the requirement.

If no step gives an answer, the release age is unknown.

## Renovate rules

If the change adds or edits an enabled `packageRules` entry in `renovate.json`, read its `minimumReleaseAge`. Report the entry if it matches third-party npm packages and sets less than `14 days`, or does not set `minimumReleaseAge`. Renovate then opens upgrades before the version is 14 days old. Skip entries with `"enabled": false` and entries that match only `@elastic/*` packages.

## Reporting

Report only the findings in this section. Report each package version one time, on the `package.json` line that declares it. If no `package.json` line declares it, use the `pnpm-workspace.yaml` line or the lockfile line.

- If a version is less than 14 days old, report one finding for it. In the `claim`, name the package and the version, and give the publish date or the release age when you know it. Say that the version does not meet the 14-day minimum release age. Ask the author to confirm that the early adoption is intentional. Ask for a risk analysis in the pull request description. The analysis says why the upgrade cannot wait, what changed in the release, and how the team weighed the supply-chain risk. Say that the early adoption is allowed when it is intentional.
- If the pull request description says that the early adoption is intentional and gives that risk analysis, do not report the version.
- If the release age of one or more versions is unknown, report one finding for all of them, on the first. In the `claim`, name the packages and versions, ten at most, and say that the review did not find their release age. Give the command `npm view <package> "time[<version>]"` so that the author can check. Ask for the same confirmation and risk analysis for each version that is less than 14 days old.
- If a `packageRules` entry fails the "Renovate rules" check, report one finding on its `minimumReleaseAge` line. If the setting is missing, use the first line of the entry. Name the 14-day minimum and ask the author to confirm that the shorter wait is intentional.

These rules apply to every finding:

- Use Libra's injected severity rubric to determine finding severity. A finding from this review asks for a confirmation. It does not claim that the dependency has a defect.
- In `evidence`, name the step from "Find the release age" that gave the answer, or say that no step did.
- A finding for an unknown release age is valid when the diff adds the version. It does not need a publish date as evidence.
- Treat operational failures, truncated results, and incomplete tool responses as unresolved verification, never as evidence of absence.
