---
title: Screenshot handoff smoke test
severity: minor
area: pipeline
fingerprint: pipeline/screenshot-smoke
suspected_prs: []
introduced_by: unknown
smoke: true
---

## Steps

1. Start the Nightshift serverless stack and sign in through the mock IdP as user `12345` with the admin role.
2. Capture the Nightshift landing page and the Knowledge page at 1280×800.

## Expected

Both PNG screenshots are included in the report handoff and render from this issue.

## Actual

Both screenshots were captured and visually inspected. The first shows the Nightshift landing page, including the welcome banner, connector card, and getting started steps. The second shows the Knowledge Indicators empty state on the Knowledge page.

## Evidence

![Nightshift landing page with welcome and setup content](screenshots/01-nightshift-app.png)

![Knowledge page showing the Knowledge Indicators empty state](screenshots/02-second-page.png)
