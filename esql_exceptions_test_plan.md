# Test Plan: Exceptions for ES|QL rules, existing behavior and exceptions on the output columns of the query

## Overview

This test plan has two goals for the ES|QL rule type (`siem.esqlRule`). First, confirm that every exception that works today keeps working: exceptions on the source documents, applied as a DSL filter on the `_query` request. Second, validate the new capability: exceptions on the columns that the ES|QL query outputs, which the user chooses with `applies_to: rule_result_fields` and which the executor applies as `WHERE` stages at the end of the query, together with the rules for the items that are not applied and for the items that fail the rule because the type of their column does not accept them.

## Feature Background

An ES|QL rule applies exceptions as a DSL filter that Elasticsearch runs on the source documents before the rule's ES|QL pipeline. An exception cannot reference a column that the pipeline computes with `STATS`, `EVAL` or `RENAME`, because the column does not exist when the filter runs. Each exception item now has the property `applies_to`: absent (every item created before this change) means the source documents, and `rule_result_fields` means the columns that the query outputs. An entry of an item on the output columns does not say the type of its column. The exceptions API checks only the structure of the item when it is saved, because the type of a column is only known when the rule runs. The executor splits the items by `applies_to` and does not inspect the source indices to decide where an item goes: the source items are the DSL filter, as for every rule type, and the items on the output columns go only to ES|QL rules. Any other rule type that has such an item does not apply it and shows a warning that names it. A rule that has at least one item on the output columns that has not expired reads the output columns of its query with one `_query` request that ends in `| LIMIT 0` (the probe), and appends one `WHERE` stage to the query. The executor writes each entry for the type that the query outputs for its column. The rule fails before the query runs when an entry is on a column that the query does not output, when the type of the column is not supported (`null` included), when the type does not support the operator, when a value cannot be written for the type, or when an item has no entries. The design and the supported types are in `esql_exceptions_proposal.md`.

## Scope

**In scope:**
- Regression of every exception entry type and operator on source fields for the ES|QL rule type: "is", "is not", "is one of", "is not one of", "matches", "does not match", "exists", "does not exist", "is in list", "is not in list", and nested entries.
- Regression of rule-level behavior: multi-valued fields, date rounding, AND of entries and OR of items, aggregating rules, expired items, default and shared lists, rule preview, alert suppression.
- Exceptions on the output columns (`applies_to: rule_result_fields`) for the 11 supported column types and the four entry types (`match`, `match_any`, `wildcard`, `exists`) and their exclusive operators, including `text` columns that alias a source field, which are compared as `keyword` columns, on the whole value and respecting case.
- Placement by `applies_to`: items on the source documents (including every item without `applies_to`) in the DSL filter, items on the output columns at the end of the query of ES|QL rules only, a shared list on an ES|QL rule and on a query rule, and a source item and an item on the output columns with the same name that the query redefines.
- Items on the output columns that are not applied and how they are logged. The items that the exceptions API refuses (list and nested entries, `os_types`, a list of an Endpoint artifact, a wildcard value that is too long), with the second check of the executor for such an item that is stored anyway. The values, operators and column types that the API saves without a check, with the rule failure when an entry is on a column of a type that is not supported, when the type does not support the operator, when a value cannot be written for the type, or when an item has no entries. The items with an entry on a column that the query does not output (or outputs with the type `null`) do not fail the rule: the executor skips the item, leaves the entry out or excludes every row, with a warning.
- The limits of the end of the query (200 comparisons in total, 500 left parentheses in a `WHERE` stage, 1,000,000 characters) and the failure that names them, the single `MV_INTERSECTS` call of an "is one of" list, the one probe request of the output columns (none when the rule has no item on them) and the failure path when the probe fails.
- Dependency data lifecycle: exception items deleted or edited between runs, mappings that change, rule queries that are edited.
- Column suggestions in the exception create and edit form for an item on computed columns: the columns of the rule query with their type, the free name, the columns of a type that is not supported (a warning), the combo box without suggestions when the columns cannot be read (query error, no privilege), the plain text box when the form has no single ES|QL rule to ask (shared list, several rules), the "Computed columns" choice that is disabled when none of the rules of the item is an ES|QL rule.
- Closing alerts from the exception flyout for an item on computed columns: "Close this alert", "Close all alerts that match this exception" with the runtime field type that comes from the columns of the rule query (or `keyword` with a warning when they are not available), the rules and statuses that the close touches, the warning of the flyout.

**Out of scope:**
- Value lists as lookup indices with `LOOKUP JOIN`: a later iteration; value lists keep running through the DSL filter.
- In-memory filtering of large value lists: the ES|QL executor does not do it today and it is not part of this delivery.
- Applying source-field exceptions as a `WHERE` stage right after `FROM`: rejected in the proposal as too risky; the DSL filter stays.
- A `text` source field and a `text` computed column can exclude different documents for the same exception: the DSL filter compares the analyzed text of a source field, and a computed column is compared on the whole value as the exceptions documentation describes. This is documented in the proposal and covered by a manual scenario.
- Upgrade and migration scenarios: the change adds the optional attribute `applies_to` to the exception list item saved object (a new model version, with its own unit tests in `x-pack/solutions/security/plugins/lists/server/saved_objects/model_versions.test.ts`). An item stored before the change keeps working as a source item, which the placement scenarios cover; confirm the upgrade path before publishing.
- CRUD of exception lists and items, and of rules: the exceptions API, the import and the exception flyout have their own tests for `applies_to` (`applies_to.test.ts` in the lists plugin and in the exceptions common package, `validate_item.test.ts` in the exceptions common package, and the API integration tests in `applies_to_exception_list_items.ts`). The executor only reads these objects. The scenarios here check what the API saves and what it refuses only where the result of the rule depends on it.
- Performance: outside the scope of the functional test plan.

## Terminology

| Term | Definition |
|---|---|
| Source field | A field of the documents of the indices in the rule's `FROM`. An item whose `applies_to` is absent tests it, in the DSL filter, even when the query redefines the name. |
| Item on the output columns | An exception item whose `applies_to` is `rule_result_fields`. Its entries do not say the type of their column: the executor reads the type from the output of the query when the rule runs. It applies only to ES\|QL rules. |
| Computed column (transient column) | A column that exists only in the output of the ES\|QL query, created or renamed by `EVAL`, `STATS` or `RENAME`. An item on the output columns can also test a column that has the name of a source field, such as `host.name` after `STATS ... BY host.name`. |
| DSL filter | The Query DSL filter built from the items on the source documents and sent with the `_query` request; it runs on the source documents before the query. It never holds an item on the output columns. |
| Probe | The `_query` request of the rule query followed by a new line and `| LIMIT 0`, sent with the `filter` of the real request. It returns the name and the type of every output column. A rule sends it only when it has an item on the output columns that has not expired. |
| End of the query | The `| WHERE` stages that the executor appends after the rule query for the items on the output columns. |
| Item and entry | An exception item holds one or more entries joined with AND; the items of a list are joined with OR. |

## Assumptions

- **License level:** ⚠️ Not confirmed. Use a license that allows ES|QL rules (trial or Enterprise for these runs).
- **User role:** A user who can create and edit rules and exception lists. No role matrix is tested (see Known Limitations).
- **Data setup:** A reference index with documents that have these fields: `host.name` (keyword), `user.name` (keyword), `message` (text), `process.pid` (long), `source.ip` (ip), `event.allowed` (boolean), `event.start` (date), `agent.version` (version), `labels` (flattened), `tags` (keyword, several values per document), `geo.loc` (geo_point) and `groups` (nested, with `name` and `role`). Documents are chosen per scenario so that one matches, one does not match and one lacks the field.
- **Trace message:** The scenarios that check the trace message of the exceptions (and the final query, which the rule type already writes as a trace) need extended rule execution logging: the experimental feature `extendedRuleExecutionLoggingEnabled` and the minimum level Trace in the advanced setting "Extended rule execution logging: min level". The messages are read from `.kibana-event-log-*` (provider `securitySolution.ruleExecution`, action `message`). With the default level (Info) neither message is stored.
- **Always on:** Exceptions on the output columns apply to every ES|QL rule that has an item with `applies_to: rule_result_fields`, from the next rule run, with nothing to enable. A rule with no such item that has not expired sends no probe request.
- **Reading the scenarios:** An exception on a source field is an item whose `applies_to` is absent. In the areas "Exceptions on computed columns", "Items that are not applied or refused, and how they are reported" and "Failure handling", an exception on a computed column or on a column of the output is an item whose `applies_to` is `rule_result_fields`. The query outputs its column as a `keyword` unless the scenario says another type. The exceptions API checks only the structure of such an item: it refuses a `list` or `nested` entry, `os_types`, a list of an Endpoint artifact and a wildcard value of more than 1,000 characters. It saves any value and any operator, because the type of a column is only known when the rule runs. The executor checks the entry types and `os_types` again, because an item can be stored without the API validation (for example written straight to the saved object). Those scenarios say "stored without the API validation".
- **Deployment type:** Self-managed (stateful). Serverless and ECH are not verified.
- **Elasticsearch version:** ⚠️ The design was checked on an Elasticsearch 9.7 snapshot. The minimum version that supports `MV_CONTAINS`, `MV_INTERSECTS`, `MV_LIKE` and `MV_IN_RANGE` is not confirmed; run the plan on every supported version before release.
- **Target version:** ⚠️ Not specified: please confirm before publishing (upgrade is recorded under Out of scope).

## Acceptance Criteria

No GitHub issue exists for this work. The criteria below are inferred from `esql_exceptions_proposal.md` and the implementation on the branch `esql-end-stage-exceptions`.

1. Every exception on the source documents (`applies_to` absent) behaves as it does today: the DSL filter is built from the same items and excludes the same documents, for every rule type.
2. The executor splits the items by `applies_to` and does not read the data to decide where an item goes: no request reads the fields of the source indices. The DSL filter never holds an item on the output columns, and every rule type other than ES|QL drops these items and shows a warning that names them (criterion 17). A source item on a field that the query redefines applies to the source field in the DSL filter, and an item on the output columns with the same name tests the column. A source item on a field that exists nowhere behaves as today: an exclusive operator such as "is not" still matches every document.
3. A rule with no item on the output columns that has not expired sends no probe request and builds the same request as today. A rule with at least one sends one `_query` request, `<rule query>` followed by a new line and `| LIMIT 0`, with the `filter` of the real request: the time range, the rule filters, the data tiers, the namespaces, the exception filter built from the source items only, and the excluded documents.
4. An item on the output columns is tested on the columns of the probe. A column counts as one that the query does not output when it is not in the output columns or when its type is `null` (`EVAL x = NULL`). ES|QL rejects a reference to an unknown column, so the executor never writes a clause on such a column. An entry with an inclusive operator (is, is one of, matches, exists) on it can never match: the item is skipped, and the rule shows a warning. An entry with an exclusive operator (is not, is not one of, does not match, does not exist) on it is true for every row and is left out of the item, with a warning. An item with no entry left is true for every row and excludes every row of the rule (the executor writes `| WHERE false`, and lists the item as applied), with a warning that says that the rule creates no alerts. The DSL filter behaves the same way for a field that exists nowhere. An item with an inclusive and an exclusive entry on such columns is skipped, because the inclusive entry decides. The entries that remain are checked as in criterion 8. Each warning is one message for the whole execution, written in the layout of criterion 9.
5. The executor writes each entry for the type that the query outputs for its column, which the probe returns. An item has no column type of its own. The entry `count is 3` is written as a string comparison when the query outputs `count` as a `keyword`. It is written as `TO_LONG("3")` when the query outputs `count` as a `long`. When a user edits the rule query so that a column has another type, the entry is written for the new type from the next run.
6. The items that apply are appended as `| WHERE` stages, each on a new line, placed before the final limit that the executor adds. A stage holds the items in their order while it stays within 500 left parentheses, and the next item starts a new stage.
7. The API validates only the structure of an item on the output columns when it is saved. It does not check the values, the operators or the column types. When the rule runs, `exists` is supported on all 11 types (`keyword`, `text`, `boolean`, `integer`, `long`, `unsigned_long`, `double`, `ip`, `version`, `date`, `date_nanos`), "is" and "is one of" on all but `double` (a `float` is widened to `double`, and an equality can miss the value), and "matches" on `keyword` and `text` only. An item on the output columns has no `list` or `nested` entry, no `os_types` and no wildcard value of more than 1,000 characters. It lives only in a `detection` or `rule_default` list. The API refuses an item that breaks one of these rules. A `text` column is compared as a `keyword` column, on the whole value and respecting case, as the exceptions documentation describes. No full-text function is used, and the commands of the rule query do not matter.
8. Values are cast to the type that the query outputs for the column. A value that does not cast never excludes every row. The rule fails before the query runs, as a user error, in four cases: an entry is on a column of a type that is not supported, the type does not support the operator ("matches" outside `keyword` and `text`, "is" and "is one of" on `double`), a value cannot be written for the type, or an item has no entries (the API does not save one, so this needs an item stored without its checks). A column that the query does not output, or outputs with the type `null`, is not one of them (criterion 4). The executor checks only the entries that remain after criterion 4. The message is `Cannot apply the following exception items:`, then each item as `- "<name>" (Item ID: <item_id>, List ID: <list_id>):`, for items from any list, with its conditions by value on the lines below it (`field operator "value"`, at most 10, then a line `And N more conditions.`). The condition that causes a problem has the problem after a colon (`source.ip is "bogus": the column is ip. "bogus" is not a valid ip value.`). A problem about the whole item (`os_types`, no conditions) is a sentence on its own line after the conditions. The message names the first 5 items, then a line `And N more exception items.` The problem for a type that is not supported reads `the column is <type>. Exceptions on computed columns do not support this type.` A value fails when it is not valid for the type (`bogus` on an `ip` column). A value also fails when it is valid but the compiler does not write it (`1e3` on a `long` column, a date in an unsupported format).
9. The rule shows a warning (status partial failure) for an item that is skipped, left out or that excludes every row because of a column that the query does not output (criterion 4), and for the items of a rule that is not an ES|QL rule (criterion 17). A warning names each item as `- "<name>" (Item ID: <item_id>, List ID: <list_id>):`, in its own paragraph, with its conditions by value on the lines below it (`field operator "value"`, at most 10, then a line `And N more conditions.`). The condition that causes the warning has a note after a colon: `the query does not output this column.` (and `Left out.` for a condition that the rule left out). A warning names at most 5 items, and then has a line `And N more exception items.` The execution writes at most one message of each kind. The three kinds of criterion 4 read `The rule skipped these exception items. A condition on a column that the query does not output can never be true:`, `The rule creates no alerts because these exception items exclude every row. Conditions such as "is not" on a column that the query does not output are true for every row:` and `The rule left out conditions of these exception items. Conditions such as "is not" on a column that the query does not output are true for every row. The rest of each item applies:`. An item that cannot be applied for another reason adds no warning. The rule writes one trace message for the run, headed `Exception items on rule result fields`, with the items that are applied at the end of the query (an item written as `| WHERE false` included), by value: field, operator and value of each entry. Items that are not applied are not in the message. The cases that fail the rule write no trace message: the rule fails before the message is written.
10. The items at the end of the query are written in `WHERE` stages of at most 200 comparisons in total, in a query of at most 1,000,000 characters. An item that needs more than 500 left parentheses on its own fails the rule. A limit that the items reach fails the rule as a user error, before the query runs, and the message names the limit and the items with the most comparisons, and tells the user to remove values or items. An "is one of" list is written as one `MV_INTERSECTS` call and has no limit on its number of values besides the length of the query. When Elasticsearch rejects the query for too many clauses, the message says that the WHERE expressions of the rule query and the exceptions on the output columns are counted together.
11. A `text` column is compared the same after any command of the rule query, `LIMIT`, `STATS` and `MV_EXPAND` included, because the comparison is a plain `MV_CONTAINS`, `MV_INTERSECTS` or `MV_LIKE` and not a full-text function. The probe is the only request that the exceptions add.
12. If the probe fails, the rule fails before the query runs, with the message `The rule did not run because the output columns of its query could not be read to apply its exceptions on them: <reason of the failed request>`, and no alerts are created. It is a user error only when the failed request is one. Nothing of this runs for a rule with no item on the output columns.
13. Expired items are not applied in either position, and a rule whose only items on the output columns expired sends no probe.
14. An item on the output columns with `os_types` is refused by the API, and the rule fails before the query runs, as for any item that cannot be written, when one is stored anyway. A source item keeps its `os_types` in the DSL filter. A column named with a word that ES|QL reserves (`first`, `by`) is quoted, and a comment at the end of the rule query does not swallow the appended stages.
15. The flyout offers both options to close alerts for an item on computed columns. "Close this alert" closes the alert by its id. "Close all alerts that match this exception" finds the alerts by the entries: an alert stores the computed columns in its `_source`, the alerts index does not map them. The close request gives each column as a runtime field that reads the value from `_source`. The type of the runtime field comes from the columns of the saved query, which the form has read with `| LIMIT 0`: `ip` for an `ip` column and `date` for a `date` or `date_nanos` column. Any other type is read as `keyword`. A column is read as `keyword` when one of its entries does not fit the type. When the columns of the query are not available (the request failed or the form was not opened from a single ES|QL rule, as on the shared lists page), every computed column is read as `keyword` and the flyout shows its warning for fields that could not be resolved, which says that they are matched as plain strings. A `date` runtime field reads a stored text written as an instant, with an offset, without a zone (as UTC) or as a day (as midnight UTC). A `keyword` runtime field compares strings, numbers and booleans as text. An entry whose values are dates is tested as a range from its value to itself. A value that names a unit then covers the unit. A year or a month value (`2026`, `2026-09`) is compared as text. A date value with a fraction of a second also matches the alerts of a `date_nanos` column with other nanoseconds in the same millisecond. An integer above 2^53 on a `long` or `unsigned_long` column is rounded when the alert stores it, because Kibana reads the `_query` response as JSON numbers. The close request compares the digits of the stored number as text: it matches the rounded value and not the exact one. A computed column named `event.total` is read under that name, not under `kibana.alert.original_event.total`. The close touches only the open, acknowledged and in-progress alerts of the rules that the item is added to.
16. When the exception form has exactly one rule and it is an ES|QL rule, the field of an entry on the computed columns suggests the columns that the saved query of the rule returns (the browser runs the query followed by `| limit 0` as the current user), each with its ES|QL type. A column of a type that is not supported is listed with the note "(not supported)" and can be selected. The selected column shows only its type. The field warns that the rule fails when it runs. The field also warns, with the type of the column known, when an operator cannot test the type ("matches" outside keyword and text, "is" and "is one of" on a double) or when a value cannot be written for it, because the rule fails when it runs. The user can enter any other name with Enter or by leaving the field. The field also stays a combo box, with no suggestions and no error, when the columns cannot be read (the request fails, the user cannot read the indices). The field is a plain text box when the form has no single ES|QL rule (no rule, several rules, an item that is added to shared exception lists). An item that applies to the source documents keeps the source field list, which is unchanged. For a form whose rules are all of another type, the "Computed columns" choice is disabled and the source field list is shown. A column that holds no value (type null) is listed with its type and shows no warning, and neither does a name that is not one of the columns, because the rule does not fail on them (criterion 4). The warning of an entry does not depend on the other entries of the item. A pattern longer than 1000 characters shows a warning that the API refuses the item.

