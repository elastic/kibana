# AGENTS.md

Guidance for agents writing or changing files under `docs/` (end-user docs, settings reference, connector pages). These rules come from what docs reviewers asked for most often on recent PRs. For previewing and the docs build, see [documentation.md](./extend/contributing/codebase/documentation.md).

## Writing rules

1. **Say what the reader can do and see.** Keep advice a reader can act on ("takes about a minute"). Drop how you found it out ("tested with X", "the vendor doesn't document this", "to match the API spec"), how the request is built, and the page's own history ("not yet", "no longer"). For each action, state the outcome, how it can fail, and how to undo it.
2. **One idea per sentence.** No em dashes and no semicolons in prose. Use "for example", not "e.g.", and "select", not "click". Split dense paragraphs by topic and use bullets for parameter lists.
3. **State each fact once** and link to it from elsewhere (for example a shared paging rule). Link a term or API on its first mention.
4. **Do not write facts you did not check.** Take defaults, limits, required permissions, privilege or group names, and error meanings from the schema, the handler, or the vendor docs. If you cannot confirm one, leave it out and say so in the PR. Limits that the PR description states (unsupported edition, license, role) must also appear on the page.
5. **Use the exact UI label and product name.** Copy labels from the form code, and use the product name as it appears in the Kibana connector list.
6. **Menu paths** use one bold element per item and a `→` between them: `**{{stack-manage-app}}** → **{{connectors-ui}}**`. Do not use `>` inside bold.
7. **Frontmatter and intro lead with what the reader can do.** Keep the `description`, the intro, and the connector list entry consistent, and state unsupported editions up front. Do not add `mapped_pages` to a new page.

## Versions and availability

- Do not write version numbers in prose, steps, or the frontmatter `description`. Use `applies_to` badges (`` {applies_to}`stack: ga 9.5+` ``) and put text that applies to one version or deployment in its own tagged paragraph.
- When you deprecate something, keep the earlier lifecycle entries (for example `preview 9.0-9.6, deprecated 9.7+`) instead of overwriting them.

## Connector pages (`docs/reference/connectors-kibana/`)

Start from [action-type-template.md](./action-type-template.md), which defines the frontmatter and section order (including no Overview heading and **Test connectors** last under **Create connectors in {{kib}}**). When a sibling connector in the same family already has a page, match its wording.

- Actions that agents cannot call (`isTool: false`) carry a marker after the action name that matches `connector_spec_quality_contract.test.ts`: use `_(Not exposed to agents)_` when the connector supports Workflows, and `_(API only)_`, `_(not yet available)_`, or `_(Not exposed to agents)_` when it supports Agent Builder only (and do not claim workflow support). Explain the marker once near the top, say where those actions can run, and do not repeat the explanation per action.
- A new connector also needs an entry in `docs/reference/toc.yml` and a sorted entry in the correct group of `docs/reference/connectors-kibana/_snippets/data-context-sources-connectors-list.md` (or the matching list).

## Settings reference

In `docs/reference/configuration-reference/*.yml`, put rules shared by sibling settings in the group description, and let each entry say only what differs. Say what `true` and `false` do, use one term per concept, write in the active voice, and note when a value such as `*` must be quoted in YAML.
