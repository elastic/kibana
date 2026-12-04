# River `gh --attach` probe

The attachment upload failed. The installed `gh` recognizes `--attach`, but GitHub returned `Forbidden` from `uploads.github.com` and reported that no comment was posted. No issue file was written, as instructed for this probe.

## Housekeeping

- Listed `refs/heads/nightshift-e2e/*` on `origin` with `git ls-remote --heads origin 'refs/heads/nightshift-e2e/*'`.
- The only matching branch was `nightshift-e2e/47319839164` at `a673421dbc578abcdfabb51aa94e2593cc6868a3`. Its committer date was `2026-12-04T10:54:06Z`, within three days of the check at `2026-12-04 11:00:00 UTC`.
- Old branches deleted: **0**.

## Environment

`gh --version` (exit code 0):

```text
gh version 2.105.0 (2026-11-17)
https://github.com/cli/cli/releases/tag/v2.105.0
```

`uname -m` (exit code 0):

```text
x86_64
```

Created a valid 8 × 8 solid-colour PNG at `/tmp/shot.png` with Python 3.

## Attachment probe

Command:

```text
gh pr comment 309370 --repo elastic/kibana --body "Attach probe from a River session (automated, ignore)" --attach /tmp/shot.png
```

Full combined output:

```text
failed to upload /tmp/shot.png: Post "https://uploads.github.com/user-attachments/assets?content_type=image%2Fpng&name=shot.png&repository_id=7833168": Forbidden
no comment was posted
```

Exit code: **1**.

## Timing and coverage

- Remote branch listing: 0.10 seconds; tip date lookup: 0.51 seconds.
- PNG creation: under 0.1 seconds; attachment command: 0.401 seconds.
- The newer-`gh` fallback was not run because the installed `gh` recognized `--attach`.
- No further upload attempt, browser check, screenshot, or issue-file creation was performed.