17. A rule that is not an ES|QL rule (custom query, EQL, threshold, machine learning, indicator match, new terms) does not apply the items on the output columns of its lists, and does not fail. When the run executes, the rule shows one warning (status partial failure) for the whole execution: `The rule did not apply these exception items. They apply to computed columns, which only ES|QL rules have:` followed by the items in the layout of criterion 9, with their conditions and no notes. A run that does not execute (for example because no index matches) adds no warning, and neither does a rule with no such item or one whose only such items expired before the execution started. The source items of the same lists apply as today, and the alerts that the ignored items would have excluded are created.

## Known Limitations

- ⚠️ No GitHub issue is linked. The Issue Clarity Assessment at the end of the plan is not applicable, and the acceptance criteria are inferred from the proposal.
- ⚠️ The implementation was verified with unit tests, with a script against a live Elasticsearch (27 operator and type cases) and with an interactive script that creates a rule through Kibana (single and mixed exceptions, `is one of` on several types, invalid values, a missing field). The scenarios in this plan are the first complete end-to-end check: they cover the operator and type matrix, several rule queries, spaces and cross-cluster search, which those runs did not.
- A source item on a field that exists nowhere stays in the DSL filter, and an exclusive operator such as "is not" on such a field still excludes every document, as it does today. The Elastic documentation does not describe this result: it only warns that an exception on an unmapped field can prevent the exception from working as expected. Scenario "\"is not\" on a field that exists nowhere excludes every document" records it. An item on the output columns behaves differently on a column that the query does not output: the rule fails before the query runs, with any operator.
- ⚠️ Exceptions on computed columns run at the end of the rule query, after any `LIMIT` the rule has: a rule with `LIMIT n` can return fewer than `n` alerts. This was decided on purpose (see the proposal, "Note on the computed WHERE and LIMIT stages defined by the rule author") and the two scenarios about `LIMIT` record the expected result.
- ⚠️ ES|QL rejects a query of more than 1,000,000 characters, which is not documented. The executor fails the rule before the query runs when the final query would pass that length (a few characters are kept for the page size), and the message names the limit.
- ⚠️ The exception items are joined with `AND` in `WHERE` stages, with at most 200 comparisons in total. A rule whose exceptions on computed columns need more fails, and splitting an item into several items does not help, because all the comparisons are counted together.
- ⚠️ The limits of the end of the query are a new restriction that applies only there, and a rule that reaches one fails; the DSL filter has no such limits today.
- ⚠️ The area "Spaces and cross-cluster search (to confirm)" is included because rules are space-aware and the probe of the output columns queries Elasticsearch indices, including remote ones. Confirm that both are in the release scope before executing it.
- ⚠️ The scenario "If the output columns cannot be read, the rule fails" needs a failing probe request, which is hard to cause by hand; it is best covered by an automated test with a failing Elasticsearch client.
- ⚠️ A rule with at least one item on the output columns that has not expired sends one more `_query` request on every run (the probe). A rule with none sends none.
- ⚠️ An item has no column type of its own: the executor reads the type of each column from the output of the query on every run. When a user edits the rule query so that a column has another type, the entries are written for the new type from the next run. The rule then fails when the new type is not supported, does not support the operator of an entry or cannot hold one of its values. It fails until the items are fixed or deleted.
- ⚠️ The exceptions API does not check the values, the operators or the column types of an item on the output columns, because the type of a column is only known when the rule runs. The exception form warns about them when it knows the columns of the rule query. It still saves the item. A user learns of such an item from the failure of the rule. The API refuses only a `list` or `nested` entry, `os_types`, a list of an Endpoint artifact and a wildcard value that is too long. The executor skips an item that is stored anyway with a `list` or `nested` entry or with `os_types`. The scenarios that need such an item ("stored without the API validation") need the saved object to be written directly; unit tests cover that second check best.
- ⚠️ A `text` source field stays in the DSL filter, where `is` ignores the case and finds the value inside a longer one, and `matches` compares lowercase tokens. The exceptions documentation says that exceptions are case-sensitive: the same exception can exclude different documents on a source field and on a computed column. Run the manual scenario about it and agree the wording of the user documentation.
- ⚠️ The minimum Elasticsearch version for the ES|QL functions used at the end of the query is not confirmed (see Assumptions).
- Required testing types: positive, negative, edge-case and error-handling scenarios are present in the first four areas. State-based coverage is in "Dependency data lifecycle". Performance, accessibility, i18n and visual testing are outside the scope of this skill.
- Optional sections not included: RBAC (the proposal does not change privileges) and multi-tenant (serverless is not in scope).
- Float and half-float columns computed from a source field are not covered because equality with typed decimals does not work at the end of the query; the types are listed as unsupported in the proposal.
- The team critical-workflows map for the Security Solution was applied: "Rule execution and alert generation" is P0: scenarios whose failure would change which alerts a rule creates are P0.
- The warnings about an operator or a value need the type of the column, so a name that the user typed and that is not a suggestion gets none. An empty value gets none, because the entry is not complete.
- The suggestions come from the rule that the page loaded, and a query that is unchanged is cached for 60 seconds. A rule that was changed outside the page shows its previous columns until the page is reloaded. A shared list, and the form to create an item from the shared lists page, have no rule, so they have no suggestions.
- The field of an entry with suggestions enters the text that the user typed when it loses focus, so text that was left over from filtering the list (for example `host` when the user meant `host.name`) becomes the field. The name keeps its case, and a name in the plain text box loses its leading and trailing spaces when the field loses focus. The clear button does not erase text that was typed after a selection, and typing in a field with a selected column appends to it, as for any plain text combo box of EUI.

## Test Scenarios

<details>
<summary><strong>Exceptions on source fields keep working</strong>: 24 scenarios (P0: 10, P1: 12, P2: 2)</summary>

#### Scenario: "is" excludes the documents that hold the value, for each supported field type

**Priority:** P0

**Automation coverage**: 1 API integration test (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/detections_response/detection_engine/rule_execution_logic/esql/trial_license_complete_tier/esql.ts`: "with exceptions › should apply exceptions", an "is" entry on `client.ip` in a rule preview), partial: only the "is" operator on one field type. 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildMatchClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Scenario Outline: "is" on a source field
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item with the entry <field> is <value>
  When the rule runs
  Then no alert is created for the documents that hold <value> in <field>
  And an alert is created for every other document

  Examples:
    | field         | value                     |
    | host.name     | web-01                    |
    | message       | failed                    |
    | process.pid   | 4242                      |
    | source.ip     | 10.0.0.5                  |
    | event.allowed | true                      |
    | agent.version | 1.2.3                     |
    | labels.team   | red                       |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is not" excludes the documents that do not hold the value, including those without the field

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildMatchClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry host.name is not web-01
And one document has host.name web-01, one has host.name web-02 and one has no host.name
When the rule runs
Then an alert is created only for the document with host.name web-01
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is one of" excludes the documents that hold any of the values

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildMatchAnyClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry host.name is one of web-01, web-02, web-03
And documents exist for web-01, web-02, web-03 and web-04
When the rule runs
Then an alert is created only for the web-04 document
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "matches" excludes the documents whose value fits the pattern on keyword and text fields

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build wildcard filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildWildcardClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Scenario Outline: "matches" on a source field
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item with the entry <field> matches <pattern>
  When the rule runs
  Then no alert is created for the documents whose <field> fits <pattern>
  And an alert is created for every other document

  Examples:
    | field     | pattern | note                                           |
    | host.name | web-*   | the pattern applies to the whole keyword value |
    | message   | fail*   | the pattern applies to each analyzed token     |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "exists" excludes the documents that have the field

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildExistsClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry user.name exists
And one document has user.name and one does not
When the rule runs
Then an alert is created only for the document without user.name
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The entries of one item are combined with AND

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should create filter with one item if only one exception item exists", "it should build exception item boolean filter from entries") (createOrClauses, buildExceptionItemFilter), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And one exception item with the entries host.name is web-01 and user.name is root
And documents exist with web-01 and root, with web-01 and alice, and with db-01 and root
When the rule runs
Then no alert is created for the web-01 and root document
And alerts are created for the other two documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The items of a list are combined with OR

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should create filter with one item if only one exception item exists", "it should build exception item boolean filter from entries") (createOrClauses, buildExceptionItemFilter), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And one exception item with the entry host.name is web-01
And a second exception item with the entry user.name is root
When the rule runs
Then no alert is created for the documents with host.name web-01 or with user.name root
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A value list excludes the documents whose value is in the list

**Priority:** P0

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build list filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"", "it should build with a should clause when list is ip_range type", "it should return a filter when ip_range has exactly 200 dash entries", "it should return undefined when ip_range exceeds 200 dash entries") (buildListClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Scenario Outline: "is in list" and "is not in list"
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item with the entry <field> <operator> a value list of type <list_type>
  When the rule runs
  Then the documents are excluded as <result>

  Examples:
    | field      | operator         | list_type | result                                     |
    | host.name  | is in list       | keyword   | those whose value is in the list           |
    | host.name  | is not in list   | keyword   | those whose value is not in the list       |
    | source.ip  | is in list       | ip        | those whose address is in the list         |
    | source.ip  | is in list       | ip_range  | those whose address is inside a listed range |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on a source field changes the aggregates of an aggregating rule

**Priority:** P0

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with the query FROM reference | STATS events = COUNT(*) BY host.name | WHERE events > 1
And an exception item with the entry user.name is root
And the web-01 host has three events and one of them has user.name root
When the rule runs
Then the web-01 alert shows an events value of 2
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is not one of" excludes the documents that hold none of the values

**Priority:** P1

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildMatchAnyClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry host.name is not one of web-01, web-02
And documents exist for web-01, web-02, web-04 and a document without host.name
When the rule runs
Then alerts are created only for the web-01 and web-02 documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "does not match" excludes the documents whose value does not fit the pattern

**Priority:** P1

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build wildcard filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildWildcardClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry host.name does not match web-*
And documents exist for web-01, db-01 and a document without host.name
When the rule runs
Then an alert is created only for the web-01 document
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "does not exist" excludes the documents that lack the field

**Priority:** P1

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build boolean filter when operator is \"included\"", "it should build boolean filter when operator is \"excluded\"") (buildExistsClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry user.name does not exist
And one document has user.name and one does not
When the rule runs
Then an alert is created only for the document with user.name
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A multi-valued field is excluded when any one of its values matches

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry tags is blue
And one document has tags red and blue, and one document has tags red and green
When the rule runs
Then an alert is created only for the document with tags red and green
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A date value excludes the unit that it names, and only the first day for a month or year value

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Scenario Outline: "is" on a date field
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item with the entry event.start is <value>
  When the rule runs
  Then no alert is created for the documents dated within <covered>

  Examples:
    | value                    | covered                         |
    | 2026-09-30               | the whole day 2026-09-30        |
    | 2026-09-30T14            | the hour 14:00 to 14:59 UTC     |
    | 2026-09                  | the day 2026-09-01 only         |
    | 2026                     | the day 2026-01-01 only         |
    | 2026-09-30T14:00:00.123Z | that instant only               |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A nested entry excludes a document only when one nested object satisfies every inner entry

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build nested filter when operator is \"included\"", "it should build nested filter when operator is \"excluded\"", "it should build nested filter with mixed entry types") (buildNestedClause), partial: they cover the DSL clause, not the rule result.
```gherkin
Given an ES|QL rule over an index where groups is a nested field
And a nested exception entry with groups.name is ops and groups.role is admin
And one document has a single group with name ops and role admin
And one document has the name ops in one group and the role admin in another group
When the rule runs
Then an alert is created only for the document whose values are in different groups
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A value list that cannot be processed is reported on the rule and the other exceptions still apply

**Priority:** P1

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should filter in list types we do support", "it should filter out list types we don't support") (filterOutUnprocessableValueLists), partial: they cover the filter builder, not the warning shown on the rule.
```gherkin
Given an ES|QL rule with an exception item on a value list of an unsupported type
And a second exception item with the entry host.name is web-01
When the rule runs
Then the rule shows a warning that names the unprocessed value list
And no alert is created for the web-01 documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is not" on a field that exists nowhere excludes every document

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/utils/get_exception_items_for_rule.test.ts`: "gives an ES|QL rule the items on the source documents and the items on the output columns apart", "gives another rule type every item that does not say what it applies to, as it always did") (getExceptionItemsForRule), partial: they cover the split that sends every source item to the DSL filter, not the alerts of a running rule. 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › does not read the fields of the source indices, because the items say what they apply to"), partial: the executor does not read the source indices.
```gherkin
Scenario: An exclusive operator on a field that no document has
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item on the source documents with the entry missing.field is not x
  When the rule runs
  Then no alert is created for any document
  And the rule writes no trace message for the exceptions, because the rule has no item on the output columns

Scenario: The same exclusive operator in an item with a source field
  Given an exception item with the entries missing.field is not x and host.name is web-01
  When the rule runs
  Then no alert is created for the web-01 documents
  And the alerts for the other documents are created

Scenario: An inclusive operator on a field that no document has
  Given an exception item with the entry missing.field is x
  When the rule runs
  Then alerts are created for every document

Scenario: A nested entry on a path that is not mapped
  Given an exception item with a nested entry on ghost_nested, with the inner entry name is svc
  When the rule runs
  Then the rule fails with the Elasticsearch error "failed to find nested object under path [ghost_nested]", as it does today
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A field type that Elasticsearch rejects fails the rule and creates no alert

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Scenario Outline: Elasticsearch rejects the exception query
  Given an ES|QL rule whose query returns every document of the reference index
  And an exception item with the entry <field> <operator> <value>
  When the rule runs
  Then the rule status is failed with the Elasticsearch error
  And no alert is created

  Examples:
    | field       | operator | value        |
    | geo.loc     | is       | 41.12,-71.34 |
    | labels.team | matches  | re*          |
    | process.pid | matches  | 42*          |
  # The labels.team row fails the rule only on Elasticsearch before 9.7.
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The rule keeps creating alerts from the documents that the exceptions do not exclude when many documents are excluded

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule that reads a few hundred documents
And an exception item that excludes most of them
When the rule runs
Then alerts are created for the remaining documents, up to the maximum alerts per run
And no exclusion error is reported
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An expired exception item is not applied

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should remove all exception items that are expired", "it should filter out expired exceptions" (buildExceptionFilter, removeExpiredExceptions); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › expiry › drops an item that expired before the execution started, although it expires after the end of the time range", "exceptions at the end of the query › expiry › applies an item that expires after the execution started", "exceptions at the end of the query › does not read the output columns when the rule %s" (parameterized: no exceptions on the output columns, only an expired exception on the output columns)), partial: they cover the filter builder and the executor with mocked clients, not the rule result.
```gherkin
Given an ES|QL rule whose query returns every document of the reference index
And an exception item with the entry host.name is web-01 whose expiration date is in the past
When the rule runs
Then an alert is created for the web-01 documents

Scenario: The expiry is decided at the start of the execution
  Given an ES|QL rule with to: now-5m
  And an exception item on the output columns that expired 3 minutes before the execution started
  And a second item on a source field that expires 1 minute after the execution started
  When the rule runs
  Then the first item is not applied
  And no probe request is sent, because the only item on the output columns expired
  And the second item is applied
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Items of the rule's own list and of a shared list both apply

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule linked to its default exception list and to a shared exception list
And the default list excludes host.name web-01 and the shared list excludes host.name web-02
When the rule runs
Then no alert is created for the web-01 and web-02 documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A rule preview applies the exceptions

**Priority:** P1

