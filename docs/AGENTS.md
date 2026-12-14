# AGENTS.md

Guidance for agents writing or changing files under `docs/` (end-user docs, settings reference, connector pages). These rules come from what docs reviewers asked for most often on merged PRs in two consecutive weeks. For previewing and the docs build, see [documentation.md](./extend/contributing/codebase/documentation.md).

## Writing rules

1. **Say what the reader can do and see.** Keep advice a reader can act on ("takes about a minute"). Drop how you found it out ("tested with X", "the vendor doesn't document this", "to match the API spec"), how the request is built, and the page's own history ("not yet", "no longer"). For each action, state the outcome, how it can fail, and how to undo it.
2. **One idea per sentence.** No em dashes and no semicolons in prose. Use "for example", not "e.g.", and "select", not "click". Split dense paragraphs by topic and use bullets for parameter lists.
3. **State each fact once** and link to it from elsewhere (for example a shared paging rule). Link a term or API on its first mention.
4. **Do not write facts you did not check.** Take defaults, limits, required permissions, privilege or group names and error meanings from the schema, the handler or the vendor docs. If you cannot confirm one, leave it out and say so in the PR. Limits that the PR description states (unsupported edition, license, role) must also appear on the page.
5. **Use the exact UI label and product name.** Copy labels from the form code, and the product name as it appears in the Kibana connector list.
6. **Menu paths** use one bold element per item and a `→` between them: `**{{stack-manage-app}}** → **{{connectors-ui}}**`. Do not use `>` inside bold.
7. **Frontmatter and intro lead with what the reader can do.** Keep the `description`, the intro and the connector list entry consistent, and state unsupported editions up front. Do not add `mapped_pages` to a new page.

## Versions and availability

- Do not write version numbers in prose, steps or the frontmatter `description`. Use `applies_to` badges (`` {applies_to}`stack: ga 9.5+` ``) and put text that applies to one version or deployment in its own tagged paragraph. After a release branch is cut, `main` documents the next unreleased minor.
- When you deprecate something, keep the earlier lifecycle entries (for example `preview 9.0-9.6, deprecated 9.7+`) instead of overwriting them.
- Every new public route, and every new field, parameter or union member on an existing public route, declares `availability` (`since`, `stability`) in the route definition, or `x-state` in a spec-first OpenAPI file. See [Guidelines for HTTP API design in Kibana](./extend/contributing/api-design/guidelines-for-http-api-design-in-kibana.md).

## OpenAPI descriptions and examples

- Keep the summary short (the `improve-oas` skill has the limit; it also applies to example `summary` values). Write the description in one sentence that says what the operation or property means: what an array replaces or deletes, what each enum value does, what a `format` returns, the accepted types, and the exact setting or option a field depends on.
- Every exposed property gets a `meta.description`.
- Do not repeat what the schema already shows (defaults, `minItems`).
- Examples must match the real response shape and error text, with one request and one response example per variant.

## Connector pages (`docs/reference/connectors-kibana/`)

Start from [action-type-template.md](./action-type-template.md); it follows the structure below. When a sibling connector in the same family already has a page, match its wording.

- Frontmatter: `navigation_title` equals the connector's name in the Kibana connector list, `type: reference`, and a `description` without version numbers.
- Order: intro, **Prerequisites** (bullets of things to have, such as license, admin role, reachability; not steps done later on the page), then **Create connectors in {{kib}}**, then **Connector actions**.
- Under **Create connectors in {{kib}}**, start with `You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.` The H3 order is: **Get API credentials** (list the scopes or permissions here, least privilege first), **Connector configuration**, **Connector networking configuration**, **Test connectors** (always last). Say what the test verifies and that it can be skipped. There is no Overview heading.
- Actions that agents cannot call carry a marker after the action name, such as `_(API only)_` or `_(Workflows only)_`, chosen to match where the action is available. Explain the marker once near the top, say where those actions can run, and do not repeat the explanation per action.
- A new connector also needs an entry in `docs/reference/toc.yml` and a sorted entry in the correct group of `docs/reference/connectors-kibana/_snippets/data-context-sources-connectors-list.md` (or the matching list). The file name must match the connector id (`.active_directory` is `active-directory-action-type.md`).

## Settings reference

In `docs/reference/configuration-reference/*.yml`, put rules shared by sibling settings in the group description, and let each entry say only what differs. Say what `true` and `false` do, use one term per concept, write in the active voice, and note when a value such as `*` must be quoted in YAML.
