# Nightshift screenshot handoff smoke test

The serverless observability stack reached `STACK READY`. I signed in to Nightshift through the mock IdP as numeric user `12345` with the admin role, captured the Nightshift landing page and the Knowledge page at 1280×800, and visually inspected both PNGs. The screenshot handoff smoke issue is in `issues/01-screenshots.md`. No real product finding was established.

Stack bringup took about 2 minutes 21 seconds: Elasticsearch 49 seconds, EIS 2 seconds, config setup 8 seconds, Kibana 50 seconds, connector setup 32 seconds, and availability check under 1 second. Browser login and the two captures took about 1 minute.

This run checked stack readiness and screenshot handoff only. It did not exercise investigation creation, end-to-end workflows, or other Nightshift behavior.

Old `nightshift-e2e/*` branches deleted: **0**. The only matching remote branch had a tip newer than three days.