**Automation coverage**: 1 API integration test (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/detections_response/detection_engine/rule_execution_logic/esql/trial_license_complete_tier/esql.ts`: "with exceptions › should apply exceptions"), partial: one "is" entry.
```gherkin
Given an ES|QL rule that is not yet saved
And an exception item with the entry host.name is web-01
When the user previews the rule
Then the preview alerts do not include the web-01 documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A field mapped with different types in two indices is matched per index by the DSL filter

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule over two indices where status is a keyword in one and a long in the other
And an exception item with the entry status is 200
When the rule runs
Then no alert is created for the documents with status 200 in either index
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Exceptions apply on a rule that uses alert suppression

**Priority:** P2

**Automation coverage**: 1 API integration test (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/detections_response/detection_engine/rule_execution_logic/esql/trial_license_complete_tier/esql_suppression.ts`: "with exceptions › should apply exceptions"), partial: one "is" entry on a rule with alert suppression.
```gherkin
Given an ES|QL rule with alert suppression on host.name
And an exception item with the entry host.name is web-01
When the rule runs
Then no alert is created for the web-01 documents
And alerts for other hosts are suppressed as configured
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Exceptions on computed columns</strong>: 44 scenarios (P0: 8, P1: 25, P2: 11)</summary>

In this area, an exception on a computed column or on a column of the output is an item with `applies_to: rule_result_fields` whose entries are written for the type that the query outputs for their column, and an exception on a source field is an item without `applies_to`.

#### Scenario: An exception on a STATS output column excludes only the matching alert rows

**Priority:** P0

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Given an ES|QL rule with the query FROM reference | STATS failures = COUNT(*) BY host.name | WHERE failures > 1
And an exception item with the entry failures is 3
And the web-01 host has three events and the web-02 host has two events
When the rule runs
Then no alert is created for web-01
And the alert for web-02 shows a failures value of 2
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on a renamed column excludes only that row and leaves the other rows unchanged

**Priority:** P0

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Given an ES|QL rule that groups by host.name and renames it with RENAME host.name AS target_host
And an exception item with the entry target_host is dc-01
When the rule runs
Then no alert is created for dc-01
And the alerts for the other hosts show the same values as without the exception
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on an EVAL column excludes the rows with that value

**Priority:** P0

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Given an ES|QL rule that adds a tier column with EVAL
And an exception item with the entry tier is gold
When the rule runs
Then no alert is created for the rows whose tier is gold
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is not" on a computed column excludes the rows with another value and the rows without a value

**Priority:** P0

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Given an ES|QL rule that adds a tier column with EVAL
And an exception item with the entry tier is not gold
And rows exist with tier gold, with tier silver and with no tier
When the rule runs
Then an alert is created only for the rows whose tier is gold
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is one of" on a computed column excludes the rows that hold any of the values

**Priority:** P0

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "tests the whole list with one call", "keeps the rows that match any value for \"is not one of\"", "uses the same call for a list of one value"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a tier column with EVAL
And an exception item with the entry tier is one of gold, silver
When the rule runs
Then no alert is created for the rows whose tier is gold or silver
And an alert is created for the other rows
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is" on a text computed column excludes the rows by the whole value and respecting case, as on a keyword column

**Priority:** P0

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a text column on the whole value and respecting case, as a keyword column", "escapes the value of a text column"), partial: the unit tests cover the generated clause. Real rules run through Kibana (a script that is not in the repository) excluded the documents in the examples.
```gherkin
Scenario Outline: "is" on a text computed column
  Given an index with a text field message and the documents "Connection to good.com failed", "GOOD morning", "Good.com", "other thing", "GOOD.COM" and "good.com"
  And an ES|QL rule with the query FROM logs-* METADATA _id | EVAL msg = message
  And an exception item with the entry msg is <value>
  When the rule runs
  Then no alert is created for <excluded>
  And alerts are created for the other documents

  Examples:
    | value    | excluded      |
    | good.com | "good.com"    |
    | GOOD.COM | "GOOD.COM"    |
    | Good.com | "Good.com"    |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A shared list with source items and output-column items applies each item in the right place, and a query rule drops the output-column items and warns

**Priority:** P0

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/utils/get_exception_items_for_rule.test.ts`: "gives an ES|QL rule the items on the source documents and the items on the output columns apart", "does not give another rule type the items that apply to the rule result fields, and returns them as ignored", "gives another rule type every item that does not say what it applies to, as it always did") (getExceptionItemsForRule), partial: they cover the split of the items, not the alerts. 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › appends the exceptions on the output columns to the query, before the limit", "exceptions at the end of the query › sends the data tier filter and the exception filter with the probe, as the real request does"), partial: the unit tests mock Elasticsearch.
```gherkin
Given a shared list with three items
  | item                              | applies_to           |
  | user.name is vuln-scanner         | absent               |
  | host.name is web-09               | absent               |
  | target_host is dc-01 (keyword)    | rule_result_fields  |
And an ES|QL rule linked to the list that groups by host.name, renames it to target_host and counts distinct users
And a custom query rule linked to the same list
When the ES|QL rule runs
Then the vuln-scanner events and the web-09 documents are excluded before the count
And no alert is created for dc-01
And the DSL filter of the request has no condition on target_host

When the query rule runs
Then the vuln-scanner and the web-09 documents create no alert
And the item on target_host is dropped, with no error
And the rule shows the warning that names the item on target_host (status partial failure)
And alerts are created for the dc-01 documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A rule that is not an ES|QL rule warns about the items on the output columns that it does not apply

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/utils/build_ignored_exception_items_warning.test.ts`: "returns no warning when no item was ignored", "names a single ignored item", "names every ignored item in one warning", "names the first 5 items and counts the others", "names the first 5 items and counts the sixth as 1 more") (buildIgnoredExceptionItemsWarning), partial: they cover the text. 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/utils/get_exception_items_for_rule.test.ts`: "does not give another rule type the items that apply to the rule result fields, and returns them as ignored", "does not return an item that expired before the execution started as ignored, so that it adds no warning", "leaves the expired items of an ES|QL rule to the executor, which removes them") (getExceptionItemsForRule), partial: they cover the split, not the status of the rule. A run by hand on a custom query rule showed the status succeeded for an expired item and the warning for an item that expires in 2027. No API integration test checks the warning on a running rule. A run by hand on a custom query rule showed the warning in the last execution (status partial failure) and the alert of the document that the ignored items would have excluded.
```gherkin
Given a detection list with two items on the output columns
  | item   | item_id | entry                  |
  | Item A | item_a  | risk is low            |
  | Item B | item_b  | count exists           |
And a custom query rule linked to the list, with a source index that has a document
When the rule runs
Then the last execution has the status partial failure
And its message is 'The rule did not apply these exception items. They apply to computed columns, which only ES|QL rules have:' followed by the paragraphs '- "Item A" (Item ID: item_a, List ID: <list_id>):' with the line '  risk is "low"' and '- "Item B" (Item ID: item_b, List ID: <list_id>):' with the line '  count exists'
And the rule creates the alert of the document

Given the same rule and no index that matches
When the rule runs
Then the run does not execute and the rule shows no warning about the items

Given the same list with 7 items on the output columns
When the rule runs
Then the warning names the first 5 items and ends with the line "And 2 more exception items."

Given the same rule linked to a list that has only source items
When the rule runs
Then the rule shows no warning about the items

Given a custom query rule linked to a list whose only item is on rule_result_fields and expired before the execution started
When the rule runs
Then the last execution has the status succeeded and no warning
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is not one of" on a computed column excludes the rows that hold none of the values

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "tests the whole list with one call", "keeps the rows that match any value for \"is not one of\"", "uses the same call for a list of one value"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a tier column with EVAL
And an exception item with the entry tier is not one of gold, silver
When the rule runs
Then alerts are created only for the rows whose tier is gold or silver
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "matches" on a keyword computed column excludes the rows whose whole value fits the pattern

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "uses MV_LIKE on a keyword column", "keeps the rows that match for \"does not match\"", "keeps the escaping of %s that the DSL applies" (parameterized)), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a tier column of type keyword with EVAL
And an exception item with the entry tier matches go*
When the rule runs
Then no alert is created for the rows whose tier starts with go
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "does not match" on a keyword computed column excludes the rows whose value does not fit the pattern

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "uses MV_LIKE on a keyword column", "keeps the rows that match for \"does not match\"", "keeps the escaping of %s that the DSL applies" (parameterized)), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a tier column of type keyword with EVAL
And an exception item with the entry tier does not match go*
When the rule runs
Then alerts are created only for the rows whose tier starts with go
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "exists" on a computed column excludes the rows that have a value

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "excludes the rows where the column is not null", "keeps the rows where the column is not null for \"does not exist\"", "is supported on a text column"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a bonus column that is empty for some rows
And an exception item with the entry bonus exists
When the rule runs
Then an alert is created only for the rows whose bonus is empty
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "does not exist" on a computed column excludes the rows that are empty

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "excludes the rows where the column is not null", "keeps the rows where the column is not null for \"does not exist\"", "is supported on a text column"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a bonus column that is empty for some rows
And an exception item with the entry bonus does not exist
When the rule runs
Then an alert is created only for the rows that have a bonus
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is" works on each supported computed column type

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Scenario Outline: "is" on a computed column
  Given an ES|QL rule whose query adds a column of type <type> with EVAL
  And an exception item with the entry that column is <value>
  When the rule runs
  Then no alert is created for the rows that hold <value>
  And an alert is created for the other rows
  And the final query tests the column with MV_CONTAINS(column, <written as>)

  Examples:
    | type          | value                | written as                              |
    | keyword       | good.com             | "good.com"                              |
    | integer       | 42                   | TO_INTEGER("42")                        |
    | long          | 9000000000           | TO_LONG("9000000000")                   |
    | long          | -9223372036854775808 | TO_LONG("-9223372036854775808")         |
    | unsigned_long | 18446744073709551615 | TO_UNSIGNED_LONG("18446744073709551615") |
    | boolean       | true                 | true                                    |
    | ip            | 10.0.0.1             | TO_IP("10.0.0.1")                       |
    | version       | 1.2.3                | TO_VERSION("1.2.3")                     |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A date value on a computed date column excludes the unit that it names

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "rounds %s to the unit of the value, as the DSL does" (parameterized), "uses the last nanosecond as the upper bound of a date_nanos column", "compares an exact instant when the value has a fraction", "compares the instant in UTC when the value has a fraction and an offset", "keeps the rows in the rounded range for \"is not\""), partial: the unit tests cover the generated clause.
```gherkin
Scenario Outline: "is" on a computed date column
  Given an ES|QL rule whose query adds a date column with EVAL
  And an exception item with the entry that column is <value>
  When the rule runs
  Then no alert is created for the rows dated within <covered>

  Examples:
    | value                    | covered                     |
    | 2026-09-30               | the whole day 2026-09-30    |
    | 2026-09-30T14            | the hour 14:00 to 14:59 UTC |
    | 2026-09                  | the day 2026-09-01 only     |
    | 2026-09-30T14:00:00.123Z | that instant only           |
    | 2026-09-30T16:05:09+02:00 | the second 14:05:09 UTC    |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "is one of", "is not" and "is not one of" on a text computed column behave as on a keyword column for multi-valued, missing and mixed-case values

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "writes the list of a text column as one call, as a keyword column"), partial: the unit test covers the generated clause.
```gherkin
Scenario Outline: Operators on a text computed column
  Given an ES|QL rule that makes the text field message available as msg with EVAL msg = message
  And an exception item with the entry msg <operator> <value>
  And documents exist with "Connection to Good.com failed", "good.com", "bad.com", the values "x" and "to good.com" in one document, and no message
  When the rule runs
  Then the excluded documents are the ones that the same entry excludes on a keyword field with the same values

  Examples:
    | operator        | value        |
    | is one of       | bad.com, x   |
    | is not          | good.com     |
    | is not one of   | bad.com, x   |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item with several entries on computed columns combines them with AND, including an entry with an exclusive operator

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "combines the entries with AND", "negates only the excluded entries when an item has several", "quotes column names that are not plain identifiers"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a tier column and a bonus column with EVAL
And one exception item with the entries tier is not gold and bonus exists
When the rule runs
Then no alert is created for the rows that do not have tier gold and that have a bonus
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item on the output columns tests every entry on the columns of the output, including one named like a source field

**Priority:** P1

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "writes an item whose columns the query outputs with the declared types"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "combines the entries with AND"), partial: the unit tests cover the resolution against the output columns and the clause, not the alerts.
```gherkin
Given an ES|QL rule that outputs host.name and a computed tier column
And one exception item on the output columns with the entries host.name is web-01 and tier is gold
And rows exist with web-01 and tier gold, with web-01 and tier silver, and with db-01 and tier gold
When the rule runs
Then no alert is created for the row with host.name web-01 and tier gold
And alerts are created for the other two rows
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The exception stage works when the query ends with SORT and LIMIT

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › appends the exceptions on the output columns to the query, before the limit"), partial: the unit test mocks Elasticsearch.
```gherkin
Given an ES|QL rule whose query ends with SORT failures DESC and LIMIT 5
And an exception item on a computed column
When the rule runs
Then the excluded rows are not in the alerts
And the alerts follow the sort order of the query
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A LIMIT in the rule query applies before an exception on a computed column and the rule can return fewer alerts than the LIMIT

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with the query FROM reference | STATS failures = COUNT(*) BY host | RENAME host AS target_host | SORT failures DESC | LIMIT 5
And an exception item with the entry target_host is the host with the most failures
When the rule runs
Then the rule creates 4 alerts
And no alert is created for the host with the most failures
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on a source field applies before the LIMIT and the rule still returns as many alerts as the LIMIT

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with the query FROM reference | STATS failures = COUNT(*) BY host | SORT failures DESC | LIMIT 5
And an exception item on the source documents with the entry host is the host with the most failures
When the rule runs
Then the rule creates 5 alerts
And the alerts are the next five hosts by failures
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A rule with more rows than the maximum alerts still creates the allowed number of alerts after the exceptions

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule whose query returns more rows than the maximum alerts per run
And an exception item on a computed column that excludes some of those rows
When the rule runs
Then the number of alerts equals the maximum alerts per run
And none of the alerts is an excluded row
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A row with no value in the computed column is kept by "is"

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compares a keyword column with a string literal", "keeps the rows that match the comparison for \"is not\"", "escapes quotes, backslashes and line breaks in the literal", "casts the value for a %s column: %s" (parameterized)), partial: the unit tests cover the generated clause. A script run against a live Elasticsearch (not in the repository) excluded the expected rows for 27 operator and type cases.
```gherkin
Given an ES|QL rule that adds a tier column that is empty for some rows
And an exception item with the entry tier is gold
When the rule runs
Then an alert is created for the rows whose tier is empty
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Many exception items are joined with AND in one WHERE stage

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "puts one item in one WHERE stage without parentheses", "joins the items with AND and parentheses in one WHERE stage", "keeps the order of the items", "accepts the comparisons that the limit allows, in one stage"), partial: the unit tests check the text of the stage, not the rows that remain.
```gherkin
Given an ES|QL rule with 100 exception items on computed columns, each an "is one of" with 100 values
And a document that matches the last item
When the rule runs
Then the rule runs without an error
And no alert is created for that document
And the final query in the request trace has one WHERE stage
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Items that need more than 500 left parentheses are written as several WHERE stages in their order

**Priority:** P1

**Automation coverage**: 6 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "starts a new stage when the next item would take the stage above the limit of left parentheses", "counts the parentheses that wrap the items of a stage", "keeps the order of the items across the stages", "writes an item that has the most parentheses that a stage allows alone in one stage", "does not count the parentheses of a value", and the three tests of "countLeftParentheses"), partial: the unit tests check the text of the stages, not the rows that remain on a stack whose Elasticsearch has the limit.
```gherkin
Given an ES|QL rule on a stack whose Elasticsearch rejects more than 500 left parentheses in a pipeline step
And 200 exception items on a computed keyword column, each with one "is" entry
And a document that matches the first item and a document that matches the last item
When the rule runs
Then the rule runs without an error
And no alert is created for either document
And the final query in the request trace has 2 WHERE stages
And the first stage holds the first 166 items and the second stage holds the other 34, in the order of the items
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item that needs more than 500 left parentheses on its own fails the rule and names the item

**Priority:** P2

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports an item that needs more left parentheses than a stage allows, and names it"), partial: the unit test checks the reason, not the status of a rule.
```gherkin
Given an ES|QL rule that outputs a keyword column
And an exception item on computed columns with 170 entries, each "does not match" on that column
When the rule runs
Then the rule fails before the query runs, as a user error
And no alert is created
And the message names the item, says that it needs more than 500 left parentheses in one stage of the query, and tells the user to remove entries or values from that exception item

Given an ES|QL rule whose query adds an ip column with EVAL
And an exception item with that column is one of 170 CIDR values, each written as a range with 3 left parentheses
When the rule runs
Then the rule fails before the query runs, as a user error, with the same message
And the same item with 160 CIDR values runs and excludes the rows in those ranges
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A CIDR value on a computed ip column excludes every address in the range, including multi-valued columns

**Priority:** P1

**Automation coverage**: 10 unit tests (`x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/ip_range.test.ts` and `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "gives the first and the last address of the IPv4 value %s" (parameterized), "gives the first and the last address of the IPv6 value %s" (parameterized), "does not accept %s" (parameterized), "writes a CIDR value as a range of addresses, so any value of a multi-valued column can match", "ignores the bits of the address after the prefix, as Elasticsearch does", "keeps the rows in the range for \"is not\"", "writes an IPv6 prefix as a range", "mixes addresses and ranges in an \"is one of\" list"), partial: the unit tests cover the generated clause. A script against a live Elasticsearch (not in the repository) compared 19 CIDR cases (IPv4, IPv6, unaligned prefixes, multi-valued and missing values, "is not", "is one of") with the DSL, and the excluded documents were the same in all of them.
```gherkin
Given an ES|QL rule whose query adds an ip column with EVAL
And an exception item with the entry that column is 10.0.0.0/24
And documents exist with 10.0.0.77, with 10.0.1.5, with two addresses of which one is 10.0.0.9, and with no address
When the rule runs
Then no alert is created for the documents with an address in 10.0.0.0/24, including the one with two addresses
And alerts are created for the other documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A date value on a computed date_nanos column excludes the unit that it names

**Priority:** P2

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "rounds %s to the unit of the value, as the DSL does" (parameterized), "uses the last nanosecond as the upper bound of a date_nanos column", "compares an exact instant when the value has a fraction", "compares the instant in UTC when the value has a fraction and an offset", "keeps the rows in the rounded range for \"is not\""), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule whose query adds a date_nanos column with EVAL
And an exception item with the entry that column is 2026-09-30
When the rule runs
Then no alert is created for the rows dated on 2026-09-30, up to the last nanosecond of the day
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A multi-valued computed column is excluded when any value matches

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule that adds a multi-valued column with EVAL and MV_APPEND
And an exception item with the entry that column is blue
When the rule runs
Then no alert is created for the rows whose column holds blue among its values
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A column name with a hyphen or a dot can be used in an exception

**Priority:** P2

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "combines the entries with AND", "negates only the excluded entries when an item has several", "quotes column names that are not plain identifiers"), partial: the unit tests cover the generated clause.
```gherkin
Given an ES|QL rule that adds a column named risk-score
And an exception item with the entry risk-score is 75
When the rule runs
Then no alert is created for the rows whose risk-score is 75
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An aggregating rule with alert suppression applies the exception to the aggregated rows

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with a STATS query and alert suppression on host.name
And an exception item on a STATS output column
When the rule runs twice
Then the excluded rows create no alert in either run
And the remaining rows are suppressed as configured
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on a computed column excludes rows before alert suppression: they create no alert and are not counted as suppressed

**Priority:** P1

**Automation coverage**: 1 API integration test (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/detections_response/detection_engine/rule_execution_logic/esql/trial_license_complete_tier/esql_suppression.ts`: "with exceptions › on a column that the query computes › should create no alert for the rows that the exception excludes and not count them as suppressed"), 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › with alert suppression › applies the exceptions at the end of the query and gives the suppression the rows that remain", "exceptions at the end of the query › with alert suppression › fails the rule before the query runs when an exception has a value that cannot be written, as it does without suppression"), and the script `esql_exceptions_suppression.mjs` (scenario 1), partial: the unit tests mock Elasticsearch, and the API integration test is written but has not been run yet.
```gherkin
Given an ES|QL rule with the query "FROM idx METADATA _id | EVAL tier = TO_UPPER(tier_src) | KEEP _id, doc, host, user, tier"
And alert suppression on host, per rule execution
And the exception items "tier is GOLD" (on the output columns) and "user is svc" (on the source documents)
And host-a has 4 rows with tier GOLD
And host-b has 3 rows with tier SILVER
And host-c has 2 rows with tier SILVER and 1 row with tier GOLD
And host-d has 2 rows with user svc
And host-e has 1 row with user svc and 1 row with user bob
When the rule runs
Then host-a and host-d have no alert
And host-b has one alert with 2 suppressed documents
And host-c has one alert with 1 suppressed document, because the excluded row is not counted
And host-e has one alert with 0 suppressed documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A rule with alert suppression over a time window applies the exception on every run

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario. The script `esql_exceptions_suppression.mjs` (scenario 2) runs it against a live stack.
```gherkin
Given the rule and the exception items of the previous scenario, with alert suppression on host over 30 minutes
And a first run that created alerts for host-b, host-c and host-e
When 2 rows with tier GOLD arrive for host-a, 1 SILVER and 1 GOLD row for host-b, 1 GOLD row for host-c, 1 SILVER row for host-e, and 1 SILVER and 1 GOLD row for host-f
And the rule runs again
Then host-a still has no alert
And the alert of host-b has 3 suppressed documents, because only the SILVER row is added
And the alert of host-c is unchanged
And the alert of host-e has 1 suppressed document
And host-f has a new alert with 0 suppressed documents
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An exception on a double column applies for "exists" only

