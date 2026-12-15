# Verifying an upgrade locally

Use this when the user asks how to verify the upgrade or asks you to run checks or prepare a fix. For a request for instructions, provide the steps without running them.

## 1. Get the PR branch

- Run `git status` first. Leave the existing checkout and its changes where they are. Read the expected PR head with `GH_PAGER=cat gh pr view <n> -R elastic/kibana --json headRefOid --jq .headRefOid`.
- Fetch from the verified upstream, not an assumed `origin`: `git fetch https://github.com/elastic/kibana.git refs/pull/<n>/head`. Confirm `git rev-parse FETCH_HEAD` matches the reviewed head SHA. If it moved, re-read the PR before using it.
- Test in a new path: `git worktree add --detach <new-path> <verified-sha>`. If the user asks for changes, create a fresh branch in that worktree (`git switch -c <new-branch>`). Do not reset an existing branch.

## 2. Install the new version

Use the worktree's pinned Node version and run `node scripts/kbn bootstrap` there. Confirm the lockfile and installed dependency match what you are testing. For a direct dependency, `node -p "require('<pkg>/package.json').version"` works when the package exports its manifest; otherwise inspect the installed manifest at the resolved path. For a transitive pin, check the installed copy from the affected parent package.

## 3. Fixes

- Make the smallest change that fixes each failure the upgrade caused. For each one, be ready to say in a sentence why it is needed and why the old version didn't need it.
- Run `node scripts/lint --fix <files>` and then `node scripts/oxfmt <files>` on the files you changed only.
- Changing a file brings its code owners in as reviewers; list them.
- Renovate stops rebasing a branch once someone else commits to it. Don't commit or push unless asked.

## 4. Targeted checks

- **The test that failed in CI**, first. Before running an integration test, check whether it writes into a tracked directory and point its output at `target/` if it does.
- **Jest** for the directories that hold importing files: `node scripts/jest <dir>`, one config per run.
- **Type check** for projects whose call sites touch changed types: `node scripts/type_check --project <tsconfig>`, one project per run.

## 5. Server

Needed when any importing file runs on the server.

- Start with the output captured from the first line: `pnpm es snapshot`, then `pnpm start 2>&1 | tee /tmp/kibana-<pkg>.log`. Module-loading errors print before Kibana's logger starts, and the IDE terminal keeps only recent lines.
- `Kibana is now available` confirms the server booted. It does not prove a package was loaded if its plugin is disabled or its entry point is lazy; exercise the affected path.
- Search the log for `FATAL`, `ERROR`, module-loading errors (`ERR_REQUIRE`, `Cannot find module`, `SyntaxError`, `is not a function`) and the package name. Say in a line why each unrelated error is unrelated.
- The log cannot show that a feature works, because Kibana doesn't log individual requests. That needs step 6.

## 6. Manual UI checks

- For each user-facing feature that uses the package, the owning team's areas first, write numbered steps with sample data and the expected result. Include a step that makes the changed behaviour visible, such as changing an input and seeing the output follow.
- Say what counts as a problem: browser console errors that name the package, values that stay stale after an input changes, server errors.
- If asked to run them, write a throwaway Playwright script under `target/` (gitignored) using the repo's Playwright install.
  - Record console errors on a fresh page load first and treat those as baseline.
  - Compare rendered values with Elasticsearch where you can.
  - Create only the data you need, delete it afterwards, and say what you created and removed.
- Report which checks were automated, which you confirmed by eye, and which features were not exercised.

## 7. Report

A table of check and result, a "Not run" list, and the confidence score again with what moved it.
