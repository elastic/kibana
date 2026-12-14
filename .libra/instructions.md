# Kibana review guidance

- When reviewing authorization and data isolation, treat Kibana Spaces isolation and Saved Objects security as explicit security boundaries.
- Apply the root `AGENTS.md` sections "Test quality", "Data and Privilege Safety" and "Contribution Hygiene" as review checks. Report a violation only when you can point to the line and the concrete consequence.
- For tests, check that each new guard, branch, limit or error path has a test that would fail if that line were removed or inverted.
- Do not ask for defensive checks for states the types or callers already rule out.