**Priority:** P1

**Automation coverage**: 6 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "double columns › does not apply \"%s\", because a float is widened and an equality can miss the value", "double columns › still applies \"exists\"", "double columns › does not apply \"is\" on a double column, whatever the value" (the first one is parameterized); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "columns that the query outputs with a type that the item cannot be written for › throws before the query runs when an operator is not supported on the type that the query outputs"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/entry_column_type_problem.test.ts`: "does not support %s on a double column" (parameterized); `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "createExceptionListItem › does not check the values against a type, because the type of the column is only known when the rule runs"), partial: the unit tests cover the compiler, the failure with mocked clients and the save, not a float field in a running rule.
```gherkin
Scenario Outline: Operators on a double column
  Given an ES|QL rule whose query groups a float field with STATS ... BY g = f, which outputs g as a double
  And an exception item on the output columns with the entry g <operator> <value>
  When the user saves the item through the API
  Then the item is saved
  When the rule runs
  Then <result>

  Examples:
    | operator      | value | result                                                                                   |
    | is            | 0.1   | the rule fails before the query runs: "is" is not supported on a double column           |
    | is not        | 0.1   | the rule fails, as for "is"                                                              |
    | is one of     | 0.1   | the rule fails before the query runs: "is one of" is not supported on a double column    |
    | is not one of | 0.1   | the rule fails, as for "is one of"                                                       |
    | exists        |       | the rows with a value in g are excluded                                                  |

Scenario: The failure for "is" on a double column
  Given the saved item with the entry g is 0.1
  When the rule runs
  Then the message starts with "Cannot apply the following exception items:"
  And the message names the item, its list and the field g
  And the failure is a user error
  And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Placement follows applies_to: a source item and an item on the output columns with the same name test different values

**Priority:** P0

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/utils/get_exception_items_for_rule.test.ts`: "gives an ES|QL rule the items on the source documents and the items on the output columns apart", "gives another rule type every item that does not say what it applies to, as it always did"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › does not read the fields of the source indices, because the items say what they apply to"), 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "writes an item whose columns the query outputs with the declared types"), partial: the unit tests cover the split of the items and the absence of a field lookup with mocked clients, not the alerts.
```gherkin
Scenario Outline: A query that redefines a source field
  Given an index with a keyword field name that holds "web01", "DB02" and "app03"
  And an ES|QL rule with the query FROM logs METADATA _id | EVAL name = TO_UPPER(name)
  And an exception item with name is <value> and <applies_to>
  When the rule runs
  Then no alert is created for <excluded>
  And the rule sends a probe request only when the item applies to the output columns

  Examples:
    | applies_to                                         | value | excluded                                       |
    | no applies_to (an item created before the change)  | web01 | "web01", by its source value                   |
    | no applies_to (an item created before the change)  | APP03 | no document, because the source holds "app03"  |
    | applies_to rule_result_fields                    | APP03 | "app03", because the column holds "APP03"      |
    | applies_to rule_result_fields                    | web01 | no document, because the column holds "WEB01"  |

Scenario: A source item on a field that the query turns into another type
  Given the query FROM logs METADATA _id | EVAL name = TO_IP(name)
  And an exception item on the source documents with name is bogus
  When the rule runs
  Then the rule does not fail
  And the item is in the DSL filter, and the rule writes no trace message for the exceptions

  Given an exception item on the output columns with name is bogus
  When the user saves the item through the API
  Then the item is saved, because the API does not check the value
  When the rule runs
  Then the rule fails as a user error before the query runs, because "bogus" cannot be written for a column of type ip

Scenario: An aggregation
  Given the query FROM logs | STATS n = COUNT(*) BY host.name
  And an exception item on the source documents with host.name is dc-01
  When the rule runs
  Then the item is applied in the DSL filter, before the aggregation, and only there

  Given an exception item on the output columns with host.name is dc-01
  When the rule runs
  Then the aggregation counts the dc-01 documents
  And the final query has a WHERE stage that removes its row
  And no alert is created for dc-01
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A nested exception stays in the DSL filter, even when the query creates a column named like its path

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "it should build nested filter when operator is \"included\"", "it should build nested filter when operator is \"excluded\"", "it should build nested filter with mixed entry types") (buildNestedClause), 1 unit test (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "rejects an item with os_types, a value list and a nested entry"), partial: the unit tests cover the DSL clause and the refusal when the item is saved, not the rule result.
```gherkin
Given an index where nested_user is a nested field with the keyword field name
And one document holds nested_user with the objects [{"name": "svc"}, {"name": "bob"}] and another holds [{"name": "alice"}]
And an exception item on the source documents with a nested entry on nested_user whose inner entry is name is svc
When the rule runs with the query FROM logs | EVAL nested_user = "x" | STATS c = COUNT(*) BY nested_user
Then the item stays in the DSL filter and the document with the svc object is excluded before the STATS
And the final query has no WHERE stage for the item
And the rule writes no trace message for the exceptions

Given the same rule without a column named nested_user
When the rule runs
Then the result is the same

Given an exception item on the output columns with a nested entry on nested_user
When the user saves the item
Then the API refuses it because the entry has the type "nested"
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A column named with a reserved word is quoted

**Priority:** P2

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "column names that are reserved words › quotes %s, which ES|QL does not accept as an unquoted column name" (parameterized)), partial: the unit test covers the compiler.
```gherkin
Given an ES|QL rule whose query defines a column with the name `first` (quoted in the query)
And an exception item with first is drop-me
When the rule runs
Then the rule succeeds
And the final query has MV_CONTAINS(`first`, "drop-me") with the name quoted
And the row that holds drop-me is excluded
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A comment at the end of the rule query does not swallow the exception stages

**Priority:** P2

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "toEndStageQuerySuffix › joins the items with AND and parentheses in one WHERE stage" (the stage starts on a new line); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "appends the items to the query as one WHERE stage on a new line, so a comment at the end of the rule query does not swallow it"), partial: the unit tests cover how the query is written.
```gherkin
Given an ES|QL rule whose query ends with a // comment on its last line
And an exception item on a computed column
When the rule runs
Then the appended WHERE stage starts on a new line
And the probe ends with a new line and LIMIT 0
And the row that the exception matches is excluded
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: After MV_EXPAND, an exception on a computed column excludes the row and an exception on the source field excludes the document

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given a document with t = ["x", "bad.com"] and the query FROM logs | MV_EXPAND t | EVAL c = t
When the rule runs with an exception on the source field t that is bad.com
Then neither row of the document creates an alert

When the rule runs with an exception on the computed column c that is bad.com
Then the row with bad.com is excluded
And the row with x creates an alert
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A keyword field with a normalizer differs between the DSL filter and a computed column

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given a keyword field k with a lowercase normalizer that holds ABC
And the query FROM logs | STATS c = COUNT(*) BY x = k
When the rule runs with an exception on the source field k that is ABC
Then the document is excluded before the aggregation

When the rule runs with an exception on the computed column x that is ABC
Then the row is not excluded, because x holds abc
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A date format that the compiler does not write is saved by the API and fails the rule

**Priority:** P2

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports the date value %s on a %s column that the compiler does not write" (parameterized, including `2026-09-30Z` and the hour or minute only forms on `date_nanos`); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "values that cannot be written for the type of the column › throws before the query runs"), partial: the unit tests cover the compiler and the failure with mocked clients.
```gherkin
Scenario Outline: Format that Elasticsearch rejects for the default date format
  Given an ES|QL rule whose query adds a column of type <type> with EVAL
  And an exception item on the output columns with that column is <value>
  When the user saves the item through the API
  Then the item is saved
  When the rule runs
  Then the rule fails as a user error before the query runs
  And the message names the item, the value and the field
  And no alerts are created

  Examples:
    | type       | value            |
    | date       | 2026-09-30Z      |
    | date       | 2026Z            |
    | date_nanos | 2026-09-30T14    |
    | date_nanos | 2026-09-30T14:05 |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: More than 200 comparisons fail the rule, name the limit and the largest items

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "accepts the comparisons that the limit allows, in one stage", "tells how many comparisons are needed and names the exception items with the most"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "fails the rule, and says how to reduce the exceptions, when they need more comparisons than allowed"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "fails the rule as a user error, without running the query, and names the limit when the exceptions do not fit in the query"), partial: the unit tests use mocked clients.
```gherkin
Given an ES|QL rule whose query adds an ip column with EVAL
And an exception item with that column is one of 60 CIDR values
When the rule runs
Then the rows in those ranges are excluded

Given an exception item with that column is one of 250 CIDR values
When the rule runs
Then the rule fails as a user error before the query runs
And the message says that the exceptions need 250 comparisons and that at most 200 are allowed
And the message names the item with the most comparisons
And the message tells the user to remove values or items, and that splitting an item does not help
And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A text column is compared the same after STATS, LIMIT and MV_EXPAND

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "writes the items of a text column as the items of a keyword column, and joins several items in one stage"), partial: the unit test uses a mocked Elasticsearch client and does not run the commands of the examples. Real rules run through Kibana (a script that is not in the repository) gave the same result with a `LIMIT 100` after the `EVAL`.
```gherkin
Scenario Outline: Query with commands after which the exception WHERE stage still runs
  Given an index with a text field message and the documents "Connection to good.com failed", "GOOD morning" and "good.com"
  And an ES|QL rule with the query <query>
  And an exception item on the output columns with the entry msg is "good.com"
  When the rule runs
  Then the trace message of the exceptions lists the item as applied, with the entry msg is "good.com"
  And no alert is created for the row of "good.com"
  And alerts are created for the other rows
  And the rule does not fail

  Examples:
    | query                                                                         |
    | FROM logs-* \| STATS n = COUNT(*) BY msg = message                            |
    | FROM logs-* \| STATS n = COUNT(*) BY message \| EVAL msg = message            |
    | FROM logs-* \| EVAL msg = message \| LIMIT 100                                 |
    | FROM logs-* \| EVAL msg = message \| MV_EXPAND tags                            |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "matches" and "does not match" on a text computed column compare the whole value and respect case, as on a keyword column

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "compiles \"matches\" on a text column on the whole value, as a keyword column"), partial: the unit test covers the generated clause. Real rules run through Kibana (a script that is not in the repository) excluded the documents in the examples.
```gherkin
Scenario Outline: Wildcard exception on a text computed column
  Given an index with a text field message and the documents "Connection to good.com failed", "GOOD morning", "Good.com", "other thing", "GOOD.COM" and "good.com"
  And an ES|QL rule with the query FROM logs-* METADATA _id | EVAL msg = message
  And an exception item with the entry msg matches <pattern>
  When the rule runs
  Then no alert is created for <excluded>
  And alerts are created for the other documents

  Examples:
    | pattern | excluded                      |
    | good*   | "good.com"                    |
    | GOOD*   | "GOOD morning" and "GOOD.COM" |
    | *good.com* | "Connection to good.com failed" and "good.com" |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A text source field and a computed text column can exclude different documents for the same exception

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an index with a text field message and the documents "Connection to good.com failed" and "good.com"
And an ES|QL rule A with the query FROM logs-* METADATA _id and an exception item with the entry message is "good.com"
And an ES|QL rule B with the query FROM logs-* METADATA _id | RENAME message AS msg and an exception item with the entry msg is "good.com"
When both rules run
Then rule A creates no alert for either document, because the DSL filter compares the analyzed text
And rule B creates no alert for "good.com" only
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Items that are not applied or refused, and how they are reported</strong>: 16 scenarios (P0: 1, P1: 11, P2: 4)</summary>

In this area, each scenario says the type that the query outputs for a column when the type matters. The exceptions API saves an item on the output columns with any value and any operator. "Stored without the API validation" means an item that is written straight to the saved object, which the exceptions API would refuse (a `list` or `nested` entry, `os_types`).

#### Scenario: A value that does not fit the column type is saved by the API and fails the rule

**Priority:** P0

**Automation coverage**: 16 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports the value of a %s column that cannot be written: %s", "reports a value that cannot be written together with the entries that are skipped for another reason", "reports the value that cannot be written of each entry", "reports every value of a list that cannot be written, and none of the valid ones" (the first one is parameterized); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "reports each value that cannot be written for the type of its column, and does not write the item"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "values that cannot be written for the type of the column › throws before the query runs", "values that cannot be written for the type of the column › does not report it as an inspection failure or as an applied exception", "values that cannot be written for the type of the column › names every item with an invalid value"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/invalid_exception_values_error.test.ts`: "names the item with its id and list, then its problem", "writes the problems of an item once under the item, in order", "names the first 5 items and counts the others", "writes the first 3 problems of an item and counts the others"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › fails the rule as a user error, without running the query, when an exception has a value that cannot be written for its column", "exceptions at the end of the query › fails the rule as a user error, without running the query, when a value cannot be written for the type that the query outputs for its column"; `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "createExceptionListItem › does not check the values against a type, because the type of the column is only known when the rule runs"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/validate_item.test.ts`: "items that apply to the ES|QL output columns › does not check the values against a type, because the type of the column is only known when the rule runs"), 1 API integration test that is written and has not been run (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/lists_and_exception_lists/exception_lists_items/trial_license_complete_tier/items/applies_to_exception_list_items.ts`: "items that apply to the ES|QL output columns › do not check the values against a type, because the rule reads the type of each column from its query"), partial: the unit tests use mocked clients, not a running rule.
```gherkin
Scenario Outline: The API saves a value that does not belong to the column type
  Given an ES|QL rule whose query adds a column of type <type> with EVAL
  And an exception item on the output columns with the entry that column is <value>
  When the user saves the item through the API
  Then the item is saved with the value as it was sent

  Examples:
    | type    | value       |
    | ip      | bogus       |
    | ip      | 10.0.0.0/33 |
    | integer | many        |
    | boolean | TRUE        |

Scenario Outline: The rule fails for that item
  Given the saved item with the entry that column is <value>, on a rule whose query outputs the column with the type <type>
  When the rule runs
  Then the rule status is failed before the query runs
  And the message starts with "Cannot apply the following exception items:"
  And the message names the item, its list, the value, the column type and the field
  And the failure is a user error
  And no alerts are created
  And no trace message for the exceptions is written for the run

  Examples:
    | type    | value       |
    | ip      | bogus       |
    | ip      | 10.0.0.0/33 |
    | integer | many        |
    | boolean | TRUE        |

Scenario: More than 5 reasons that an item cannot be used
  Given 7 exception items on the output columns, each with a value that cannot be written for the type of its column
  When the rule runs
  Then the message names the first 5 reasons and then says "and 2 more"

Scenario: An item with several invalid values
  Given one exception item with an "is one of" entry that has 2 values that cannot be written for the type of its column
  When the rule runs
  Then the message names the item once for each value. Each one counts as a reason of the 5

Scenario: The same value on a source field
  Given an ES|QL rule over an index with an ip field f
  And an exception item on the source documents with the entry f is one of 10.0.0.9 and bogus
  When the rule runs
  Then the rule status is failed with the message "'bogus' is not an IP string literal"
  And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A value that the DSL filter accepts and the compiler does not write is saved by the API and fails the rule

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports the value of a %s column that the DSL accepts and the compiler does not write: %s", "reports the date value %s on a %s column that the compiler does not write" (both parameterized); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "values that cannot be written for the type of the column › throws before the query runs"; `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "createExceptionListItem › does not check the values against a type, because the type of the column is only known when the rule runs"), partial: the unit tests use mocked clients, not a running rule.
```gherkin
Scenario Outline: Value that is accepted by the DSL filter
  Given an ES|QL rule whose query adds a column of type <type> with EVAL
  And an exception item on the output columns with the entry that column is <value>
  When the user saves the item through the API
  Then the item is saved
  When the rule runs
  Then the rule fails as a user error before the query runs
  And the message names the item, the value and the field
  And no alerts are created

  Examples:
    | type    | value                     |
    | integer | 2147483648                |
    | integer | 1e3                       |
    | long    | 1e3                       |
    | long    | -9223372036854775809      |
    | ip      | ::/0                      |
    | date    | 1759240800000             |
    | ip      | fe80::1%eth0/64           |
    | version | 99999999999999999999.1.1  |
    | version | x.y                       |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item with an entry that has an inclusive operator on a column that the query does not output is not applied and warns the rule

**Priority:** P1

**Automation coverage**: 8 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "skips an item with an entry that has an inclusive operator on a column that the query does not output, because it never matches", "skips an item with an inclusive entry on a column that the query does not output, even when another entry has an exclusive operator on one", "reports each inclusive entry on a column that the query does not output", "treats a column of the type null as a column that the query does not output"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "items on a column that the query does not output › skips an item with an inclusive entry on it, warns, and does not fail the rule", "items on a column that the query does not output › treats a column that the query outputs with the type null as a column that it does not output"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_absent_column_warnings.test.ts`: "warns about an item that is skipped because it can never match", "names the first 5 items and counts the others"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › warns on the rule when an item is skipped, left out or excludes every row"), partial: the unit tests mock the answers of Elasticsearch. This scenario was also run on a local stack.
```gherkin
Scenario: A column that the query does not output
  Given an ES|QL rule with STATS failures = COUNT(*) BY user.name
  And an exception item on the output columns with the entries failures is 3 and missing.field is x
  When the rule runs
  Then the rule does not fail, and its status is partial failure
  And the warning says: The rule skipped these exception items. A condition on a column that the query does not output can never be true:
  And the next paragraph is - "<name>" (Item ID: <item_id>, List ID: <list_id>): with the lines failures is "3" and missing.field is "x": the query does not output this column.
  And the trace message of the exceptions does not list the item
  And no alert is excluded by that item

Scenario: A source field that the query drops
  Given the same rule
  And an exception item on the output columns with the entries host.name is web-01 and failures is 3
  When the rule runs
  Then the item is skipped, and the rule shows the warning

Scenario: A column of the type null
  Given an ES|QL rule with the query FROM logs | EVAL risk = NULL
  And an exception item on the output columns with the entry risk is low
  When the rule runs
  Then the item is not applied, and the rule shows the warning

Scenario: The inclusive entry decides
  Given an exception item with the entries failures is 3, missing.field is not x and other.missing is y
  When the rule runs
  Then the item is skipped because of other.missing
  And no alert is excluded by that item

Scenario: Six items
  Given six items that are skipped for a column that the query does not output
  When the rule runs
  Then the warning names the first five, one for each line, and ends with the line and 1 more
  And with seven items it ends with the line and 2 more
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An entry with an exclusive operator on a column that the query does not output is left out of the item, and the rule warns

**Priority:** P1

**Automation coverage**: 4 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "leaves out an entry with an exclusive operator on a column that the query does not output, because it is true for every row", "does not check the entries that it left out, and still fails for the entries on columns that the query outputs"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "items on a column that the query does not output › leaves out an exclusive entry on it, applies the other entries of the item, and warns"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_absent_column_warnings.test.ts`: "warns about the entries that were left out"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › warns on the rule when an item is skipped, left out or excludes every row"), partial: the unit tests use "is not" only and mocked clients. This scenario was also run on a local stack.
```gherkin
Scenario Outline: The entry with an exclusive operator is true for every row
  Given an ES|QL rule with STATS failures = COUNT(*) BY user.name
  And an exception item on the output columns with the entries failures is 3 and missing.field <operator> (with the value x when the operator takes one)
  When the rule runs
  Then the final query ends with a stage that tests only failures
  And the alert row with failures 3 is excluded
  And the rows with another number of failures create alerts
  And the trace message of the exceptions lists the item with its entry on failures, and not the left out entry
  And the status of the rule is partial failure
  And the warning says: The rule left out conditions of these exception items. Conditions such as "is not" on a column that the query does not output are true for every row. The rest of each item applies:
  And the next paragraph is - "<name>" (Item ID: <item_id>, List ID: <list_id>): with the condition on the missing column followed by: the query does not output this column. Left out.

  Examples:
    | operator       |
    | is not         |
    | is not one of  |
    | does not exist |
    | does not match |

Scenario: A value of an entry that is left out is not checked
  Given an exception item with the entries failures is 3 and missing.field is not x
  When the rule runs
  Then the value x is not cast to any type
  And a value of failures that cannot be written for its column still fails the rule
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item whose entries all have an exclusive operator on columns that the query does not output excludes every row and warns the rule

**Priority:** P1

**Automation coverage**: 5 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "excludes every row for an item whose entries all have an exclusive operator on columns that the query does not output, as the DSL filter does for a field that exists nowhere"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "items on a column that the query does not output › writes WHERE false for an item whose entries all have an exclusive operator on it, and warns"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_absent_column_warnings.test.ts`: "warns that the rule creates no alerts when an item excludes every row", "uses the plural for several items", "writes one message for each case, in the order of skipped, excluding every row, left out"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › warns on the rule when an item is skipped, left out or excludes every row"), partial: the unit tests cover the resolution and the query, not a running rule. This scenario was also run on a local stack.
```gherkin
Given an ES|QL rule with STATS failures = COUNT(*) BY user.name
And an exception item on the output columns with the only entry missing.field is not x
When the rule runs
Then the final query ends with the stage | WHERE false
And no alert is created
And the status of the rule is partial failure
And the warning says: The rule creates no alerts because these exception items exclude every row. Conditions such as "is not" on a column that the query does not output are true for every row:
And the next paragraph is - "<name>" (Item ID: <item_id>, List ID: <list_id>): with the condition missing.field is not "x" followed by: the query does not output this column.
And the trace message of the exceptions lists the item as "excludes every row", without its entries

Given an exception item on the output columns with the entries missing.field is not x and other.missing does not exist
When the rule runs
Then the result is the same

Given an exception item on the output columns with the entries missing.field is not x and other.missing is y
When the rule runs
Then the item is skipped, because the entry with an inclusive operator can never match
And alerts are created for every row
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Items that cannot be written fail the rule with one message that writes each reason once

**Priority:** P1

**Automation coverage**: 10 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "reports an item that has no entries at all, which the API does not accept"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "items that cannot be written for the columns that the query outputs › throws for an item with no entries", "items that cannot be written for the columns that the query outputs › writes each reason once, with the items from several lists that have it", "items that cannot be written for the columns that the query outputs › fails the whole rule execution when one item cannot be written, and writes nothing to the log"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/invalid_exception_values_error.test.ts`: "writes a reason once, with the items from several lists that have it", "writes an item with two reasons under each reason", "names the first 5 pairs of a reason and an item, and counts the others", "names the first 5 pairs and counts the sixth as 1 more"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › fails the rule as a user error, without running the query, when a value cannot be written for the type that the query outputs for its column"), partial: the unit tests mock the answers of Elasticsearch. The grouped message was also run on a local stack.
```gherkin
Scenario: An item without entries that was stored without the checks of the API
  Given an exception item on the output columns with no entries, stored by writing the saved object
  When the rule runs
  Then the rule fails as a user error before the query runs
  And the message has the paragraph - "<name>" (Item ID: <item_id>, List ID: <list_id>):
  And the next line is   The item has no conditions. Add at least one condition.

Scenario: Items that the exceptions API refuses, stored by another way
  Given three exception items on the output columns that are stored without the API validation: one with a nested entry, one with an "is one of" entry without values and one with os_types windows
  When the rule runs
  Then the rule fails as a user error before the query runs
  And the message names each item with its conditions by value, and the problem after the condition that causes it
  And no alert is created

Scenario: Items from several lists with the same reason
  Given two lists that are linked to the rule, each with an item that has the value many on a long column
  When the rule runs
  Then the message names both items in their own paragraphs, each with the same problem after its condition

Scenario: More than five items
  Given seven items with the same value that cannot be written for a long column
  When the rule runs
  Then the message names five items, and then has the line And 2 more exception items.
  And with six items it names five items and ends with the line And 1 more exception item.

Scenario: An item that fails and an item on a column that the query does not output
  Given an item with an invalid value and an item with an inclusive entry on missing.field
  When the rule runs
  Then the rule fails for the first item, and no warning is written for the second, because the rule does not run
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An entry on a column of a type that is not supported is saved by the API and fails the rule

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "items › does not compile a column of type %s" (parameterized); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "reports a column that the query outputs with a type that is not supported at the end of the query"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "columns that the query outputs with a type that the item cannot be written for › throws before the query runs when the query outputs a type that is not supported at the end of the query", "columns that the query outputs with a type that the item cannot be written for › does not report it as an inspection failure"; `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "createExceptionListItem › does not check the values against a type, because the type of the column is only known when the rule runs"), partial: the unit tests cover the compiler, the resolution, the failure with mocked clients and the save, not a running rule.
```gherkin
Scenario Outline: Exception on a column of a type that is not supported
  Given an ES|QL rule whose output has a column named loc of type <type>
  And an exception item on the output columns with the entry loc <operator> <value>
  When the user saves the item through the API
  Then the item is saved, because the API does not know the type of the column
  When the rule runs
  Then the rule fails as a user error before the query runs
  And the message starts with "Cannot apply the following exception items:"
  And the message names the item and its list
  And the condition on loc has the note: the column is <type>. Exceptions on computed columns do not support this type.
  And no alerts are created
  And the failure is not reported as a failure to read the output columns

  Examples:
    | type            | operator | value        |
    | geo_point       | is       | 41.12,-71.34 |
    | geo_point       | exists   |              |
    | cartesian_point | is       | 1.0,2.0      |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "matches" on a column that is not a string is saved by the API and fails the rule

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "wildcard (\"matches\") › does not compile \"matches\" on a column that is not a string"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/entry_column_type_problem.test.ts`: "does not support \"matches\" on a %s column" (parameterized); `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "createExceptionListItem › does not check the values against a type, because the type of the column is only known when the rule runs"), partial: the unit tests cover the compiler and the save. The failure of the rule for an operator that the type does not support is tested with "is" on a double column, not with "matches".
```gherkin
Given an ES|QL rule whose output has a long column named count
And an exception item on the output columns with the entry count matches 4*
When the user saves the item through the API
Then the item is saved

Given the saved item
When the rule runs
Then the rule fails as a user error before the query runs
And the message names the item and says that "matches" with value "4*" is not supported on a long column
And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A value list or nested entry on an item on the output columns is refused when the item is saved

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "rejects an item with os_types, a value list and a nested entry"), 1 API integration test (`x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/lists_and_exception_lists/exception_lists_items/trial_license_complete_tier/items/applies_to_exception_list_items.ts`: "items that apply to the ES|QL output columns › reject os_types, value lists and nested entries"), 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "items › does not compile %s entries" (parameterized over list and nested)) for an item that is stored without the API validation, partial: the unit tests cover the refusal and the compiler, not the rule execution log.
```gherkin
Given an ES|QL rule whose query adds a tier column with EVAL
And an exception item on the output columns with an entry that uses a value list on the tier column
When the user saves the item
Then the API refuses it because the entry has the type "list"

Given an exception item on the output columns with a nested entry on the tier column
When the user saves the item
Then the API refuses it because the entry has the type "nested"

Given the item with the value list stored without the API validation
When the rule runs
Then no warning is shown on the rule
And the trace message of the exceptions does not list the item
And alerts are still created for every row
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The trace message lists the applied items by value

**Priority:** P1

**Automation coverage**: 11 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_rule_result_fields_trace_message.test.ts`: "returns no message when no item is applied", "writes the id, the list and the entries by value, and not the name", the parameterized operator test, "cuts a long value", "shows the first values of an \"is one of\" entry and counts the others", "shows the first entries of an item and counts the others", "writes only the entries that apply and not the entries that were left out", "says that an item excludes every row when all its entries were left out", "shows the first items and counts the others", "cuts the whole message at the length that the rule execution logger allows"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "writes one trace message with the entries by value of the items that are applied, and none for an item that is not applied", "writes no trace message when no item is applied"), partial: the unit tests cover the content of the message and the call of the trace level, not that the message reaches the event log.
```gherkin
Given extended rule execution logging is on at the minimum level Trace
And an ES|QL rule with exception items that are applied at the end of the query and items that are not applied
When the rule runs
Then the event log has one message that starts with "Exception items on rule result fields" for the run
And the message has one line for each applied item: "- <item_id> (<list_id>): <entries>"
And each entry is written by value as field, operator and value, and the items are not written by name
And the items that are not applied are not in the message
And the event log has the final query in the message "ES|QL query to execute", which the rule type writes for every ES|QL rule

Given the minimum level is Info (the default)
When the rule runs
Then neither message is stored
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Splitting an item into several items does not change the count of comparisons

**Priority:** P2

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports the comparisons of all the items together, so that splitting an item does not help"), partial: the unit test checks the count, not the rule.
```gherkin
Given an ES|QL rule whose query adds an ip column with EVAL
And two exception items on that column, each one is one of 150 CIDR values
When the rule runs
Then the rule fails as a user error before the query runs
And the message says that the exceptions need 300 comparisons and that at most 200 are allowed
And the message names both items
And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A rule query with many WHERE conditions of its own shares the clause budget with the exceptions

**Priority:** P2

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "explains that the exceptions count when Elasticsearch rejects the query for having too many clauses", "leaves the error of Elasticsearch as it is when no exception was added to the query"), partial: the unit tests mock the error. The scenario was run by hand on a real node, where the rule failed with status `failed` and the message below.
```gherkin
Given an ES|QL rule over a source index whose query has 47 WHERE stages of 250 conditions each, on different source fields
And the query renames a source field with RENAME k AS c
And the rule runs without an error when it has no exceptions
And an exception item on the output columns with 200 comparisons on the column c
When the rule runs
Then the rule fails as a user error
And the message says that the WHERE expressions of the rule query and the exceptions on the output columns are counted together
And the message includes the Elasticsearch reason "too many nested clauses", which the message repeats after its own explanation
And no alerts are created

Given the same rule with an EVAL c = TO_UPPER(k) instead of the RENAME
When the rule runs
Then the rule runs without an error, because the comparisons on a computed value are not turned into clauses
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An "is one of" list is written as one call, whatever its length

**Priority:** P2

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "tests the whole list with one call", "writes the list of a %s column as one value" (parameterized), "compiles a long list as one call, with no limit on the number of values", "does not compile an empty list"), partial: the unit tests cover the compiler, not the rule execution log.
```gherkin
Scenario Outline: "is one of" list size on a computed column
  Given an ES|QL rule whose query adds a keyword column with EVAL
  And an exception item with that column is one of <count> values
  When the rule runs
  Then the rows holding any of the values create no alert
  And the final query has one MV_INTERSECTS call for the item

  Examples:
    | count |
    | 1     |
    | 250   |
    | 5000  |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Items that would make the query longer than 1,000,000 characters fail the rule and name the limit

**Priority:** P2

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "reports the item that makes the query longer than the maximum length", "counts the query that the stage is appended to", "reports the comparisons before the length"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "fails the rule, and names the limit, when the items would make the query longer than ES|QL accepts"), partial: the unit tests use mocked clients.
```gherkin
Given an ES|QL rule with several exception items on a computed column, each an "is one of" with thousands of long values
And the items together would make the query longer than 1,000,000 characters
When the rule runs
Then the rule fails as a user error before the query runs
And the message says that the query would be longer than 1000000 characters, and names the item that makes it so
And no alerts are created
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An update changes `applies_to` only with an explicit value, and an overwrite import validates the result

**Priority:** P1

**Automation coverage**: unit tests and 4 API integration tests (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "rejects an update that does not say what an item on the ES|QL output columns applies to, as a client that does not know applies_to would send", "turns an item on the source documents into one on the ES|QL output columns", "turns an item on the ES|QL output columns into one on the source documents when the update sends null", "validates the entries for what the item applies to after the change", "updates an item that does not say what it applies to, as before"; `x-pack/solutions/security/plugins/lists/server/services/exception_lists/utils/import/sort_exception_items_applies_to.test.ts`: "overwrites an item with one that applies to something else, as an overwrite replaces the item", "does not overwrite an item with an item on the ES|QL output columns that is not valid"; `x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/lists_and_exception_lists/exception_lists_items/trial_license_complete_tier/items/applies_to_exception_list_items.ts`: "are not updated by a request without applies_to, as a client that does not know applies_to would send", "change to the source documents when the update sends applies_to null", "are made out of an item on the source documents when the update sends applies_to", "check the entries for what the item applies to after the change", not run in this pass), partial: no test runs the import route. The update with `applies_to` null, the change in both directions and the 400 for a request without `applies_to` were run by hand against the API. The import of an item without `applies_to` over an item on the output columns was run by hand and stored an item on the source documents.
```gherkin
Given an item that applies to rule_result_fields
When a client sends the whole item with PUT and no applies_to
Then the API answers 400 and the message asks to send "applies_to" with the value "rule_result_fields"
And the stored item is the same as before

Given an item on the source documents without `applies_to`
When a client sends the whole item with PUT and no applies_to
Then the item is updated, as before this feature

Given an item that applies to rule_result_fields
When a client sends the whole item with PUT and "applies_to" set to null
Then the item is updated and applies to the source documents
And a read of the item has no "applies_to"

Given an item on the source documents
When a client sends the whole item with PUT and "applies_to" set to "rule_result_fields"
Then the item is updated and applies to rule_result_fields

Given an item on the source documents
When a client sends it with PUT, "applies_to" set to "rule_result_fields" and an entry of type "list"
Then the API answers 400 and the stored item is the same as before

When a client creates an item with "applies_to" set to null
Then the API answers 400, because only an update accepts null

Given a list with an item "a" on rule_result_fields
When a file with the same list and an item "a" with no applies_to is imported with overwrite
Then the list and the item "a" are replaced, as for any import with overwrite
And the item "a" applies to the source documents

Given a list with an item "a" on rule_result_fields
When a file with only an item "a" with no applies_to is imported with overwrite
Then the item "a" is replaced and applies to the source documents
And a read of the item has no "applies_to"

Given a list with an item "a" on the source documents
When a file with only an item "a" on rule_result_fields with an entry of type "nested" is imported with overwrite
Then the response has an error for the item "a"
And the stored item "a" is the same as before
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item with os_types is refused when it applies to the output columns, and a source item keeps its os_types in the DSL filter

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`: "rejects an item with os_types, a value list and a nested entry"), 2 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`: "items with os_types › does not apply an item that is restricted to operating systems, which only the DSL filter applies", "items with os_types › applies an item with an empty os_types") for an item that is stored without the API validation, partial: the unit tests cover the refusal and the compiler, not a running rule.
```gherkin
Given an ES|QL rule whose query adds a computed column
And an exception item on the output columns with os_types windows and an entry on that column
When the user saves the item
Then the API refuses it because it cannot have os_types

Given the same item stored without the API validation
When the rule runs
Then the rule fails as a user error before the query runs
And the message names the item and says that it is restricted to the operating systems windows (os_types)
And no alert is created

Given an exception item on the source documents with os_types windows and an entry on a source field
When the rule runs
Then the item stays in the DSL filter with its os_types
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Failure handling</strong>: 4 scenarios (P0: 1, P1: 3, P2: 0)</summary>

#### Scenario: A rule with no items on the output columns sends no probe request

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › does not read the output columns when the rule %s", "exceptions at the end of the query › does not read the fields of the source indices, because the items say what they apply to", "exceptions at the end of the query › traces the whole request when no exception was added to the query" (the first one is parameterized: no exceptions on the output columns, only an expired exception on the output columns); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "does nothing, and sends no request, when there are no exception items"), partial: the unit tests check that no request is made, not the alerts.
```gherkin
Scenario Outline: Requests that the exceptions add to a run
  Given an ES|QL rule with <exceptions>
  When the rule runs
  Then alerts are created for every row that the exceptions do not exclude
  And the rule sends <requests> besides the query
  And no request reads the fields of the source indices
  And the trace log of the executor holds the whole request, as it does today, when no item is added to the query

  Examples:
    | exceptions                                              | requests                                        |
    | no exception lists                                      | no request                                      |
    | only items on the source documents                      | no request                                      |
    | only an item on the output columns that expired         | no request                                      |
    | one item on the output columns                          | one probe: the query followed by LIMIT 0        |
    | three items on the output columns in two lists          | one probe                                       |
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: If the output columns cannot be read, the rule fails

**Priority:** P0

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "when the output columns cannot be read › throws before the query runs, and names the reason", "when the output columns cannot be read › does not write to the rule execution log" (it checks that no trace message is written); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › fails the rule, without running the query, when the output columns cannot be read", "exceptions at the end of the query › keeps the user error classification of the failed request"), partial: the unit tests use mocked Elasticsearch clients.
```gherkin
Given an ES|QL rule with an exception item on the output columns
And the probe request fails during the rule run
When the rule runs
Then the rule status is failed before the query runs
And the message starts with "The rule did not run because the output columns of its query could not be read to apply its exceptions on them:" and ends with the reason of the failed request
And no alerts are created
And the failure is a user error only when the failed request is one (for example a missing privilege)
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The probe of the output columns sends the filter of the real request

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/apply_end_stage_exceptions.test.ts`: "sends the filter of the real request with the probe, so that it resolves the same indices"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "exceptions at the end of the query › sends the filter of the request with the probe of the output columns", "exceptions at the end of the query › sends the data tier filter and the exception filter with the probe, as the real request does"), partial: the unit tests use mocked clients.
```gherkin
Given two indices of the rule where the field f is a keyword in an old index and a long in the index inside the time range
And an ES|QL rule over both indices with an exception item on the output columns for a column computed from f
When the rule runs
Then the rule succeeds
And the exception is applied at the end of the query
And the probe carries the exception filter that is built from the source items, as the real request does
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: When a cluster sets a parser limit below the default, a rule with many exceptions fails and the message names the setting

**Priority:** P1

**Automation coverage**: 6 unit tests and 2 executor tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/exceptions_clause_limit_error.test.ts`: "explains the limit of binary operators and names its cluster setting and default", "explains the limit of left parentheses and names its cluster setting and default", "keeps only the sentence of the parser when Elasticsearch wraps it in root causes", "explains the limits of a version that does not name a cluster setting, without naming one", "leaves any other error as it is", "leaves an error without a message as it is"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "fails the rule as a user error, and says that the exceptions share the limit, when the parser of Elasticsearch rejects the query for its %s" (parameterized: binary operators, left parentheses)), partial: the tests use a mocked error. Elasticsearch resets the count of binary operators at every comma, and every comparison except "exists" is a function call with commas, so the binary operators case needs items with an "exists" entry.
```gherkin
Given a non-aggregating ES|QL rule over a local index with 100 exception items on a computed column
And the items have an "is" entry, and the cluster setting esql.query.max_parentheses_count is 400
Or the items have an "exists" entry, and the cluster setting esql.query.max_binary_operators_per_expression is 50
When the rule runs
Then the rule fails and creates no alert
And the error says that the rule did not run because Elasticsearch rejected the query for passing a parser limit, with the sentence of the parser that names the cluster setting
And the error asks to set the cluster setting to at least 1000, or to remove comparisons in the rule query or exception items
When the cluster setting is reset to its default
Then the next run of the rule succeeds
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Dependency data lifecycle</strong>: 4 scenarios (P0: 0, P1: 2, P2: 2)</summary>

#### Scenario: A deleted exception item stops excluding on the next run, in both positions

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with one exception item on the source documents and one on the output columns
And both items excluded rows in the previous run
When the user deletes both items and the rule runs again
Then the previously excluded rows create alerts
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An edited exception value applies on the next run

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with an exception item on a computed column
And the item excluded the rows with value gold in the previous run
When the user changes the value to silver and the rule runs again
Then the rows with gold create alerts
And the rows with silver create no alert
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A field that is mapped later changes what its item matches, and the item stays in the DSL filter

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with a source item new.field is x, on a field that is not in the source indices
And the item stays in the DSL filter and excludes nothing
When the field is mapped in the source index, receives data, and the rule runs again
Then the item is still in the DSL filter
And it excludes the documents that hold the value
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Editing the rule query to rename a column or to change its type changes what its exception does

**Priority:** P2

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/resolve_end_stage_items.test.ts`: "skips an item with an entry that has an inclusive operator on a column that the query does not output, because it never matches", "writes the value for the type that the query outputs for the column", "reports each value that cannot be written for the type of its column, and does not write the item"), partial: the unit tests cover the resolution against the output columns, not a rule that is edited between runs.
```gherkin
Given an ES|QL rule whose query outputs the keyword column target_host
And an exception item on the output columns with the entry target_host is web-01
When the user edits the query so that the column is named dest_host and the rule runs
Then the rule does not fail, and its status is partial failure
And the warning says that the rule skipped the item, because a condition on a column that the query does not output can never be true
And no alert is excluded by that item

Given the user edits the query again so that target_host is a long
When the rule runs
Then the rule fails as a user error before the query runs
And the message says that the value "web-01" cannot be written for a column of type long

Given an ES|QL rule whose query outputs the keyword column code
And an exception item on the output columns with the entry code is 3
When the user edits the query so that code is a long and the rule runs
Then the rule does not fail
And the row with code 3 is excluded, because the entry is written for the new type
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Closing alerts from the exception flyout</strong>: 7 scenarios (P0: 1, P1: 4, P2: 2)</summary>

#### Scenario: "Close this alert" closes the alert that the user started from, for an item on computed columns

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/add_exception_flyout/index.test.tsx`: "items that apply to the computed columns of an ES|QL rule › still offers to close alerts, because the alerts hold the values of the computed columns"), partial: it checks that the option is offered, not that the alert is closed. Closing by the id of the alert does not use the entries of the item.
```gherkin
Given an ES|QL rule with EVAL c_kw = CONCAT(t, "-z") that created three alerts
When the user opens the exception flyout from the first alert
And chooses "Computed columns" for what the exception applies to
And adds the entry c_kw is a-z
And checks "Close this alert" and saves
Then the exception item is saved with applies_to rule_result_fields
And only the alert that the user started from is closed
And the other two alerts stay open
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "Close all alerts that match this exception" closes the alerts that hold the value of a keyword computed column

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/alerts_actions/utils.test.ts`: "#getComputedColumnRuntimeType" (all cases), "#collectRuntimeFieldTypes › reads a computed column as keyword and counts it as untyped when the columns of the rule query are not known"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/infer_runtime_type.test.ts`: "reads %s as a keyword", "reads a wildcard and an exists entry as a keyword"), partial: they cover the runtime type that the flyout sends, not the close. The request of the flyout (the filter that the lists API builds from the item and the status route with `runtime_fields`) was also sent by hand to a local stack for "is", "matches" and "exists" on a keyword column, one alert each for "is" and "matches" and all three for "exists", not through the flyout.
```gherkin
Given an ES|QL rule with EVAL c_kw = CONCAT(t, "-z") that created three alerts, with c_kw a-z, b-z and c-z
When the user adds the exception c_kw is a-z
And checks "Close all alerts that match this exception" and saves
Then the alert with c_kw a-z is closed
And the other two alerts stay open

Given the exception c_kw matches a-*
When the user closes all the alerts that match it
Then only the alert with c_kw a-z is closed

Given the exception c_kw exists
When the user closes all the alerts that match it
Then the three alerts are closed
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Bulk close reads the type of a computed column from the query of the rule and reads it as text with a warning when the type is not known

**Priority:** P0

**Automation coverage**: 26 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/alerts_actions/utils.test.ts`: "#getComputedColumnRuntimeType" (all cases), "#collectRuntimeFieldTypes › with the columns of the rule query" (all cases), "#collectRuntimeFieldTypes › reads a computed column as keyword and counts it as untyped when the columns of the rule query are not known"; `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/alerts_actions/use_runtime_fields_for_bulk_close.test.ts`: "with a computed column of an ES|QL rule" (all cases); `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/routes/signals/bulk_close_runtime_mappings.test.ts`: "reads each value of a date field with a function that accepts an instant, an offset, a time without a zone and a day", "leaves the alert without a value when a date field cannot read the text", "defines the date function only for a date field"), partial: the Painless function is checked only against a running Elasticsearch. The form to the close request is checked only by hand.
```gherkin
Given an ES|QL rule with EVAL c_day = DATE_FORMAT("yyyy-MM-dd", event.start) that created five alerts, with c_day 2026-09-30 (two alerts), 2026-10-01, 2026-10-02 and 2026-08-01
When the user adds the exception c_day is not 2026-09-30
And closes all the alerts that match it
Then the close request reads c_day as a keyword, because the query outputs it as a keyword
And the three alerts of the other days are closed
And the two alerts of 2026-09-30 stay open

Given the same alerts and the exception c_day is 2026-09-30
When the user closes all the alerts that match it
Then only the two alerts of 2026-09-30 are closed

Given the columns of the query are not available, because the request failed or the form was not opened from a single ES|QL rule
When the user checks "Close all alerts that match this exception" for the exception c_day is not 2026-09-30
Then the flyout shows the warning that some fields could not be resolved and are matched as plain strings
And the close request reads c_day as a keyword, whatever the values are
And the two alerts of 2026-09-30 stay open

Given the exception has the entries c_kw is not 10.0.0.1 and c_kw is web-01
When the user closes all the alerts that match it
Then the close request reads c_kw as a keyword, because the column is a keyword column
And the request does not fail
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Bulk close finds the alerts by an ip, a numeric, an aggregated, a date or an unsigned_long computed column with the type of the column of the query

**Priority:** P1

**Automation coverage**: 19 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/alerts_actions/utils.test.ts`: "#getComputedColumnRuntimeType" (all cases), "#collectRuntimeFieldTypes › reads a computed column as the type of the column instead of the type of a source field that has the same name", "#collectRuntimeFieldTypes › reads the type of the source field for an item on the source fields"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/infer_runtime_type.test.ts`: "reads %s as an ip", "reads %s as a date", "reads %s as a keyword", "reads a list when every value has the same type", "reads a list that mixes types, or an empty list, as a keyword", "reads a wildcard and an exists entry as a keyword"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/routes/signals/bulk_close_runtime_mappings.test.ts`: "writes each value of a keyword field as text, because _source can hold a number there", "reads each value of a date field with a function that accepts an instant, an offset, a time without a zone and a day"; `x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: "buildMatchClause › it should test a value on a date column as a range from the value to itself", "buildMatchClause › it should keep match_phrase for a column that is not a date column", "buildMatchClause › it should negate the range when operator is \"excluded\"", "buildMatchAnyClause › it should test each value on a date column as a range from the value to itself", "buildExceptionItemFilter › the values that are dates › it should test a date on a computed column of an ES|QL rule as a range, because the column is not mapped", "buildExceptionItemFilter › the values that are dates › it should keep match_phrase for a value that is not a date in an item on an ES|QL rule"; `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/utils/helpers.test.tsx`: "#prepareExceptionItemsForBulkClose › should not update entry fields that start with 'event.' on an item that applies to computed columns"), partial: they cover the type of the runtime field, the script and the filter, not the close. No automated test closes alerts by a computed column. The request of the flyout was also sent by hand for these columns, not through the flyout, before the type came from the columns of the query. An ip CIDR closed the alerts in the range with the runtime type `ip`. For a date column, a day, an hour, a minute, a second, a value with an offset, an exact instant and a list closed the alerts that the unit ranges of "Date values" exclude, with the runtime type `date`. `unsigned_long` values up to 2^53 and `version` values closed the right alerts with the runtime type `keyword`. A date value with a fraction of a second also closed the alerts of a `date_nanos` column with other nanoseconds in the same millisecond. A `STATS` column named `event.total` closed no alert when the flyout renamed it to `kibana.alert.original_event.total`. It closed the right alerts with the field kept. For an integer above 2^53, the alert stores the rounded number, because Kibana reads the `_query` response as JSON numbers. The runtime field reads the stored number from `_source` exactly. The close request compares its digits as text: it matches the rounded value and not the exact one. ⚠️ The close by a number on an `integer` or `long` column or by a year or a month value has no run with the type `keyword` yet.
```gherkin
Given an ES|QL rule with EVAL c_ip = TO_IP(ip_s), c_n = n * 2 that created three alerts, with c_ip 10.0.0.5, 10.0.1.9 and 192.168.1.1, and c_n 4, 6 and 8
When the user adds the exception c_ip is one of 10.0.0.0/24
And closes all the alerts that match it
Then the close request reads c_ip as an ip, because every value is an address or a CIDR block
And the alert with c_ip 10.0.0.5 is closed and the other two stay open

Given the exception c_n is 4
When the user closes all the alerts that match it
Then the close request reads c_n as a keyword and compares the number as text
And the alert with c_n 4 is closed and the other two stay open

Given an ES|QL rule with STATS c_total = SUM(n) BY t that created three alerts, with c_total 2, 3 and 4
And the exception c_total is 3
When the user closes all the alerts that match it
Then only the alert with c_total 3 is closed

Given an ES|QL rule with EVAL c_date = ts that created three alerts, with c_date 2026-09-30T14:25:07.000Z, 2026-09-30T23:59:59.999Z and 2026-10-01T00:00:00.000Z
And the exception c_date is 2026-09-30
When the user closes all the alerts that match it
Then the close request reads c_date as a date, because the value names a day
And the first two alerts are closed and the third stays open

Given the exception c_date is 2026-09-30T14:25
When the user closes all the alerts that match it
Then only the first alert is closed

Given an exception with the entries "c_date exists" and "c_date is 2026-09-30"
When the user closes all the alerts that match it
Then the close request reads c_date as a date, because the exists entry has no value and does not decide the type
And a column with only an exists entry is read as a keyword

Given the exception c_date is 2026-09, which names a month
When the user closes all the alerts that match it
Then the close request reads c_date as a keyword and compares the value as text
And no alert is closed, because no alert stores the text 2026-09 (to confirm)

Given an ES|QL rule with EVAL c_big = big that created two alerts, with c_big 1000 and 5
And the exception c_big is 1000
When the user closes all the alerts that match it
Then only the alert with c_big 1000 is closed

Given an alert of a row whose c_big is 9007199254740993, which the alert stores as the rounded number 9007199254740992
When the user closes all the alerts that match the exception c_big is 9007199254740993
Then no alert is closed, because the close request compares the digits of the stored number
When the user closes all the alerts that match the exception c_big is 9007199254740992
Then the alert is closed

Given an ES|QL rule with STATS event.total = COUNT(*) BY grp that created alerts with event.total 2, 2, 2 and 1
And the exception event.total is 2
When the user closes all the alerts that match it
Then the three alerts with event.total 2 are closed and the other stays open
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Bulk close closes only the open alerts of the rules that the item is added to

**Priority:** P1

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given two ES|QL rules with the same EVAL c_kw = CONCAT(t, "-z") that created alerts with c_kw a-z
And one of the alerts of the first rule is already closed
When the user adds the exception c_kw is a-z to the first rule only
And closes all the alerts that match it
Then the open alerts of the first rule with c_kw a-z are closed
And the alerts of the second rule stay open
And the alert that was already closed keeps its status and its reason
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The flyout warns that the exception uses runtime or non-ECS fields and warns that a computed column could not be resolved only when the columns of the query are not known

**Priority:** P2

**Automation coverage**: 2 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/alerts_actions/utils.test.ts`: "#collectRuntimeFieldTypes › reads a computed column as keyword and counts it as untyped when the columns of the rule query are not known", "#collectRuntimeFieldTypes › with the columns of the rule query › reads a date column as a date and an address column as an ip"), partial: they check whether the field is untyped, not the text that the flyout shows.
```gherkin
Given an ES|QL rule with EVAL c_kw = CONCAT(t, "-z")
When the user adds the exception c_kw is a-z
And checks "Close all alerts that match this exception"
Then the flyout shows the warning "This exception uses runtime or non-ECS fields", because the alerts index does not map c_kw
And it does not show the warning that some fields could not be resolved against the data view of the rule

Given the columns of the query could not be read or the form was not opened from a single ES|QL rule
When the user checks "Close all alerts that match this exception"
Then the flyout also shows the warning that some fields could not be resolved
And the computed columns are matched as plain strings
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Closing alerts by an exclusive operator or a multi-valued column is checked before release (not verified yet)

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario. No run of these cases exists: the runtime field reads each value from the `_source` of the alert.
```gherkin
Given an ES|QL rule with EVAL c_kw = CONCAT(t, "-z") that created three alerts
When the user adds the exception c_kw is not a-z
And closes all the alerts that match it
Then the alerts whose c_kw is not a-z are closed, as for an exception on a source field (to confirm)

Given an ES|QL rule with a multi-valued computed column and an exception "is" with one of the values
When the user closes all the alerts that match it
Then the alerts that hold that value are closed (to confirm)
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Column suggestions in the exception form</strong>: 16 scenarios (P0: 0, P1: 13, P2: 3)</summary>

#### Scenario: The form suggests the columns that the rule query returns, with their type

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/logic/use_esql_output_column_options.test.ts`: "returns the columns of the query of the only rule, with their ES|QL type"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "suggests the columns with their type"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "suggests the columns for the field"; `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/item_conditions/index.test.tsx`: "gives the builder the columns"), partial: they mock the request of the columns, so they do not run the query.
```gherkin
Given an ES|QL rule with the query FROM logs-* METADATA _id | EVAL risk = "low", n = 1
When the user opens "Add rule exception" from the exceptions tab of the rule
And chooses "Computed columns" for what the exception applies to
And opens the list of the field of the first entry
Then the list has the columns that the query returns, each with its ES|QL type, for example risk keyword and n integer
And the list has the columns of the source fields that the query keeps, for example host.name keyword
And it has no column that the query dropped with KEEP or DROP
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: For an aggregating rule, the form suggests only the columns of the aggregation

**Priority:** P1

**Automation coverage**: No existing tests found: the aggregation is resolved by Elasticsearch, which the unit tests mock.
```gherkin
Given an ES|QL rule with the query FROM logs-* | STATS total = COUNT(*) BY host.name
When the user opens the field list of an entry on the computed columns
Then the list has total long and host.name keyword
And it has no other source field
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An item created with a suggested column excludes the rows of that column

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "reports the item with the selected column"), partial: it checks the item that the builder reports, not the rule.
```gherkin
Given an ES|QL rule with EVAL risk = CASE(host.name == "a", "low", "high") that created two alerts
When the user selects the column risk in the field list
And chooses the operator is, enters low and saves
Then the item is saved with applies_to rule_result_fields and the entry field risk
And the next run of the rule creates an alert only for the row with risk high
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The form for editing an item shows its saved column, and the user can change it to another suggestion

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "shows a saved column that is not one of the suggestions as selected"), partial: it covers the entry, not the flyout.
```gherkin
Given an item on the computed columns with the entry risk is low on an ES|QL rule
When the user opens "Edit rule exception" from the exceptions tab of the rule
Then the field shows risk as selected
And the list of the field has the columns of the rule query

When the user selects the column n and saves
Then the item has the entry field n

Given the saved column renamed does not exist in the output of the query
When the user edits the item
Then the field shows renamed as selected, and the user can keep it or change it
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The exception flyout of an alert of an ES|QL rule suggests the columns of that rule

**Priority:** P1

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/item_conditions/index.test.tsx`: "asks for the columns of the rules and of what the item applies to"), partial: the flyout wiring is mocked.
```gherkin
Given an alert of an ES|QL rule
When the user chooses "Add exception" in the actions of the alert
And chooses "Computed columns"
Then the field list has the columns of the query of the rule of the alert
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The user can enter a column name that is not a suggestion

**Priority:** P1

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "accepts a name that is not a suggestion when the user presses Enter", "keeps the name that the user typed when the user leaves the field without pressing Enter", "shows the combo box without options while the columns load, and accepts a name").
```gherkin
Given the field list of an entry with suggestions
When the user types Esql.other and presses Enter
Then the field is Esql.other

When the user types another name and leaves the field without pressing Enter (the first Tab moves to the clear button, the second Tab or a click outside leaves it)
Then the field is the name that the user typed

When the user types ri and clicks the suggestion risk
Then the field is risk, and it is still risk after the field loses focus

When the user clears the field with the clear button
Then the field is empty, and the item cannot be saved until it has a field
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A column of a type that is not supported can be selected, and the form warns that the rule fails

**Priority:** P2

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/logic/use_esql_output_column_options.test.ts`: "returns the columns of the query of the only rule, with their ES|QL type", "marks a column without a type as not supported"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "lets the user select a column of a type that is not supported, and warns what the rule does", "shows the warning for a saved column of a type that is not supported, on every entry", "removes the warning when the user selects a column that can be tested"), partial: the failure of the rule has its own scenario in "Items that are not applied or refused, and how they are reported".
```gherkin
Given an ES|QL rule whose query outputs a geo_point column named location
When the user opens the field list of an entry on the computed columns
Then location is listed with the type label "geo_point (not supported)"

When the user selects location
Then the field is location
And the field shows the type label "geo_point" without the note
And the field shows the warning "Columns of type geo_point are not supported in exceptions. The rule will fail until you remove or change this entry."
And the form still saves the item

When the user selects a column that can be tested, or clears the field
Then the warning disappears

Given the item is saved and the rule runs
Then the rule fails before the query runs, and the message names the item and the column
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The form warns that an operator cannot test the type of the selected column, and the rule fails when it runs

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "warns that \"matches\" cannot test a column that is not a keyword or text", "names the operator that the entry has, including an exclusive one", "updates the warning when the user changes the value or the operator"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/entry_column_type_problem.test.ts`: "does not support \"matches\" on a %s column", "does not support %s on a double column"), plus 726 combinations in `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts` ("agreement with getEntryColumnTypeProblem, which the exception form uses to warn") that check the form and the compiler agree.
```gherkin
Given an ES|QL rule that outputs the integer column n
When the user adds an entry on the field n with the operator "matches" and the value ewew
Then the field shows the warning 'The operator "matches" cannot test a column of type integer. The rule fails when it runs, and creates no alerts, until you change this entry.'
And the form still saves the item

When the user changes the operator to "is" and the value to 7
Then the warning disappears

Given the column is a double and the operator is "is" or "is one of", with any value
Then the field shows the same warning with that operator

Given the item is saved with "matches" on n and the rule runs
Then the rule fails before the query runs, and the message names the item and the column
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The form warns that a value cannot be used on the type of the selected column, and the rule fails when it runs

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "warns that a value cannot be used on the type of the column", "names the values of an \"is one of\" entry that cannot be used, up to three, and counts the others", "cuts a long value in the warning", "shows no warning for a value that fits the type, an empty value, an exists entry or a name that is not a suggestion"; `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/entry_column_type_problem.test.ts`: "rejects %s value %s"), plus the agreement test in `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_end_stage_clause.test.ts`.
```gherkin
Given an ES|QL rule that outputs the integer column n
When the user adds an entry on n with the operator "is" and the value ewew
Then the field shows the warning 'The value "ewew" cannot be used on a column of type integer. The rule fails when it runs, and creates no alerts, until you change this entry.'

When the value is an "is one of" list with 10.0.0.1, a, b, c and d on an ip column
Then the warning names "a", "b", "c" and 1 more, and not 10.0.0.1

When the value is empty, or the entry is "exists", or the field is a name that is not a suggestion
Then there is no warning

Given the item is saved and the rule runs
Then the rule fails before the query runs, and the message names the item, the value and the column
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The form warns about a column of a type that is not supported and about a pattern that is too long, and not about a name that the query does not output

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "shows no warning for a value that fits the type, an empty value, an exists entry or a name that is not a suggestion", "shows no warning for a column that holds no value (type null), because the rule does not fail on it", "warns that the item cannot be saved when a pattern is longer than the API accepts"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "keeps the warning of an entry when another entry is on a column that the query does not output"), partial: the form is not driven against a running rule.
```gherkin
Given an ES|QL rule whose query is `... | EVAL x = NULL`
When the user adds an entry on the field x with any value
Then the list shows x with the type null
And the field shows no warning, because the rule does not fail on a column that holds no value

Given an item with two entries: location (type geo_point) and a name that the query does not output, such as ghost
Then the form warns on location, because the rule fails on a column of a type that is not supported
And the form shows no warning on ghost, because the rule skips it or leaves it out and warns when it runs

Given a form that cannot read the columns of the query, or is still loading them
When the user types a name that is not a suggestion
Then the form shows no warning for the name

Given an entry with the operator "matches" and a value of more than 1000 characters
Then the field shows 'A value of the operator "matches" cannot be longer than 1000 characters. The API refuses the item when you save it.'
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: If the query cannot be run, the field has no suggestions and the user can still create the item

**Priority:** P1

**Automation coverage**: 4 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/logic/use_esql_output_column_options.test.ts`: "returns no options when the columns cannot be read"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "keeps the combo box when the columns could not be read, and takes any name", "keeps the combo box and what the user typed when the columns turn out to be unknown", "does not change the field when the columns turn out to be unknown and nothing was typed"), partial: the failing request is mocked.
```gherkin
Given an ES|QL rule whose query reads an index that was deleted, so the request of the columns fails
When the user opens the form for an item on the computed columns
Then the field is a combo box with the placeholder "Column name" and no list of options
And the form shows no error and no toast for the failed request
And the user types the column name and presses Enter, or leaves the field
And the field takes the name, and the user enters the operator and the value, and saves
And the item is saved with the typed field

Given the request is slow and the user types a name in the field before it fails
Then the field keeps the name that the user typed, and keeps its focus
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: If the user cannot read the indices of the query, the field has no suggestions

**Priority:** P1

**Automation coverage**: No existing tests found: it needs a user with a role that has no read access to the indices of the rule.
```gherkin
Given an ES|QL rule that reads logs-*
And a user who can edit the exceptions of the rule and has no read privilege on logs-*
When the user opens the form for an item on the computed columns
Then the field is a combo box without options
And no error is shown, and the user can save an item with a typed column
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The form has no suggestions for a shared list, for several rules, or for source documents

**Priority:** P1

**Automation coverage**: 5 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/logic/use_esql_output_column_options.test.ts`: "makes no request and returns nothing when %s" for each of these cases; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "does not change the field of an item on the source documents", "keeps the text box for the field when the form cannot suggest columns"; `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/item_conditions/index.test.tsx`: "asks for no rule when the item is added to shared exception lists", "gives the builder no columns when the form cannot suggest any"), partial: the flyouts are not rendered.
```gherkin
Given the exception form opened from a shared list
When the user chooses "Computed columns"
Then the field is a text box and no request of the columns is sent

Given the form to create an item from the shared lists page, with one ES|QL rule linked in "Add to rules"
Then the field is a text box, because the form has no rule until the item is saved

Given the form opened from the exceptions tab of an ES|QL rule, with "Computed columns" chosen
When the user selects "Add to shared exception lists"
Then the field is a text box and the suggestions of the rule disappear

Given the form opened for several rules at once
Then the field is a text box

Given the form opened for an EQL or query rule
Then the "Computed columns" choice is disabled and the field list is the list of source fields

Given the form for an ES|QL rule with "Source fields" chosen
Then the field list is the list of source fields, as before this feature, with no change in its options
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The "Computed columns" choice is disabled only when none of the rules of the item is an ES|QL rule

**Priority:** P1

**Automation coverage**: 10 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/item_conditions/index.test.tsx`: "availability of the computed columns", one test for each case below), partial: the add flyout that passes the selected rules is not rendered.
```gherkin
Given the form opened from the exceptions tab of an EQL or query rule
Then the "Computed columns" choice is disabled with a tooltip

Given the form opened from the exceptions tab of a query rule
When the user selects "Add to shared exception lists"
Then the "Computed columns" choice is enabled

Given the form opened from the shared lists page
When the user chooses "Add to rules" and links only a query rule
Then the "Computed columns" choice is disabled

Given the form opened from the shared lists page
When the user links a query rule and an ES|QL rule
Then the "Computed columns" choice is enabled

Given the form opened from the shared lists page
When the user has linked no rule yet
Then the "Computed columns" choice is enabled

Given the "Computed columns" choice is selected and the user links only a query rule
Then the form goes back to "Source fields"
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The edit form changes what an item applies to and sends an explicit null for the source fields

**Priority:** P1

**Automation coverage**: 14 unit tests (`x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/edit_exception_flyout/index.test.tsx`: "keeps the entries on the screen when the user changes the item to the source fields", "keeps the entries on the screen when the user changes it back", "updates the item with applies_to null when the user changes it to the source fields", "updates the item with what it applies to when the user keeps it", "shows the choice of what the item applies to, with the computed columns selected, and the warning"; `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/components/flyout_components/item_conditions/index.test.tsx`: "keeps what an item that is edited applies to when the computed columns are unavailable", "gives the builder the entries on the screen, with the entries that are not complete, when the item applies to the computed columns", "keeps a nested entry as it is, to show it with its error on the computed columns", "takes applies_to out of the items when the item applies to the source fields", "disables the computed columns while an entry uses a value list", "enables the computed columns again when no entry uses a value list"; `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "shows the entry in the nested editor with its fields disabled, and the error", "reports an error, and the entry as the user typed it on screen", "stops reporting the error when the user deletes the nested entry"), not run in this pass, partial: the builder is mocked in the flyout tests, and no test runs the update request. The switch in both directions, the unfinished entry, the nested entry with its error and the disabled choice for a value list entry were run by hand in the edit form and in the add form, and the update with null stored an item on the source fields with its entries. 7 unit tests (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "BuilderEsqlOutputColumnEntryItem with an entry that is not finished" describe: no error for an entry with nothing in it, the value error, the column error, a value of only spaces, the error removed when finished, an is one of entry without values, an exists entry) and 1 unit test (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/exception_items_renderer_rule_result_fields.test.tsx`: "reports an error while an entry has a field and no value, so the form is not saved without it").
```gherkin
Given the form to edit an item on "Computed columns"
Then the "Applies to" choice is shown with "Computed columns" selected

When the user selects "Source fields"
Then the entries on the screen stay, with the entries that are not complete
And the item can be saved

When the user selects "Computed columns" again
Then the entries on the screen are still there

Given the user selected "Source fields" in the form of an item on "Computed columns"
When the user saves the item
Then the update request sends "applies_to" as null
And the item applies to the source fields afterwards, with its entries

Given the form of an item on "Source fields" with a nested entry
When the user selects "Computed columns"
Then the nested entry stays, with its fields disabled and only its delete button working
And the form shows "Nested entries are not supported in computed columns. Delete this entry or change what the exception applies to."
And the item cannot be saved
When the user deletes the nested entry
Then the item can be saved
When the user selects "Source fields" instead of deleting it
Then the nested entry is as it was

Given the form of an item on "Source fields" with an entry that uses a value list
Then the choice "Computed columns" is disabled with a tooltip about value list entries
When the user deletes the value list entry
Then the choice "Computed columns" is enabled

Given the form to add an item with an entry on "Source fields"
When the user selects "Computed columns"
Then the entry stays on the screen

Given the form to edit an item on "Computed columns" of a query rule
Then the item keeps "Computed columns" until the user selects "Source fields"

Given the form to edit an Endpoint exception
Then the "Applies to" choice is not shown

Given the form of an item on computed columns with a finished entry
When the user adds an entry and types a column name without a value
Then the value shows the error "Enter a value." and Save is disabled
When the user types the value
Then the error goes away and Save is enabled and the item is saved with both entries

Given the same form
When the user adds an entry and types a value without a column name
Then the column name shows the error "Enter the name of a column." and Save is disabled

Given the same form
When the user adds an entry and types nothing
Then there is no error and the empty entry is not saved
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: "Investigate in timeline" leaves out the items on computed columns

**Priority:** P2

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/lists/server/routes/utils/get_source_document_items.test.ts`: the three tests of "getSourceDocumentItems"), partial: the route and the Timeline action are not run.
```gherkin
Given a shared exception list with an item on a source field and an item on a computed column "c_missing" with the operator "is not"
When the user chooses "Investigate in timeline" for a threshold, new terms or suppressed alert of a rule that uses the list
Then the filter of Timeline has the clause of the source field item and no clause for "c_missing"
And the events of Timeline are not all excluded

Given a list that only has items on computed columns
When the user chooses "Investigate in timeline"
Then Timeline shows the events of the alert with no exception filter
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The field shows a loading state while the columns load, and the user can type meanwhile

**Priority:** P2

**Automation coverage**: 1 unit test (`x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx`: "shows the combo box without options while the columns load, and accepts a name"), partial: no real latency.
```gherkin
Given an ES|QL rule whose columns take a few seconds to return
When the user opens the form for an item on the computed columns
Then the field is a combo box that shows a loading indicator
And the user types a name and presses Enter
Then the field takes the name
And when the columns arrive, the list shows them and the typed name stays selected
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The suggestions follow the saved query of the rule after it is edited

**Priority:** P2

**Automation coverage**: No existing tests found: the columns are cached for 60 seconds, which no test covers.
```gherkin
Given the form showed the columns of the rule query
When the user edits the rule, adds EVAL extra = 1 to the query and saves
And opens the form again without reloading the page
Then the field list has extra, because a changed query is requested at once

Given the rule was changed outside the page, for example with the API
Then the form keeps the columns of the rule that the page loaded until the page is reloaded
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

<details>
<summary><strong>Spaces and cross-cluster search (to confirm)</strong>: 7 scenarios (P0: 0, P1: 3, P2: 4)</summary>

#### Scenario: Exceptions on a computed column apply for a rule in a non-default space

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule in a space other than the default space
And an exception item on a computed column linked to that rule
When the rule runs
Then the excluded rows create no alert
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: Exceptions apply for a rule that reads a remote cluster

**Priority:** P2

**Automation coverage**: No existing tests found covering this scenario.
```gherkin
Given an ES|QL rule with FROM remote_cluster:logs-* and exception items on the source documents and on the output columns
When the rule runs
Then both items exclude their rows
And the probe of the output columns does not fail because of the remote index
```

**Execution:**
- [ ] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._


#### Scenario: A remote cluster that does not know a function of the exceptions is named in a warning that lists the exception items

**Priority:** P1

**Automation coverage**: 3 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/get_exception_stage_ccs_failures.test.ts`: "attributes to the exceptions a cluster that does not know the function that they call"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_unsupported_function_warning.test.ts`: "shows the item with its ids, its conditions by value, and the function that a condition needs"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/report_cluster_failures.test.ts`: "adds the warning for the exceptions, and none from the generic message, for a cluster that does not know their function"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "warns with the exception items that need the function, and not with the generic message"), partial: the tests use a mocked response, not a remote cluster that runs an older Elasticsearch version.
```gherkin
Given a non-aggregating ES|QL rule with FROM logs-*,remote:logs-*
And the remote cluster runs an Elasticsearch version that does not have MV_CONTAINS
And an exception item on a computed column with an "is" entry, in a list with a known list_id and item_id
When the rule runs
Then the rule succeeds and the remote cluster returns no rows
And the rule has one warning that starts with: The rule skipped the cluster "<remote>". It does not support functions that Kibana needs for these exceptions on computed columns:
And the warning shows the exception item as - "<name>" (Item ID: <item_id>, List ID: <list_id>): with its conditions by value
And the condition that needs the function has the note: needs MV_CONTAINS.
And the warning ends with the advice to upgrade the cluster, or remove or change the exceptions
And the generic warning about shard failures does not repeat the failure
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: The warning for a remote cluster names at most 5 exception items and counts the others

**Priority:** P2

**Automation coverage**: 3 unit tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/build_unsupported_function_warning.test.ts`: "shows the first 5 items and counts the others", "shows the items of several functions in one list, each with the function of its conditions", "joins the functions that one condition needs"), partial: the tests build the text from fixed input, not from a rule that runs against a remote cluster. Elasticsearch reports only the first function that a cluster does not know, so a live run names one function, and the grouping by function is covered by the unit test only.
```gherkin
Given a non-aggregating ES|QL rule that reads a remote cluster that does not know MV_LIKE
And 7 exception items on a computed column, each with a "matches" entry
When the rule runs
Then the warning names the remote cluster, and the condition of each item has the note: needs MV_LIKE.
And the warning shows 5 of the items, each with its Item ID and List ID and its conditions by value
And the warning has the line "And 2 more exception items." before the advice to upgrade the cluster
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: A function that the rule query calls is not blamed on the exceptions, even when the exceptions call it too

**Priority:** P1

**Automation coverage**: 2 unit tests and 2 executor tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/get_exception_stage_ccs_failures.test.ts`: "does not attribute a function that the exceptions do not call, because the rule query can call it", "does not attribute a function that the exceptions and the rule query both call, in any letter case"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "does not blame the exceptions for a function that only the rule query calls", "adds only the generic warning when the rule has no exceptions at the end of the query"), partial: the tests use a mocked response, not a remote cluster that runs an older Elasticsearch version. The check reads the text of the rule query, so a function that the query reaches without naming it (for example through a view) is not seen.
```gherkin
Given a non-aggregating ES|QL rule with FROM logs-*,remote:logs-* and MV_LIKE in its own query
And the remote cluster does not have MV_LIKE
And one of these exception items: none, an item with an "is" entry (MV_CONTAINS), or an item with a "matches" entry (MV_LIKE, the function that the query calls)
When the rule runs
Then the rule has only the generic warning about shard failures, which names the failure for MvLike
And no warning blames the exceptions
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: When the remote cluster lacks a function of the rule query and one of the exceptions, only the first one in the query is reported

**Priority:** P1

**Automation coverage**: 2 unit tests and 1 executor test (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/get_exception_stage_ccs_failures.test.ts`: "attributes the function of the exceptions and leaves the other one, when the error names both"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/report_cluster_failures.test.ts`: "adds both warnings when the cluster also fails for another cause"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "adds the generic warning too for the failure that the exceptions do not cause, when the rule query calls that function"), partial: the tests use a mocked response with both failures, which Elasticsearch does not return. It stops at the first function that a node does not know (checked against Elasticsearch 8.19 and read in `ComputeService` and `NamedWriteableRegistry` on main), so one cluster reports one failure. Two clusters, one failing on each function, would give both warnings (not checked).
```gherkin
Given a non-aggregating ES|QL rule with FROM logs-*,remote:logs-* and MV_LIKE in its own query
And the remote cluster has neither MV_LIKE nor MV_CONTAINS
And an exception item on a computed column with an "is" entry (MV_CONTAINS)
When the rule runs
Then the rule has only the generic warning about shard failures, which names the failure for MvLike
And no warning names MV_CONTAINS
And once the rule query no longer calls MV_LIKE, the next run has the warning that names MV_CONTAINS and the exception item
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

#### Scenario: An aggregating rule that reads an older remote cluster has no warning about the exceptions

**Priority:** P2

**Automation coverage**: 2 tests (`x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/report_cluster_failures.test.ts`: "leaves the generic warning for the failure of an aggregating rule"; `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/esql.test.ts`: "adds only the generic warning for an aggregating rule, whose stages at the end run on the coordinator"), partial: the tests use a mocked response. The claim that the stages after STATS run on the coordinator comes from a manual check against an 8.19 remote.
```gherkin
Given an aggregating ES|QL rule with FROM logs-*,remote:logs-* and STATS in its query
And the remote cluster runs an Elasticsearch version that does not have MV_CONTAINS
And an exception item on a computed column with an "is" entry
When the rule runs
Then the remote cluster is not skipped and its rows are part of the aggregation
And the exception excludes its rows on the coordinator
And the rule has no warning about a function that a cluster does not support
```

**Execution:**
- [x] ✅ Pass
- [ ] ❌ Fail
- [ ] 🚫 Blocked

_If Fail or Blocked, reply to this comment with details (env, build, repro steps)._

</details>

---

## Test Coverage Summary

**Total scenarios:** 122

| Feature area | Scenarios | P0 | P1 | P2 | Automated | Manual only |
|---|---|---|---|---|---|---|
| Exceptions on source fields keep working | 24 | 10 | 12 | 2 | 17 | 7 |
| Exceptions on computed columns | 44 | 8 | 25 | 11 | 35 | 9 |
| Items that are not applied or refused, and how they are reported | 16 | 1 | 11 | 4 | 16 | 0 |
| Failure handling | 4 | 1 | 3 | 0 | 4 | 0 |
| Dependency data lifecycle | 4 | 0 | 2 | 2 | 1 | 3 |
| Closing alerts from the exception flyout | 7 | 1 | 4 | 2 | 5 | 2 |
| Column suggestions in the exception form | 16 | 0 | 13 | 3 | 13 | 3 |
| Spaces and cross-cluster search (to confirm) | 7 | 0 | 3 | 4 | 5 | 2 |
| **Total** | **122** | **21** | **73** | **28** | **96** | **26** |

**Automated coverage notes:**
- The Automated column counts scenarios with at least one matching unit or API integration test. Almost all of them are partial: the tests check the generated clause, the compiler, the resolution of the items against the output columns or the split of the items by `applies_to` with mocked clients, not the alerts of a running rule. Only the "is" operator on one source field, and one exception on a column that the query computes with alert suppression, have an API integration test that runs a rule.
- Unit tests (Jest) for the DSL filter builder in `x-pack/solutions/security/plugins/lists/server/services/exception_lists/build_exception_filter.test.ts`: they cover the DSL clause per entry type, not the result of an ES|QL rule.
- Unit tests (Jest) for the new code in `x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/rule_types/esql/utils/end_stage_exceptions/` (`build_end_stage_clause.test.ts`, `resolve_end_stage_items.test.ts`, `apply_end_stage_exceptions.test.ts`, `invalid_exception_values_error.test.ts`, `end_stage_limit_exceeded_error.test.ts`, `build_rule_result_fields_trace_message.test.ts`, `build_absent_column_warnings.test.ts`, `get_exception_stage_ccs_failures.test.ts`, `build_unsupported_function_warning.test.ts`, `report_cluster_failures.test.ts`, `exceptions_clause_limit_error.test.ts`), in `esql.test.ts` ("exceptions at the end of the query") and in `utils/get_exception_items_for_rule.test.ts` and `utils/build_ignored_exception_items_warning.test.ts`: they cover the compiler, the resolution of the items against the output columns, the split of the items by `applies_to`, the orchestration and the wiring with mocked Elasticsearch clients. The validation of the structure of an item when it is saved has its own tests: `x-pack/solutions/security/plugins/lists/server/services/exception_lists/applies_to.test.ts`, `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/validate_item.test.ts`, `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/api/applies_to.test.ts` and the API integration tests in `x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/lists_and_exception_lists/exception_lists_items/trial_license_complete_tier/items/applies_to_exception_list_items.ts`. The API integration tests are written and have not been run. The scenarios that name these tests cover what the API saves or refuses, not what the rule does.
- API integration tests in `x-pack/solutions/security/test_suites/test-suites-security-solution-apis/test_suites/detections_response/detection_engine/rule_execution_logic/esql/trial_license_complete_tier/`: `esql.ts` and `esql_suppression.ts` each have one "with exceptions › should apply exceptions" test with an "is" entry on `client.ip`. `esql_suppression.ts` also has one test for an exception on a column that the query computes ("with exceptions › on a column that the query computes"), which creates its item with `applies_to: rule_result_fields`. These tests are written but have not been run yet.
- Five scripts at the root of the repository run against a live stack. `esql_exceptions_try_matrix.mjs` runs `esql_exceptions_try.mjs` for every combination of exception kind, field type, operator and invalid value (one item, two items, and lists of two or three exceptions), and compares each run with what the script predicts. The script predicts the warnings of the items on a column that the query does not output, and its results from before that change are ignored (KEY_VERSION v4): the matrix has to run again before the plan reports a count. `esql_exceptions_suppression.mjs` runs a rule with alert suppression and two exceptions (one on a computed column, one on a source field), and then a second run over a 30-minute suppression window, and compares the suppressed document counts of the alerts with what it expects. `esql_exceptions_smoke.mjs` creates lists with several exceptions, each with several items, one target document per exception and one document that no exception excludes, runs the rule through Kibana, and compares the alerts with what it expects. `esql_exceptions_try.mjs` is interactive: you describe an exception (where its field lives, its type, its operator, and whether its value is invalid), and it creates the rule, runs it and compares the alerts and the rule status with the expected placement. Two earlier runs, which are not in the repository, excluded the expected rows for 27 operator and type cases against Elasticsearch, and compared `is`, `matches` and their negatives on a computed `text` column with the same exceptions on a `keyword` field, through real rules in Kibana.
- Column suggestions: Jest tests in `x-pack/solutions/security/plugins/security_solution/public/detection_engine/rule_exceptions/logic/use_esql_output_column_options.test.ts` (which rules and which `applies_to` give columns, the type mapping, no request otherwise), `x-pack/solutions/security/plugins/lists/public/exceptions/components/builder/entry_esql_output_column.test.tsx` and `exception_items_renderer_rule_result_fields.test.tsx` (the combo box, the free name, the warnings, the saved column, loading, the combo box without suggestions, the text box and the unchanged source field list), `x-pack/solutions/security/packages/kbn-securitysolution-exceptions-common/rule_result_fields/entry_column_type_problem.test.ts` (the operator and value check that the form uses) and the agreement test with the compiler in `build_end_stage_clause.test.ts` and `.../flyout_components/item_conditions/index.test.tsx` (the wiring). They mock the request of the columns; none of them runs the query, and no Scout or Cypress test covers the form. A run by hand with a headless browser checked the scenarios of the area before these changes: a column of a type that is not supported is selectable and shows a warning, a failed request leaves the combo box without options, no warning for a column of type null or for a skipped item, the shared list choice in a rule form, the case and spaces of the typed name, and the warnings of the operator and the value. The scenarios that these changes touch have their boxes unticked. Unit tests cover them.
- Closing alerts: the unit tests in `alerts_actions/utils.test.ts` and in `rule_result_fields/infer_runtime_type.test.ts` check the runtime type that the flyout sends for a computed column, which comes from the columns of the rule query, or is `keyword` with the warning when they are not available. `add_exception_flyout/index.test.tsx` checks that the options are offered. The close itself has no automated test for computed columns. Requests sent by hand, not through the flyout, closed the right alerts for keyword, ip and date columns. The close by a number on an `integer` or `long` column has no run with the type `keyword` yet.
- Not covered: no Scout or Cypress test exercises exceptions on the output columns, and the only API integration test that does (the one on alert suppression) has not been run. No automated test checks, with a running rule, the warning of a rule that is not an ES|QL rule, the trace message of the exceptions, the probe request or the regression matrix of operators and field types for ES|QL rules. Every scenario marked "No existing tests found" needs manual execution or a new automated test.

## Test Execution Notes

**P0: run first, block release if failing:**
- "is" excludes the documents that hold the value, for each supported field type
- "is not" excludes the documents that do not hold the value, including those without the field
- "is one of" excludes the documents that hold any of the values
- "matches" excludes the documents whose value fits the pattern on keyword and text fields
- "exists" excludes the documents that have the field
- The entries of one item are combined with AND
- The items of a list are combined with OR
- A value list excludes the documents whose value is in the list
- An exception on a source field changes the aggregates of an aggregating rule
- "is not" on a field that exists nowhere excludes every document
- An exception on a STATS output column excludes only the matching alert rows
- An exception on a renamed column excludes only that row and leaves the other rows unchanged
- An exception on an EVAL column excludes the rows with that value
- "is not" on a computed column excludes the rows with another value and the rows without a value
- "is one of" on a computed column excludes the rows that hold any of the values
- "is" on a text computed column excludes the rows by the whole value and respecting case, as on a keyword column
- A shared list with source items and output-column items applies each item in the right place, and a query rule drops the output-column items and warns
- Placement follows applies_to: a source item and an item on the output columns with the same name test different values
- A value that does not fit the column type is saved by the API and fails the rule
- If the output columns cannot be read, the rule fails

**P1: run before release, high-impact regressions:**
- "is not one of" excludes the documents that hold none of the values
- "does not match" excludes the documents whose value does not fit the pattern
- "does not exist" excludes the documents that lack the field
- A multi-valued field is excluded when any one of its values matches
- A date value excludes the unit that it names, and only the first day for a month or year value
- A nested entry excludes a document only when one nested object satisfies every inner entry
- A value list that cannot be processed is reported on the rule and the other exceptions still apply
- A field type that Elasticsearch rejects fails the rule and creates no alert
- The rule keeps creating alerts from the documents that the exceptions do not exclude when many documents are excluded
- An expired exception item is not applied
- Items of the rule's own list and of a shared list both apply
- A rule preview applies the exceptions
- "is not one of" on a computed column excludes the rows that hold none of the values
- "matches" on a keyword computed column excludes the rows whose whole value fits the pattern
- "does not match" on a keyword computed column excludes the rows whose value does not fit the pattern
- "exists" on a computed column excludes the rows that have a value
- "does not exist" on a computed column excludes the rows that are empty
- "is" works on each supported computed column type
- A date value on a computed date column excludes the unit that it names
- "is one of", "is not" and "is not one of" on a text computed column behave as on a keyword column for multi-valued, missing and mixed-case values
- An item with several entries on computed columns combines them with AND, including an entry with an exclusive operator
- An item on the output columns tests every entry on the columns of the output, including one named like a source field
- The exception stage works when the query ends with SORT and LIMIT
- A LIMIT in the rule query applies before an exception on a computed column and the rule can return fewer alerts than the LIMIT
- An exception on a source field applies before the LIMIT and the rule still returns as many alerts as the LIMIT
- A rule with more rows than the maximum alerts still creates the allowed number of alerts after the exceptions
- A row with no value in the computed column is kept by "is"
- Many exception items are joined with AND in one WHERE stage
- Items that need more than 500 left parentheses are written as several WHERE stages in their order
- A CIDR value on a computed ip column excludes every address in the range, including multi-valued columns
- An exception on a computed column excludes rows before alert suppression: they create no alert and are not counted as suppressed
- A rule with alert suppression over a time window applies the exception on every run
- An exception on a double column applies for "exists" only
- A nested exception stays in the DSL filter, even when the query creates a column named like its path
- More than 200 comparisons fail the rule, name the limit and the largest items
- A text column is compared the same after STATS, LIMIT and MV_EXPAND
- "matches" and "does not match" on a text computed column compare the whole value and respect case, as on a keyword column
- A value that the DSL filter accepts and the compiler does not write is saved by the API and fails the rule
- An item with an entry that has an inclusive operator on a column that the query does not output is not applied and warns the rule
- An entry with an exclusive operator on a column that the query does not output is left out of the item, and the rule warns
- An item whose entries all have an exclusive operator on columns that the query does not output excludes every row and warns the rule
- Items that cannot be written fail the rule with one message that writes each reason once
- An entry on a column of a type that is not supported is saved by the API and fails the rule
- "matches" on a column that is not a string is saved by the API and fails the rule
- A value list or nested entry on an item on the output columns is refused when the item is saved
- The trace message lists the applied items by value
- An item with os_types is refused when it applies to the output columns, and a source item keeps its os_types in the DSL filter
- A rule with no items on the output columns sends no probe request
- The probe of the output columns sends the filter of the real request
- When a cluster sets a parser limit below the default, a rule with many exceptions fails and the message names the setting
- A deleted exception item stops excluding on the next run, in both positions
- An edited exception value applies on the next run
- "Close this alert" closes the alert that the user started from, for an item on computed columns
- "Close all alerts that match this exception" closes the alerts that hold the value of a keyword computed column
- Bulk close finds the alerts by an ip, a numeric, an aggregated, a date or an unsigned_long computed column with the type of the column of the query
- Bulk close closes only the open alerts of the rules that the item is added to
- The form suggests the columns that the rule query returns, with their type
- For an aggregating rule, the form suggests only the columns of the aggregation
- An item created with a suggested column excludes the rows of that column
- The form for editing an item shows its saved column, and the user can change it to another suggestion
- The exception flyout of an alert of an ES|QL rule suggests the columns of that rule
- The user can enter a column name that is not a suggestion
- The form warns about a column of a type that is not supported and about a pattern that is too long, and not about a name that the query does not output
- If the query cannot be run, the field has no suggestions and the user can still create the item
- If the user cannot read the indices of the query, the field has no suggestions
- The form has no suggestions for a shared list, for several rules, or for source documents
- An update changes `applies_to` only with an explicit value, and an overwrite import validates the result
- The "Computed columns" choice is disabled only when none of the rules of the item is an ES|QL rule
- The edit form changes what an item applies to and sends an explicit null for the source fields
- "Investigate in timeline" leaves out the items on computed columns
- The form warns that an operator cannot test the type of the selected column, and the rule fails when it runs
- The form warns that a value cannot be used on the type of the selected column, and the rule fails when it runs
- A remote cluster that does not know a function of the exceptions is named in a warning that lists the exception items
- A function that the rule query calls is not blamed on the exceptions, even when the exceptions call it too
- When the remote cluster lacks a function of the rule query and one of the exceptions, only the first one in the query is reported

**P2: run as capacity allows, limited blast radius:**
- A field mapped with different types in two indices is matched per index by the DSL filter
- Exceptions apply on a rule that uses alert suppression
- A date value on a computed date_nanos column excludes the unit that it names
- An item that needs more than 500 left parentheses on its own fails the rule and names the item
- A multi-valued computed column is excluded when any value matches
- A column name with a hyphen or a dot can be used in an exception
- An aggregating rule with alert suppression applies the exception to the aggregated rows
- A column named with a reserved word is quoted
- A comment at the end of the rule query does not swallow the exception stages
- After MV_EXPAND, an exception on a computed column excludes the row and an exception on the source field excludes the document
- A keyword field with a normalizer differs between the DSL filter and a computed column
- A date format that the compiler does not write is saved by the API and fails the rule
- A text source field and a computed text column can exclude different documents for the same exception
- Splitting an item into several items does not change the count of comparisons
- A rule query with many WHERE conditions of its own shares the clause budget with the exceptions
- An "is one of" list is written as one call, whatever its length
- Items that would make the query longer than 1,000,000 characters fail the rule and name the limit
- A field that is mapped later changes what its item matches, and the item stays in the DSL filter
- Editing the rule query to rename a column or to change its type changes what its exception does
- Exceptions on a computed column apply for a rule in a non-default space
- Exceptions apply for a rule that reads a remote cluster
- The flyout warns that the exception uses runtime or non-ECS fields, and does not warn that a computed column cannot be resolved
- Closing alerts by an exclusive operator or a multi-valued column is checked before release (not verified yet)
- A column of a type that is not supported can be selected, and the form warns that the rule fails
- The field shows a loading state while the columns load, and the user can type meanwhile
- The suggestions follow the saved query of the rule after it is edited
- The warning for a remote cluster names at most 5 exception items and counts the others
- An aggregating rule that reads an older remote cluster has no warning about the exceptions

---

<details>
<summary>📊 Issue Clarity Assessment</summary>

Not applicable: no GitHub issue was used. The plan was derived from `esql_exceptions_proposal.md`, `esql_exceptions_v1_inventory.md` and the implementation on the branch `esql-end-stage-exceptions`. Create an issue for the work and regenerate the plan with the `test-plan-generator` skill if a scored assessment is needed. ⚠️

</details>

---

*🤖 Generated by claude-sonnet-5-5 on 2026-10-02*
