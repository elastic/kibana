---
navigation_title: "Kibana"
mapped_pages:
  - https://www.elastic.co/guide/en/kibana/current/release-notes.html
  - https://www.elastic.co/guide/en/kibana/current/whats-new.html
---

# Kibana release notes [kibana-release-notes]

Review the changes, fixes, and more in each version of Kibana.

To check for security updates, go to [Security announcements for the Elastic stack](https://discuss.elastic.co/c/announcements/security-announcements/31).

For Elastic's statement on post-quantum cryptography readiness and PQC support across the stack, go to the [Post-quantum security blog](https://www.elastic.co/blog/post-quantum-security-how-elastic-is-prepared).

% Release notes include only features, enhancements, and fixes. Add breaking changes, deprecations, and known issues to the applicable release notes sections.

% ## version.next [kibana-X.X.X-release-notes]

% ### Features and enhancements [kibana-X.X.X-features-enhancements]
% *

% ### Fixes [kibana-X.X.X-fixes]
% *

% FEATURES, ENHANCEMENTS, FIXES
% Paste in index.md

## 9.6.0 [kibana-9.6.0-release-notes]

### Features and enhancements [kibana-9.6.0-features-enhancements]

#### Elastic Agent Builder [kibana-9.6.0-features-agent-builder]
* Paste an image into the Agent Builder chat input to give an agent visual context, then ask follow-up questions about it [#293756]({{kib-pull}}293756).
* Show attachments that an API call or workflow step adds to a conversation as inline cards in the conversation timeline [#293080]({{kib-pull}}293080).
* Add a conversation sharing option that lets you manage private and public access to a conversation [#286645]({{kib-pull}}286645).
* Show the conversation title on the left and a **Read-only** indicator on read-only conversations [#286860]({{kib-pull}}286860).
* Turn on the Agent Builder tools that describe and run {{es}} and {{kib}} APIs by default, so agents can look up an API's parameters and call it on your behalf. Browsing every available API now has its own advanced setting, `agentBuilder:apiDiscovery` [#291541]({{kib-pull}}291541).
* Enable administrators to set a default agent for a space. Other users see only that agent in the agent selector [#284512]({{kib-pull}}284512).
* Add an experimental `POST /api/chat/message` endpoint that sends a message to an agent and returns its text answer and conversation ID [#294516]({{kib-pull}}294516).
* Add streaming support to the agent-to-agent (A2A) endpoint [#287763]({{kib-pull}}287763).
* Make connectors in Agent Builder available as a technical preview. You no longer need to turn on the `agentBuilder:experimentalFeatures` advanced setting to use them [#286620]({{kib-pull}}286620).
* Make agents aware of the Elastic deployment they run in, including the deployment type, {{stack}} version or Serverless project type, space solution view, and license [#294878]({{kib-pull}}294878).
* Add a space setting to include frozen tier data by default in built-in tools [#299437]({{kib-pull}}299437).
* Add an `include_frozen` parameter to built-in tools and an **Include frozen tier data** option to custom {{esql}} and index search tools [#297481]({{kib-pull}}297481).
* Support {{esql}} views in Agent Builder tools [#293685]({{kib-pull}}293685).
* Add MCP tool annotations, such as `readOnlyHint` and `destructiveHint`, to the tools that the Agent Builder MCP server exposes [#284764]({{kib-pull}}284764).
* Include OpenTelemetry user attributes (`user.id`, `user.name`, and `user.hash`) in conversation traces, following the Gen AI tracing privacy settings [#282858]({{kib-pull}}282858).
* Apply the Agent Builder tracing Gen AI privacy settings per space [#290750]({{kib-pull}}290750).
* Add the conversation title to traces [#281166]({{kib-pull}}281166).
* Report tool errors in traces [#277689]({{kib-pull}}277689).
* Show skill names instead of skill IDs in the UI [#278065]({{kib-pull}}278065).
* Make the `create_visualization` tool choose a time range from the earliest and latest values in your data, so charts for historical or sample data are no longer empty [#287090]({{kib-pull}}287090).
* Update the `cases-analytics` skill in Agent Builder so agents can filter and group cases by template when they query the cases analytics indices [#291716]({{kib-pull}}291716).
* Enable agents to find case templates by name, so you can ask an agent to create a case from a template without knowing its ID. If the name matches more than one template, the agent asks you which one to use [#287744]({{kib-pull}}287744).
* Add an Agent Builder tool to attach saved dashboards, maps, Discover sessions, and Lens visualizations to a case [#279680]({{kib-pull}}279680).
* Add the built-in anomaly detection skills, which help agents query anomaly results with {{esql}}, troubleshoot anomaly detection jobs, and manage jobs [#270306]({{kib-pull}}270306).
* Add guidance for anomaly charts, the anomaly swim lane, and the single metric viewer to the anomaly detection skills [#284519]({{kib-pull}}284519).
* Add a guided anomaly detection job creation flow to Agent Builder chat [#286656]({{kib-pull}}286656).
* Update the PagerDuty MCP connector to support the consolidated `browse_*` and `manage_*` tools that PagerDuty now provides. The connector no longer has its previous read actions. To migrate, refer to [{{kib}} 9.6.0 breaking changes](breaking-changes.md#kibana-9.6.0-breaking-changes) [#295823]({{kib-pull}}295823).

#### {{alerting-v1-system}} [kibana-9.6.0-features-classic-alerting]
* Add support for recurring maintenance windows and scheduled reports on the last day of the month [#288008]({{kib-pull}}288008).
* Prefix the subject of emails that Elastic Cloud trial deployments send through the built-in Elastic email service with `[Elastic Cloud Trial]` [#276705]({{kib-pull}}276705).
* Use fixed subject and message content when you test the email connector with an HTTP request, to check that {{kib}} can send an email to a recipient [#288664]({{kib-pull}}288664).
* Use the `event.ingested` field, when available, in anomaly detection alerting rule queries to avoid duplicate alerts [#279347]({{kib-pull}}279347).
* Add a percentage threshold option to the delayed data check of the anomaly detection jobs health rule. You can now alert on a percentage of missed documents instead of a fixed count [#272076]({{kib-pull}}272076).

#### {{alerting-v2-system}} [kibana-9.6.0-features-universal-alerting]
* Make {{alerting-v2-system-short}} generally available and turn it on by default. {{alerting-v2-system-short}} is the {{esql}}-based alerting system. You can detect conditions in your data with {{esql}} rules, track them as alerts, and route notifications with action policies. {{alerting-v1-system-short}} stays available next to it. {{alerting-v2-system-short}} relies on Workflows [#296546]({{kib-pull}}296546), [#297284]({{kib-pull}}297284).
* Add an `alert_url` field to each alert that {{alerting-v2-system-short}} action policies pass to workflows. The field links to the alert details page [#300017]({{kib-pull}}300017).
% The PR and its backport carry release_note:fix, but the release note in the PR says it adds a field. Listed as an enhancement.

#### Cases [kibana-9.6.0-features-cases]
* Add an API to create, read, update, and delete case templates [#280144]({{kib-pull}}280144).
* Add an API that lists the global fields and template fields you can set on a case, for a given owner and an optional template. The response includes the key to use in `extended_fields` [#279684]({{kib-pull}}279684).
* Apply a case template's default values when you create a case through the API with a `template`. Values that you send in the request take precedence [#280143]({{kib-pull}}280143).
* Enforce required global fields on API and workflow case creation when case templates are enabled, and accept `extended_fields` on the public and workflow case create and update APIs [#283350]({{kib-pull}}283350).
* Warn you in the field library and the template editor when a required field has no default value. The field library also tells you, before you first save a field, that its name and type can't change afterward [#285453]({{kib-pull}}285453).
* Improve the Cases UI. The cases list moves its filters to a second row, you can collapse and expand comments and attachments, the attributes panel stays in place and you can resize it as you scroll the activity, and template fields share one edit mode with a single **Save** [#282197]({{kib-pull}}282197).
* Add limits to case templates: up to 200 templates per owner, 200 fields per template, and 30,000 characters per template definition. The field library editor also validates field definitions and default values before you save [#281650]({{kib-pull}}281650).
* Store the username, full name, and email of case assignees on the case and in the cases analytics index. {{kib}} fills them in when you create a case or change its assignees, and does not backfill existing cases. To turn this off, set `xpack.cases.assigneeIdentity.enabled` to `false` [#281579]({{kib-pull}}281579).
* Run workflows without leaving Cases. Select **Run workflow** from the case view, from the cases list for up to 10 cases at once, or from attachments and observables in a case. The case activity records each run [#287993]({{kib-pull}}287993), [#287999]({{kib-pull}}287999), [#296254]({{kib-pull}}296254).
* Show where each case action came from, such as an agent, a workflow, a rule, an attack, or the API, in the case activity, and filter the activity by source. Select an agent or workflow name to open the conversation or the workflow execution. Actions recorded before this release show **Not recorded** [#287149]({{kib-pull}}287149), [#291285]({{kib-pull}}291285).
* Delete several observables from a case at once. In the **Observables** section of the case's **Attachments** tab, select the observables, then select **Bulk actions** → **Delete** [#295408]({{kib-pull}}295408).
* Customize the **Similar cases** tab, which lists other cases that share observables with the current case. Select **Columns** to show details such as assignees, comments, and custom fields, and select a column header, such as **Status** or **Severity**, to sort. The newest cases now appear first [#295985]({{kib-pull}}295985), [#298672]({{kib-pull}}298672).
* Add public Cases attachments APIs under `/api/cases/{caseId}/attachments` in technical preview. They cover the legacy `/comments` APIs and return a single attachment format for all attachment types [#294886]({{kib-pull}}294886).

#### Connectivity [kibana-9.6.0-features-connectivity]
* Add the Microsoft Teams inbound event triggers, which start a workflow when a channel message or chat message is posted, when a channel or chat is created, or when a member is added to a team [#297619]({{kib-pull}}297619).
* Add the ServiceNow inbound event triggers, which start a workflow when an incident is created, updated, or resolved, when a comment or work note is added, or when a change approval changes state [#296750]({{kib-pull}}296750).
* Add send actions to the Microsoft Teams connector [#287946]({{kib-pull}}287946).
* Add write actions to the ServiceNow connector [#283817]({{kib-pull}}283817).
* Add write actions to the GitHub connector [#283473]({{kib-pull}}283473).
* Add eight write actions to the Gmail connector: `listLabels`, `modifyLabels`, `markAsRead`, `markAsUnread`, `trashMessage`, `untrashMessage`, `sendMessage`, and `replyMessage`. These actions require OAuth 2.0 authorization code authentication with the `gmail.modify` scope [#284912]({{kib-pull}}284912).
* Add 14 write actions to the Jira Cloud connector to create and update issues, post comments, transition statuses, assign users, manage attachments, and more [#284910]({{kib-pull}}284910).
* Add the `getBlacklist` action to the AbuseIPDB connector, return the last reported date for an IP address, and accept IPv6 addresses. The connector is available in Agent Builder and Workflows [#284667]({{kib-pull}}284667).
* Add the Azure SQL connector, available in Agent Builder [#294876]({{kib-pull}}294876).
* Add the Azure Functions connector, available in Agent Builder [#293758]({{kib-pull}}293758).
* Add the Azure AKS connector, available in Agent Builder [#289161]({{kib-pull}}289161).
* Add the Azure Monitor connector, available in Agent Builder [#282353]({{kib-pull}}282353).
* Add the Amazon EKS connector, available in Agent Builder [#289144]({{kib-pull}}289144).
* Add the Amazon CloudWatch connector, available in Agent Builder [#282281]({{kib-pull}}282281).
* Add the AWS X-Ray connector, available in Agent Builder [#282264]({{kib-pull}}282264).
* Add the OpenSearch and Amazon OpenSearch Service connector, available in Agent Builder [#282554]({{kib-pull}}282554).
* Add the Google Kubernetes Engine connector, available in Agent Builder [#289111]({{kib-pull}}289111).
* Add the Google Cloud Secret Manager connector, available in Agent Builder and Workflows [#284100]({{kib-pull}}284100).
* Add the Google Cloud IAM connector, available in Agent Builder and Workflows [#283471]({{kib-pull}}283471).
* Add the Google Cloud Monitoring connector, available in Agent Builder [#282428]({{kib-pull}}282428).
* Add the Prometheus connector, available in Agent Builder and Workflows. It expands and renames the Prometheus Alertmanager connector [#282364]({{kib-pull}}282364), [#282238]({{kib-pull}}282238).
* Add the Datadog connector, available in Agent Builder and Workflows [#281810]({{kib-pull}}281810).
* Add the Dynatrace connector, available in Agent Builder and Workflows [#281816]({{kib-pull}}281816).
* Add the New Relic connector, available in Agent Builder and Workflows [#281144]({{kib-pull}}281144).
* Add the Grafana connector, available in Agent Builder and Workflows [#281141]({{kib-pull}}281141).
* Add the Sentry connector, available in Agent Builder and Workflows [#281136]({{kib-pull}}281136).
* Add the PostHog connector, available in Agent Builder [#281149]({{kib-pull}}281149).
* Add the Rootly connector, available in Agent Builder and Workflows [#281142]({{kib-pull}}281142).
* Add the Zabbix connector, available in Agent Builder [#282937]({{kib-pull}}282937).
* Add the SolarWinds Platform connector, available in Agent Builder and Workflows [#295471]({{kib-pull}}295471).
* Add the Kubernetes connector as a technical preview, available in Agent Builder and Workflows, to read and modify cluster resources through the Kubernetes REST API [#275922]({{kib-pull}}275922).
* Add the Argo CD connector for GitOps application management, available in Agent Builder [#280074]({{kib-pull}}280074).
* Add the Ansible Control Server connector for AWX and Controller jobs, available in Agent Builder and Workflows [#280115]({{kib-pull}}280115), [#297437]({{kib-pull}}297437).
* Add the Jenkins connector, available in Agent Builder and Workflows [#281935]({{kib-pull}}281935).
* Add the Buildkite connector, available in Agent Builder and Workflows [#281927]({{kib-pull}}281927).
* Add the ThreatQ connector for intelligence searches and triage updates, available in Agent Builder and Workflows [#291383]({{kib-pull}}291383).
* Add the MISP connector, available in Agent Builder and Workflows [#286746]({{kib-pull}}286746).
* Add the Google Threat Intelligence connector, available in Agent Builder and Workflows [#285533]({{kib-pull}}285533).
* Add the URLScan.io connector, available in Agent Builder and Workflows [#284125]({{kib-pull}}284125).
* Add the Censys connector, available in Agent Builder and Workflows [#274568]({{kib-pull}}274568).
* Add the Sublime Security connector as a technical preview, available in Agent Builder and Workflows, to search flagged email, retrieve verdicts, and quarantine, trash, or restore message groups [#279707]({{kib-pull}}279707).
* Add the Okta connector, available in Agent Builder and Workflows [#283353]({{kib-pull}}283353).
* Add the UniFi connector for Network and Protect, available in Agent Builder and Workflows [#283915]({{kib-pull}}283915), [#283925]({{kib-pull}}283925).
* Add the GitLab REST API connector, available in Agent Builder [#292140]({{kib-pull}}292140).
* Add the Bitbucket Cloud connector, available in Agent Builder [#288824]({{kib-pull}}288824).
* Add the Databricks connector, available in Agent Builder [#280518]({{kib-pull}}280518).
* Add the Monday.com connector, available in Agent Builder and Workflows [#279558]({{kib-pull}}279558).
* Add the external {{es}} connector, available in Agent Builder [#288447]({{kib-pull}}288447).
* Add the MongoDB connector, available in Agent Builder, with the `find`, `aggregate`, `count`, and `listCollections` actions [#279607]({{kib-pull}}279607).
* Add the GraphQL connector, available in Agent Builder [#279501]({{kib-pull}}279501).
* Add the Trello connector, available in Agent Builder, so agents can search and browse boards, lists, and cards, create and update cards, and post comments [#277890]({{kib-pull}}277890).
* Add the Workday connector, available in Agent Builder [#275226]({{kib-pull}}275226).
* Add the Google Docs connector, available in Agent Builder, so agents can read documents as Markdown and apply batch updates [#285260]({{kib-pull}}285260).
* Add a **Display options** control to the **Connectors** list that hides deprecated connectors by default [#289130]({{kib-pull}}289130).

#### Dashboards and Visualizations [kibana-9.6.0-features-dashboards-visualizations]
* Add custom content panels with your own HTML and CSS to dashboards, and render them inside Agent Builder conversations [#286439]({{kib-pull}}286439), [#289506]({{kib-pull}}289506).
* Add an **Enhance** action to dashboards in edit mode so an agent can improve the dashboard's text, layout, and chart presentation. The action appears when Agent Builder is available, you can edit the dashboard, and at least one panel uses an {{esql}} query [#292666]({{kib-pull}}292666), [#288432]({{kib-pull}}288432).
* Add undo and redo capabilities to dashboards, available using the toolbar and keyboard shortcuts [#277103]({{kib-pull}}277103).
* Add an **Import dashboard** action to the dashboard listing page, and show why a JSON file was rejected when an import fails [#289891]({{kib-pull}}289891), [#298913]({{kib-pull}}298913).
* Add an **Export JSON** panel action that opens a flyout where you can view and download the panel's JSON definition [#273427]({{kib-pull}}273427).
* Enable the Agent Builder dashboard tool to add a visualization or custom content panel that is already in the conversation to a dashboard. The panel you approved in chat is the one that lands on the dashboard [#290219]({{kib-pull}}290219).
* Rename the built-in Agent Builder dashboards skill from `dashboard-management` to `dashboards`, so you select it with `/dashboards` in chat. Custom agents that list `dashboard-management` no longer load the skill, and the built-in skill overrides a custom skill with the ID `dashboards` [#294574]({{kib-pull}}294574).
* Filter the results of the dashboards and links list API endpoints by tag name. Use the `tag_names` and `excluded_tag_names` parameters [#278874]({{kib-pull}}278874).
* Add an API to manage Links panels that you save to the library [#268783]({{kib-pull}}268783).
* Add a badge to visualization, Discover session, Vega, and custom content panels when **Fast mode** ({{esql}} approximation) is applied to the results [#288709]({{kib-pull}}288709).
* Add multiple layers, including annotation and reference line layers, to XY charts that use {{esql}} queries [#285350]({{kib-pull}}285350).
* Add a gradient fill option to area charts. New area charts use the gradient fill by default, and existing charts keep the solid fill [#277546]({{kib-pull}}277546), [#297161]({{kib-pull}}297161).
* Add a **Progress bar** cell display option to tables. You can also set it through the Visualizations API [#272407]({{kib-pull}}272407), [#300941]({{kib-pull}}300941).
* Display `(null)` values as `-` in Discover and table visualizations [#290109]({{kib-pull}}290109).
* Add an option to show the secondary metric name in a tooltip on metric charts [#292090]({{kib-pull}}292090).
* Add line wrapping for large axis tick labels in categorical XY charts [#282701]({{kib-pull}}282701).
* Change the default legend size to **Auto**, and always show the **Auto** option in the legend size list. Existing charts that used the default or the **Medium** legend size now use **Auto**, so their layout can change [#298233]({{kib-pull}}298233), [#296832]({{kib-pull}}296832).
* Support {{esql}} variables in Vega visualizations [#285778]({{kib-pull}}285778).
* Filter a dashboard by selecting a value in a chart that is built on an {{esql}} view. The filter applies when the selected column is a field of the underlying index [#293464]({{kib-pull}}293464).
* Highlight only the matched part of a metric name in search results [#284603]({{kib-pull}}284603).
* Add a **Cancel** button for loading dashboards, and cancel in-progress searches when you leave a dashboard or Discover, so {{es}} stops running them [#283781]({{kib-pull}}283781), [#281168]({{kib-pull}}281168), [#287949]({{kib-pull}}287949).
* Show a notice in the options list popover when results are partial because of a timeout or a document limit, rename the **Ignore timeout for results** setting to **Always load all results**, and apply the document limit when you search inside a control [#283726]({{kib-pull}}283726).

#### Data ingestion and {{fleet}} [kibana-9.6.0-features-data-ingestion-fleet]
* Add a **Restart agent** action for {{agent}}, available from the agent details page, the agent list, and the bulk actions menu, and through the {{fleet}} API [#293784]({{kib-pull}}293784).
* Sort the policies in the **Assign new policy to agent** modal alphabetically, and preselect the first one [#296067]({{kib-pull}}296067).
* Add a `policy_namespace` field to agent status change documents in the `logs-elastic_agent.status_change-default` data stream. The field holds the namespace of the agent's policy [#287194]({{kib-pull}}287194).
* Add a **Rotate uninstall token** button to the agent policy tamper protection settings and the `POST /api/fleet/uninstall_tokens/{agentPolicyId}/rotate` API [#278923]({{kib-pull}}278923).
* Add support for multiple download sources in {{fleet}}-managed agent policies, and for preconfigured agent binary download sources in `kibana.yml` [#290101]({{kib-pull}}290101), [#283454]({{kib-pull}}283454).
* Add the **Reserve disk space before upgrading agents** setting to agent binary download sources. When it's on, which is the default, agents reserve disk space for the new agent package before an upgrade, so an upgrade without enough space fails early. An agent policy with several download sources uses the setting of its first source [#304395]({{kib-pull}}304395).
* Add the **Include agent tags in events** agent policy advanced setting (`agent.features.include_tags_in_events.enabled`). When you turn it on, {{fleet}}-managed agents add their tags to every event they collect, so you can filter by tag in Discover, dashboards, and alerts [#300052]({{kib-pull}}300052).
* Group related integrations into a single collection tile in the integrations catalog. Select the tile to see the integrations in the collection [#287372]({{kib-pull}}287372), [#283107]({{kib-pull}}283107).
* Open the **Add integration** page, instead of the integration details page, when you select an integration tile in the integrations catalog. Integrations with nothing to configure keep opening their details page [#299010]({{kib-pull}}299010).
* When {{kib}} runs in FIPS mode, hide integrations that aren't FIPS compatible from the integrations catalog, and hide the policy templates that aren't FIPS compatible from the other integrations. Installing an integration that isn't FIPS compatible, or creating a policy for it, returns a `400` error. For registry installs and policy creation, you can override the check by setting `force: true` in the API request [#294706]({{kib-pull}}294706).
* Limit the cluster privileges that integration packages can request for agent API keys to `monitor` [#286084]({{kib-pull}}286084).
* Support integration packages built with package specification version 3.7 [#298093]({{kib-pull}}298093).
* Add the `allow_outdated_version` flag to the package registry install endpoints, so you can install a pinned package version that is older than the latest [#280316]({{kib-pull}}280316).
* Add an error type (`timeout`, `dns`, `connection`, `http`, or `unknown`) and a reason to the server logs and API error responses when {{fleet}} can't connect to the Elastic Package Registry [#279533]({{kib-pull}}279533).
* Validate the KQL query in the `agents` field of every {{fleet}} bulk agent action API, as the agent list API already does. The query can have up to 500,000 characters, and each agent ID up to 512 characters [#299837]({{kib-pull}}299837). The agent list and report APIs also return a `400` error when a sort field, an export field, or a query names a field that isn't in the agent mappings [#304105]({{kib-pull}}304105).
% Consider whether #299837 needs a breaking change entry: bulk routes that skipped KQL validation before now return a validation error for fields outside the agent mappings. The PR is not labeled breaking and its API contracts check calls the schema diff a false positive, so it stays an enhancement.

#### Data management [kibana-9.6.0-features-data-management]
* Add an **{{esql}} Views** management page to create, edit, preview, and delete {{esql}} views. To open the page, you need the `read_view_metadata` index privilege on `*`. Creating and editing views also requires `create_view`, and deleting them requires `delete_view` [#297834]({{kib-pull}}297834).
* Show lifecycle information in Index Management for hidden and system indices [#282137]({{kib-pull}}282137).

#### Developer tools [kibana-9.6.0-features-developer-tools]
* Add request body autocomplete suggestions in Console for more {{es}} endpoints, using the {{es}} specification [#278510]({{kib-pull}}278510).
* Automatically indent requests that contain comments in Console [#284527]({{kib-pull}}284527).
* Raise the limit for a string in a request body from `10000` to `100000` characters when you copy a request as a curl command in Console [#287526]({{kib-pull}}287526).

#### Discover [kibana-9.6.0-features-discover]
* Add the Discover sessions API, which is generally available. Use `/api/discover_sessions` to create, read, update, and delete Discover sessions, including {{esql}} and data view tabs, metrics tabs, and table settings [#297958]({{kib-pull}}297958).
* Make {{esql}} the default query mode when you open Discover [#297980]({{kib-pull}}297980).
* Add a **JSON** view mode to the Discover results table [#289802]({{kib-pull}}289802).
* Add the `discover:defaultEsqlQuery` advanced setting to override the default {{esql}} query [#281319]({{kib-pull}}281319).
* Add a sort by the time field to the initial {{esql}} query when the data view has a time field [#255532]({{kib-pull}}255532).
* Show a more prominent **Search** button in {{esql}} mode when the query differs from the query that produced the displayed results [#296621]({{kib-pull}}296621).
* Show recommended query cards on the {{esql}} empty state page [#294685]({{kib-pull}}294685).
* Show a new Discover tab as an empty page until you run a query [#289032]({{kib-pull}}289032).
* Keep **Fast mode** ({{esql}} approximation) turned on for a Discover session tab when you save and reopen the session [#282776]({{kib-pull}}282776).
* Show an indicator in Discover when **Fast mode** is applied to a query [#291464]({{kib-pull}}291464).
* Replace the **Documents**, **Patterns**, and **Field statistics** tabs with a **View as** dropdown in the Discover toolbar [#282141]({{kib-pull}}282141).
* Add a **Find similar values** button to the Discover table that analyzes the pattern of a single document, and add it to the Discover summary column in Observability [#249110]({{kib-pull}}249110), [#297525]({{kib-pull}}297525).
* Add a switch to show the **Summary** column together with the selected columns in the Discover table [#283538]({{kib-pull}}283538).
* Reorder the selected fields from the sidebar, with mouse or keyboard [#296098]({{kib-pull}}296098).
* Add a button to the field list that deselects all selected fields [#292355]({{kib-pull}}292355).
* Highlight matches in Discover results when you use the {{esql}} `HIGHLIGHT` command, instead of showing the raw `<em>` tags as plain text [#290050]({{kib-pull}}290050).
* Share direct links that open a specific document in the document viewer. This works from Discover, from a Discover panel on a dashboard, and from nested group-by grids [#289202]({{kib-pull}}289202), [#288942]({{kib-pull}}288942), [#282175]({{kib-pull}}282175).
* Remove pagination from the **Table** tab of the document viewer, so all fields appear in one scrollable and searchable list [#286231]({{kib-pull}}286231).
* Copy a value from the document viewer as it appears, without CSV quoting or escaping [#295837]({{kib-pull}}295837).
* Show line breaks and format JSON blocks in text fields in data table cell popovers [#276594]({{kib-pull}}276594).
* Add an optional Numeral.js format pattern to the **Color / Badge** field formatter for number fields [#298099]({{kib-pull}}298099).
* Add a `{{risonValue}}` variable to the **Url** field format template. Use it to link to {{kib}} pages when the value has characters that break the URL query state, such as a single quote [#282587]({{kib-pull}}282587).
* Show up to 10,000 matching indices, up from 100, when you create a data view [#285899]({{kib-pull}}285899).
* Add the data views API in `/api/data_views/v2`, which follows REST conventions [#298114]({{kib-pull}}298114).
* Show a warning in the data view editor when the configured time field doesn't exist, and stop showing an empty time field column in Discover [#297060]({{kib-pull}}297060).
* Show a disabled time range selector in Discover when the data view has no time field, and on Dashboards when no panel has one [#286858]({{kib-pull}}286858).
* Stop rounding relative time ranges, such as **Last 15 minutes**, by default in the time range selector. You can turn rounding on again in the time range selector settings [#280105]({{kib-pull}}280105).
* Increase the default value of the `search:timeout` advanced setting from 10 minutes to 20 minutes [#297511]({{kib-pull}}297511).
* Show more time buckets in the Discover histogram for {{esql}} queries [#292319]({{kib-pull}}292319).
* Show layouts tailored to your Observability and Security data in Discover when you use Classic navigation. Turn this off with the **Contextual profiles in Classic navigation** advanced setting [#296406]({{kib-pull}}296406).
* Allow renaming a Discover session from the header title [#295364]({{kib-pull}}295364).

#### {{es}} content connectors [kibana-9.6.0-features-elasticsearch-content-connectors]
* Add the Exchange Server native connector for Microsoft Exchange Server (on-premises) content [#298385]({{kib-pull}}298385).
* Add the **Maximum concurrent access control requests** advanced setting to SharePoint Online connectors in {{fleet}} to tune access control sync concurrency [#294250]({{kib-pull}}294250).
* Add the **Index full raw email (including headers)** setting to the Gmail and Outlook content connectors [#291419]({{kib-pull}}291419).
* Add the **Sync all mail folders** advanced toggle to the Outlook native connector. Turn it on to index all user mail folders in each mailbox, not only Inbox, Sent, Junk, and Archive [#291396]({{kib-pull}}291396).
* Add personal access token authentication fields to the Confluence Data Center and Jira Data Center connectors, for when password-based basic auth is disabled [#284332]({{kib-pull}}284332), [#284331]({{kib-pull}}284331).
* Update the Microsoft Teams content connector configuration to match the connectors service, which uses application-only authentication. The configuration now asks for a client secret or a certificate instead of a username and password [#287028]({{kib-pull}}287028).
* Clarify that Salesforce document level security applies per object type, not per record [#297728]({{kib-pull}}297728).
* Add an **Expand role members** toggle for compact document-level security to ServiceNow connectors, and an **Expand site group members** toggle to SharePoint Online connectors, in {{fleet}} [#288071]({{kib-pull}}288071), [#288070]({{kib-pull}}288070).

#### {{product.observability}} solution [kibana-9.6.0-features-observability-solution]
For the {{product.observability}} 9.6.0 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

#### {{elastic-sec}} solution [kibana-9.6.0-features-security-solution]
For the {{elastic-sec}} 9.6.0 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

#### {{es}} solution [kibana-9.6.0-features-elasticsearch-solution]
* Return a `400` error when a query rule, ruleset, or synonyms set ID in an API path contains characters other than letters, numbers, `_`, and `-`, or is longer than 512 characters [#276710]({{kib-pull}}276710).

#### {{esql}} editor [kibana-9.6.0-features-esql-editor]
* [{{esql}} Data Federation](elasticsearch://reference/query-languages/esql/esql-data-federation.md) (technical preview) is now [enabled by default](elasticsearch://reference/query-languages/esql/esql-data-federation.md#enable-the-feature) in {{es}} and {{kib}}. The management UI adds a wizard for creating datasets, federated identity authentication for Amazon S3 data sources on {{ech}}, and data source privileges in the role editor. This feature requires an Enterprise subscription.
* Redesign the {{esql}} editor. The time range selector moves next to the editor, the field where you filter with KQL or describe a query in natural language stays visible at the top in Discover, that field no longer shows the sources dropdown in KQL mode, and a **Stop** button appears while AI generates a query [#267922]({{kib-pull}}267922).
* Add {{esql}} views to the data source browser in the {{esql}} editor, with a filter that shows only views [#292608]({{kib-pull}}292608).
* Create an {{esql}} view from the {{esql}} editor in Discover and in dashboards. Find the option in the editor menu and in the query history [#294468]({{kib-pull}}294468).
* Expand the {{esql}} editor to fit a long query when you paste one or when AI inserts one [#279712]({{kib-pull}}279712).
* Enable filtering by a field that an {{esql}} query renames with `EVAL new = old`, when the original field exists in the index [#278075]({{kib-pull}}278075).

#### {{kib}} platform [kibana-9.6.0-features-kibana-platform]
* Disallow code generation from strings in Node.js by default, which hardens {{kib}} against code injection. Code that builds functions from strings at run time, such as `eval`, now fails unless an administrator sets the `KBN_DISALLOW_CODE_GEN_FROM_STRINGS` environment variable to `false` [#278233]({{kib-pull}}278233).
* Add the `frame-src` Content Security Policy (CSP) directive, with default allowed origins for Elastic-owned domains and embedded video providers, and the optional `csp.media_src` setting in `kibana.yml` [#281884]({{kib-pull}}281884), [#281412]({{kib-pull}}281412).
* Enforce the `img-src`, `font-src`, and `media-src` Content Security Policy directives by default on self-managed and {{ech}} deployments. {{kib}} now blocks fonts from hosts other than {{kib}} itself and `data:` URLs, and media from hosts other than {{kib}} itself and the Elastic CDN. To allow other hosts, set `csp.font_src` or `csp.media_src` [#298472]({{kib-pull}}298472).
* Add a certificate identity field, for strong identity verification, to cross-cluster API keys in API key management [#275610]({{kib-pull}}275610).
* Add the `filters` setting on a logger in `kibana.yml` to filter log records by metadata fields [#268372]({{kib-pull}}268372).
* Add `user.full_name` and `user.email`, when available, to audit logs [#287148]({{kib-pull}}287148), [#286616]({{kib-pull}}286616).
* Add the `process.memory.heap.limit` OpenTelemetry metric, which reports the V8 heap size limit in bytes [#295414]({{kib-pull}}295414).
* Add the `i18n.detectBrowserLocale` setting. Set it to `false` to stop {{kib}} from choosing the interface language from the browser's language preferences while each person can still choose their own language [#295756]({{kib-pull}}295756).
* Add the Brazilian Portuguese (`pt-BR`) locale, which you can set with `i18n.defaultLocale` [#291123]({{kib-pull}}291123).
* Add a **Remember last selected space** option to the **Spaces preferences** modal, so {{kib}} opens the last space you visited when you log in on {{ech}} and Serverless [#281118]({{kib-pull}}281118).

#### Machine learning and {{infer}} [kibana-9.6.0-features-machine-learning-inference]
* Find models faster on the Elastic {{infer-cap}} Service models page. You can sort models (**A to Z**, **Z to A**, **Newest**, or **Oldest**), see how many models match your search and filters, and filter by region. A **Model type** filter replaces the **LLM**, **Embedding**, and **Rerank** buttons. **Display options** show or hide preview, end-of-life, and region-blocked models, which are hidden by default [#296875]({{kib-pull}}296875), [#295536]({{kib-pull}}295536), [#292132]({{kib-pull}}292132), [#291222]({{kib-pull}}291222).
* See more about each model on the Elastic {{infer-cap}} Service page. Model cards show the provider, model name, and end-of-life date, and the models table adds the release date and the end-of-life date. The model flyout has a new header with the provider icon, model name, provider, and a link to the documentation. It also shows data retention, the regions where the model is available, and a banner when the model is in preview or at end of life. Deprecation and end-of-life notices are shorter and use consistent `YYYY-MM-DD` dates [#293692]({{kib-pull}}293692), [#293357]({{kib-pull}}293357), [#296909]({{kib-pull}}296909), [#295238]({{kib-pull}}295238), [#293331]({{kib-pull}}293331), [#292471]({{kib-pull}}292471), [#298474]({{kib-pull}}298474).
* Review and change the geographies and regions that your region preferences allow for Elastic {{infer-cap}} Service models. The **Region preferences** modal is redesigned, and before you save, the **Confirm region selection** modal lists the selected locations and the indexes and pipelines that still use endpoints that the policy would block, so you can review the conflict and save anyway. A new toggle removes a custom region policy and returns to the default of allowing all regions. The page header shows a **Restricted regions** badge when a policy is set. Models that your policy blocks are hidden by default, get a **Blocked** badge when you show them, and trigger a warning that you can dismiss in the model flyout. Region names now come from {{es}} [#287605]({{kib-pull}}287605), [#285264]({{kib-pull}}285264), [#289906]({{kib-pull}}289906), [#282769]({{kib-pull}}282769), [#290635]({{kib-pull}}290635), [#292471]({{kib-pull}}292471), [#286932]({{kib-pull}}286932), [#287211]({{kib-pull}}287211).
* Add the `genAiSettings:inferenceStreaming` setting, which is space-aware and defaults to `true`. Set it to `false` to make {{kib}} use non-streaming requests with {{infer}} endpoints that support them [#297712]({{kib-pull}}297712).
* Choose which sensitive values {{kib}} masks before it sends data to an AI model, on the new **Anonymization** page under **{{stack-manage-app}}** → **AI**. The page is available in every solution with an Enterprise license. You can turn masking on or off, turn on built-in rules for values such as email addresses, IP addresses, and host and account names, add your own patterns, and test a pattern before you save it. The page replaces the `ai:anonymizationSettings` advanced setting, which no longer appears in **Advanced Settings** [#295895]({{kib-pull}}295895), [#295894]({{kib-pull}}295894), [#297148]({{kib-pull}}297148), [#293633]({{kib-pull}}293633).
* Install the Elastic product documentation when the server starts, and add the product documentation tool to the default Elastic agent tools, when the Elastic {{infer-cap}} Service is available [#275476]({{kib-pull}}275476).
* Add reasoning effort controls (**Low**, **Medium**, and **High**) to the **Add endpoint** modal of the Elastic {{infer-cap}} Service for chat completion endpoints [#270869]({{kib-pull}}270869).
* Support multi-value fields, which you enter as tags, when you create an {{infer}} endpoint. For example, you can now enter OAuth2 scopes for OpenAI and Azure OpenAI endpoints [#290352]({{kib-pull}}290352).
* Show a sparkline, with a marker at the change point, in the **Summary** column of {{esql}} `CHANGE_POINT` results in Discover [#286173]({{kib-pull}}286173).

#### Workflows [kibana-9.6.0-features-workflows]
* Enable the Workflow Template Library by default where Workflows is available [#294738]({{kib-pull}}294738).
* Show an agent-first empty state on the **Workflows** list and the create page [#277119]({{kib-pull}}277119).
* Make the read-only graph view generally available [#295453]({{kib-pull}}295453).
* Show `on-failure` fallback steps as nodes with dashed failure edges in the workflow graph view [#292447]({{kib-pull}}292447).
* Show a **Read only** badge on managed workflows and historical executions, and replace the **Add integrations** menu entry with an **Add connectors** link [#283093]({{kib-pull}}283093).
* Show the **Executions** view by default [#294543]({{kib-pull}}294543).
* Add managed data views for workflow executions and step executions in each space, so you can explore workflow execution data in Discover and Visualizations. {{kib}} now creates the execution indices as hidden indices [#284860]({{kib-pull}}284860).
* Log the outcome of each inbound webhook request and count it in the `kibana.actions.inbound_events.request.count` metric, so you can tell why a request did not start a workflow [#296099]({{kib-pull}}296099).
* Add a **Fix with AI Agent** quick fix to validation errors [#288475]({{kib-pull}}288475).
* Open the **Workflow** tab when the agent proposes a fix from the **Executions** tab, where the editor is read-only, so you can accept or decline the proposal [#296145]({{kib-pull}}296145).
* Show a YAML preview of a workflow attachment in Agent Builder, with a graph view and step details when `workflows:experimentalFeatures` is on [#294767]({{kib-pull}}294767).
* Allow `if` on all step types [#279210]({{kib-pull}}279210).
* Accept Liquid templates in the `duration` of a `wait` step and in the `timeout` of connector and action steps, for example `{{ inputs.wait_for }}` [#293448]({{kib-pull}}293448).
* Show each `foreach` item as its own step in the execution history, so you can open an item to see the value that iteration used and open the `foreach` step to see the list it looped over [#290950]({{kib-pull}}290950).
* Deliver human-in-the-loop requests through HTTP, Microsoft Teams, ServiceNow comments, Slack, and email [#296205]({{kib-pull}}296205), [#296204]({{kib-pull}}296204), [#296203]({{kib-pull}}296203), [#294500]({{kib-pull}}294500), [#294498]({{kib-pull}}294498).
* Add a post-execution workflow hook (`configuration.post_execution_workflow_ids`) to agents, so a workflow can react when an agent finishes an execution [#289635]({{kib-pull}}289635).
* Add the `cases.attachmentsDeleted`, `cases.observablesAdded`, and `cases.extendedFieldsUpdated` workflow triggers, so workflows can react when attachments are removed from a case, observables are added to it, or its template field values change [#295254]({{kib-pull}}295254), [#288224]({{kib-pull}}288224), [#287043]({{kib-pull}}287043).
* Make the Cases workflow triggers generally available, such as `cases.caseCreated`, `cases.caseUpdated`, and `cases.attachmentsAdded` [#304999]({{kib-pull}}304999).
* Add the `cases.deleteAttachments` workflow step, and let the Agent Builder cases tools delete case attachments. If any attachment ID isn't on the case, the step fails and deletes nothing [#298188]({{kib-pull}}298188).
### Fixes [kibana-9.6.0-fixes]

#### Elastic Agent Builder [kibana-9.6.0-fixes-agent-builder]
* Fix tools hanging or timing out when they query data streams that span the frozen tier, by excluding frozen tier indices by default [#292349]({{kib-pull}}292349).
* Fix {{esql}} query generation in Agent Builder failing with a `security_exception` error on clusters whose nodes lack the `remote_cluster_client` role. This included {{es}} 9.4 with cross-cluster search patterns configured, and cases where no remote cluster was requested [#281609]({{kib-pull}}281609), [#295560]({{kib-pull}}295560).
* Fix {{esql}} query generation failing when you don't have permission to read the mappings of one of the target indices. Agent Builder now skips that index [#293286]({{kib-pull}}293286).
* Fix agents refusing to run an {{esql}} query with the `execute_esql` tool when the query comes from you, the agent's instructions, a skill, or another tool instead of from `generate_esql` [#300045]({{kib-pull}}300045).
* Fix Agent Builder dropping arguments before it runs an MCP tool whose input schema allows extra arguments (`additionalProperties`). Tools with dynamic arguments, such as Backstage catalog queries, ran with empty or incomplete arguments [#287815]({{kib-pull}}287815).
* Stop the Agent Builder MCP server from listing tools whose results only work in the {{kib}} UI: `create_visualization`, `search_cases`, `manage_cases`, `manage_attachments`, and `observables`. External MCP clients can't use their results [#291274]({{kib-pull}}291274).
* Fix the import button staying unavailable, with no explanation, when you bulk import MCP tools that have no description [#300886]({{kib-pull}}300886).
* Stop Agent Builder from offering Cases tools and skills in Serverless project types and {{es}} solution spaces where Cases isn't available. Agents there no longer hit authorization errors when they try to use them [#291268]({{kib-pull}}291268), [#287633]({{kib-pull}}287633).
* Fix agents being unable to update template fields on a case. The `cases-management` skill now describes how to set them [#287638]({{kib-pull}}287638).
* Fix the **Tool Success Rate** panel in the Agent Builder overview dashboard showing 0.0% as soon as one tool call fails. The rate was rounded down to a whole number [#282026]({{kib-pull}}282026).
* Fix attaching an image in the Agent Builder chat failing with a 403 error unless you're a superuser [#299455]({{kib-pull}}299455).
* Fix chat completion requests that kept running after you cancelled them. Requests now also stop with a timeout error after 5 minutes [#285119]({{kib-pull}}285119).
* Fix chat errors when the connection drops while the agent is still running, for example because of a proxy timeout. The chat now reconnects and keeps streaming the response [#293095]({{kib-pull}}293095).
* Fix the **Abort chat request?** confirmation appearing when you leave a chat that is still running. The run continues in the background, so the prompt no longer appears [#292572]({{kib-pull}}292572).
* Prevent a request that creates a conversation automatically from overwriting an existing conversation with the same ID [#280189]({{kib-pull}}280189).
* Fix the research agent repeatedly asking clarifying questions that you already answered [#284800]({{kib-pull}}284800).
* Fix the copy button on a user message to say **Copy prompt** instead of **Copy response** [#286131]({{kib-pull}}286131).
* Use a subtler border color on attachment pills in the Agent Builder chat input [#282279]({{kib-pull}}282279).
* Fix Agent Builder discarding streamed Anthropic responses from {{es}} and treating them as empty [#281616]({{kib-pull}}281616).
* Fix the Agent Builder chat appearing to hang while it silently retried an empty model response. After the first attempt and two retries, it now stops and reports an error [#281616]({{kib-pull}}281616).
* Fix agent tool calls failing when a model calls a tool by a name that contains characters tool names don't allow, such as dots [#296516]({{kib-pull}}296516).
* Fix the Agent Builder natural language search tool querying indices that aren't allowed to the tool. The tool now returns an error when no allowed indices are available [#295885]({{kib-pull}}295885).
* Fix the Agent Builder anomaly detection jobs tool failing with `Insufficient privileges to access feature` for every user, including superusers, when an agent runs it in an `ai.agent` workflow step or in Agent Builder chat [#301983]({{kib-pull}}301983).
* Fix the {{alerting-v2-system-short}} rule-authoring skill in Agent Builder not finding or editing existing rules unless `agentBuilder:experimentalFeatures` is on [#301256]({{kib-pull}}301256).
% Consider #294871 (release_note:bug): {{kib}} now checks a model's structured answers against their schema, and rejects answers that fail limits such as `max`, `min`, or `enum` [#294871]({{kib-pull}}294871). It is left out because the reader impact is not clear from the PR. The one visible effect is on generated chat titles.

#### {{alerting-v1-system-short}} [kibana-9.6.0-fixes-classic-alerting]
* Fix a recurring task running a second time for the same scheduled time when Task Manager starts it earlier than planned, for example because of clock skew [#297486]({{kib-pull}}297486).
* Fix rules and background tasks silently stopping for several minutes when a concurrent update prevents a completed run from being recorded [#295415]({{kib-pull}}295415).
* Fix a request to run a rule immediately, or a schedule change, being discarded when it arrives while the rule is finishing a run [#293492]({{kib-pull}}293492).
* Fix duplicate alert documents after a rule run saves its alerts but stops before Task Manager saves the task state, for example after a crash or a timeout [#293521]({{kib-pull}}293521).
* Fix some task and connector failures appearing in the {{kib}} logs as `[object Object]` or `undefined` instead of the real error message [#276782]({{kib-pull}}276782).
* Fix high peak memory use at startup and during rule execution on deployments with many alerts-as-data resources, by limiting how many resources install at once [#287643]({{kib-pull}}287643).
* Fix an error that broke the **Tracking containment** rule editor when you select a data view [#289778]({{kib-pull}}289778).
* Fix the rules list failing to load when one rule can't be read, for example because of a missing reference. The list now shows the other rules and a warning [#300110]({{kib-pull}}300110).
* Fix false **Disk Usage** alerts for frozen nodes. Frozen nodes reserve most of their disk for the searchable snapshot cache, so they sit above the default threshold, and the rule now ignores them [#278374]({{kib-pull}}278374).
* Fix the anomaly detection jobs health rule failing when it checks many jobs, because the list of job IDs was too long for a single {{es}} request [#304645]({{kib-pull}}304645).
* Fix the `FormatDate` mustache lambda rejecting epoch-millisecond values that arrive as strings, for example from nested templates that use the `x` format [#277391]({{kib-pull}}277391).
* Fix the **Additional fields** editor of the ServiceNow ITSM, ServiceNow SecOps, and Jira connectors rejecting values that contain context variables with an `Invalid JSON.` error. You can now save a rule action that uses them [#286578]({{kib-pull}}286578).
* Fix the ServiceNow ITSM, ServiceNow SecOps, and ServiceNow ITOM connectors showing duplicate choices for severity, urgency, impact, category, and subcategory when the same choice exists in more than one ServiceNow table [#300449]({{kib-pull}}300449).
* Fix updating alert tags in one space also changing alerts in other spaces [#285874]({{kib-pull}}285874).
* Fix untracking alerts in bulk also untracking alerts of rule types that you aren't authorized to manage [#304048]({{kib-pull}}304048).
* Fix rules that you created with your own API key failing with an `api key has been invalidated` error after a workflow edits them [#300667]({{kib-pull}}300667).
* Fix out-of-memory failures when Reporting generates wide PNG and PDF reports, by sizing the screenshot to the dashboard width instead of the browser window width [#289062]({{kib-pull}}289062).
* Fix alert documents staying `active` after no rule run tracks them anymore, such as duplicate documents of the same alert and documents that older {{kib}} versions left active. A rule run now untracks them [#307392]({{kib-pull}}307392).

#### {{alerting-v2-system-short}} [kibana-9.6.0-fixes-universal-alerting]
* Fix the **Template** tab search in the create rule flow not matching partial words in template names and tags [#287961]({{kib-pull}}287961).
* Fix workflows that a {{alerting-v2-system-short}} action policy dispatches in a non-default space failing with `Connector <id> not found` for connectors that exist only in that space [#300939]({{kib-pull}}300939).
#### Cases [kibana-9.6.0-fixes-cases]
* Fix the **Auto-push case to connected external system** option missing from the Cases rule action when case templates are enabled [#292187]({{kib-pull}}292187).
* Fix the **Read only** badge appearing on case template pages when you have Cases **Read** access and the privilege to manage case templates [#291719]({{kib-pull}}291719).
* Fix the **Create case** button in the **Add to case** selector being available to users who can't create cases [#292761]({{kib-pull}}292761).
* Fix default values of global fields not being applied to cases that you create through the API or workflow steps. Those cases had empty global fields [#283185]({{kib-pull}}283185).
* Fix a template `$ref` field silently dropping its local display and validation overrides [#283072]({{kib-pull}}283072).
* Fix a template `$ref` global field ignoring its hide-on-value condition when the controlling field is in another section [#287308]({{kib-pull}}287308).
* Fix required-on-close validation skipping global fields that a template includes by `$ref` [#287306]({{kib-pull}}287306).
* Fix duplicate required-on-close validation errors when a template references a global field that is also required on close [#283922]({{kib-pull}}283922).
* Fix closing a case failing when the case reached the limit of 10,000 user actions [#301378]({{kib-pull}}301378).
* Fix **Sync alerts** and **Extract observables** not applying when you change a case template from the sidebar [#288636]({{kib-pull}}288636).
* Fix cases created from a case template by a rule action not inheriting the template's external connector, **Sync alerts** and **Extract observables** settings, and assignees [#284854]({{kib-pull}}284854).
* Fix IBM Resilient **Additional Fields** on a case template showing the connector default instead of the value you saved. Saving the template again could replace your value with the default [#303132]({{kib-pull}}303132).
* Fix creating a case from a workflow, a case template, or {{ml}} so **Sync alerts** is not turned on unless that solution enables it [#286670]({{kib-pull}}286670).
* Fix the **All cases** list showing the wrong columns and values for custom and global fields. The column selector now lists legacy custom fields and global fields, hides markdown-only fields that were always empty, and shows user fields as avatars [#282129]({{kib-pull}}282129), [#282870]({{kib-pull}}282870).
* Fix case activity showing a generated key or wrong values for custom and global fields. Activity now shows the field label when you update a legacy custom field, and the correct values for user picker, toggle, and checkbox fields [#282129]({{kib-pull}}282129), [#282870]({{kib-pull}}282870).
* Fix the metrics bar on the redesigned cases list always showing unfiltered totals. The open, in progress, and closed counts and the average time to close now follow your search, filters, and date range [#280576]({{kib-pull}}280576).
* Fix global field column selections not syncing between the Cases list and table views [#287327]({{kib-pull}}287327).
* Fix field library toggle filters missing from **More filters** on the **All cases** page [#283645]({{kib-pull}}283645).
* Fix the Cases list keeping the previous page after you change filters [#287945]({{kib-pull}}287945).
* Fix Cases free-text search failing when a case's extended fields produced too many runtime-field values [#284475]({{kib-pull}}284475).
* Fix case search returning no results for comment text, alert IDs, and event IDs in attachments that {{kib}} stores when `xpack.cases.attachments.enabled` is on, which is the default [#304470]({{kib-pull}}304470).
* Fix duplicate case activity entries when you set or change a legacy custom field. Legacy custom fields now also stay in sync with their matching global fields when you update a case [#282813]({{kib-pull}}282813), [#282772]({{kib-pull}}282772).
* Fix assigning users to a case creating duplicate activity entries [#284035]({{kib-pull}}284035).
* Fix case Activity recording a row for every unchanged template or global field default when you create a case [#284310]({{kib-pull}}284310).
* Fix matching fields missing from Cases Activity search results [#284940]({{kib-pull}}284940).
* Fix the cases field library creating a second field with the same name as an existing one when legacy custom fields sync to it. Names that differ only in capitalization now count as the same name [#282060]({{kib-pull}}282060).
* Prevent changing the name or type of a field in the cases field library after you create it. A change would orphan the values already stored on cases [#282770]({{kib-pull}}282770).
* Fix templates losing a field when the template refers to the field with different capitalization than its stored name. Looking up and deleting fields now ignore capitalization [#282450]({{kib-pull}}282450).
* Prevent deleting a field from the cases field library while an active template uses it. The error lists the templates that block the deletion [#280493]({{kib-pull}}280493).
* Fix the case header showing the reporter's username instead of their email address when the reporter has no full name. The header now matches the names shown elsewhere in Cases [#282504]({{kib-pull}}282504).
* Fix case attachment deletion behaving differently depending on how you delete. Deleting all attachments no longer reports success for attachments it didn't delete, and deleting a file attachment now also deletes the file [#297885]({{kib-pull}}297885).
* Fix case attachment UI issues, including delete controls on saved-object attachments and the more-actions menu for read-only access [#285456]({{kib-pull}}285456).
* Fix saved Lens visualizations missing from case attachments, and add helper text in the markdown editor for inline Timeline and Lens references [#286164]({{kib-pull}}286164).
* Fix pushing a case to an external system repeating the alerts summary. The summary now reports only the alerts added or removed since the last push to that connector, and {{kib}} sends it only when alerts changed [#295571]({{kib-pull}}295571).
* Fix checkbox group template fields accepting values that aren't a list, such as a comma-separated string. The cases API now returns a validation error instead of saving the value [#299407]({{kib-pull}}299407).

#### Connectivity [kibana-9.6.0-fixes-connectivity]
* Fix the Jira Service Management and Opsgenie connectors failing when a rendered alert message is longer than 130 characters, by truncating the message [#291698]({{kib-pull}}291698).
* Fix the MCP connector waiting for the full request timeout on every call after an MCP server stops responding or returns a `5xx` error. The connector also stops retrying an action after 3 consecutive connection failures, each less than 5 minutes after the previous one [#303531]({{kib-pull}}303531).
* Fix the `[Elastic Cloud Trial]` prefix missing from the subject of emails that the built-in Elastic email service sends from {{ech}} trial deployments [#307748]({{kib-pull}}307748).

#### Dashboards and Visualizations [kibana-9.6.0-fixes-dashboards-visualizations]
* Fix the Dashboards API dropping {{esql}} panels whose color mapping assigns colors to `boolean`, `null`, multi-value, or open-ended range values [#298850]({{kib-pull}}298850).
* Fix visualizations that you create or update through the Visualizations API losing or changing settings when you save and read them back. The affected settings are the sort field of terms columns ranked by a custom `last_value` metric, the defaults of `showArrayValues` and `multi_value`, the metric that ranks trendline breakdowns, the target number of bars in a histogram `granularity`, the `decimals` and `compact` options of `duration` formats unless `to` is `auto-approximate`, the `parentFormat`, `format`, and numeric include and exclude values of terms columns, the data view and custom name of annotation layers and ad hoc data views, and the static color of a Y metric when the breakdown is collapsed [#292378]({{kib-pull}}292378), [#292864]({{kib-pull}}292864), [#283159]({{kib-pull}}283159), [#283058]({{kib-pull}}283058), [#282815]({{kib-pull}}282815), [#282760]({{kib-pull}}282760), [#282752]({{kib-pull}}282752), [#281079]({{kib-pull}}281079), [#280546]({{kib-pull}}280546), [#304886]({{kib-pull}}304886).
* Fix range columns losing open bounds, which are ranges with no lower bound, no upper bound, or neither, when you create or update visualizations through the Visualizations API [#300099]({{kib-pull}}300099).
* Fix the Visualizations API applying the `collapse_by` setting of a pie, treemap, mosaic, or waffle chart group to a different group [#304907]({{kib-pull}}304907).
* Fix dashboards that you create through the API showing unsaved changes when you open them [#304886]({{kib-pull}}304886).
* Sort the results of the dashboards list API endpoint by `updated_at` in descending order when you don't set the `query` parameter [#282363]({{kib-pull}}282363).
* Fix the dashboards listing page failing to load when the `savedObjects:listingLimit` advanced setting is greater than `1000`. The page now lists up to 1000 dashboards, so use search or tags to find the others [#282100]({{kib-pull}}282100).
* Fix Lens library panels disappearing when you open a dashboard whose saved object is missing the link to the library item. Kibana now recovers these panels [#285476]({{kib-pull}}285476).
* Fix the dashboard top menu and **Edit** button not appearing in embedded dashboards when `show-top-menu=true` is set [#299599]({{kib-pull}}299599).
* Fix the first save of a dashboard letting you select **Save** several times before the save dialog opened. The dialog now opens immediately [#289342]({{kib-pull}}289342).
* Fix the **Try {{esql}}** button on the dashboard empty state doing nothing when you select it before the visualization editor finishes loading. The button is now disabled until the editor is ready [#297237]({{kib-pull}}297237).
* Fix the Lens editor showing **Save and return** instead of **Save** when you create a visualization from the dashboards listing page without first opening a tab on that page [#295245]({{kib-pull}}295245).
* Fix the unsaved changes dot on the dashboard **Save** button opening the save dialog twice when you select it [#293087]({{kib-pull}}293087).
* Switch the open dashboard to edit mode when an agent changes it, so you can review and save the changes. Before, a saved dashboard in view mode took the agent's changes without offering **Save** [#304617]({{kib-pull}}304617).
* Fix saving a Discover table or visualization to a dashboard that already has an {{esql}} control for the same variable adding a second control, which left only one of the two controls filtering the panels. The existing control now takes the new selection [#304543]({{kib-pull}}304543).
* Fix dashboard user activity logs recording a `null` time range when the dashboard doesn't store its time range [#279883]({{kib-pull}}279883).
* Fix the dashboards list tag filter when a tag name contains an ampersand [#297231]({{kib-pull}}297231).
* Fix the **Go to URL** drilldown showing `{{event.values.[0]}}` as literal text instead of the value in the drilldown name in the panel context menu [#290363]({{kib-pull}}290363).
* Fix URL drilldown and TSVB markdown templates failing with a `not defined` or `unknown variable` error when they use block parameters, such as `{{#each items as |item|}}`, or `{{this}}` [#306742]({{kib-pull}}306742).
* Fix the other panels not blurring when you edit a panel inline on a dashboard that has no controls [#288939]({{kib-pull}}288939).
* Fix the button that closes the time slider on a map reacting only in the top quarter of its area [#287441]({{kib-pull}}287441).
* Fix blank or broken icons on the copy to dashboard and show configuration panel actions [#285425]({{kib-pull}}285425).
* Fix the `labs:dashboard:deferBelowFold` setting so panels that aren't visible wait to load until you scroll to them [#284004]({{kib-pull}}284004).
* Fix the loading indicator on a map staying on after you reset the dashboard [#281558]({{kib-pull}}281558).
* Fix the dots that mark cities and towns at low zoom levels missing from the dark and dark blue basemaps in Maps [#305973]({{kib-pull}}305973).
* Turn off the **Fast mode** toggle and stop approximating {{esql}} results when your license is Basic or Platinum, because fast mode needs an Enterprise license [#279903]({{kib-pull}}279903).
* Fix the filter pill showing **filter value is invalid or incomplete** for empty string values [#290383]({{kib-pull}}290383).
* Fix the **Update filter** button being unreachable when the filter editor is taller than the screen [#289163]({{kib-pull}}289163).
* Fix Lens panels that use an ad hoc data view failing to load after you duplicate the panel and then change the data view, for example by renaming it or adding a runtime field [#281786]({{kib-pull}}281786).
* Fix duration metrics with different units on the same axis plotting on different scales in multi-series XY charts [#289007]({{kib-pull}}289007).
* Fix a metric chart that colors by value showing the value in the empty tile background color instead of the default text color when the value is outside the color range [#280816]({{kib-pull}}280816).
* Fix formulas with many KQL or Lucene filters being rejected for exceeding the expression length limit [#290314]({{kib-pull}}290314).
* Fix background trendlines of {{esql}} metric charts failing for queries that use `EVAL` to alias or overwrite a time-bucket column, rename the source time field before aggregation, use multiple piped `STATS` commands, use `FORK`, or use `TBUCKET(...)` [#297591]({{kib-pull}}297591), [#294577]({{kib-pull}}294577), [#287819]({{kib-pull}}287819), [#284839]({{kib-pull}}284839), [#299104]({{kib-pull}}299104).
* Fix {{esql}} metric panels crashing on empty results when dynamic coloring uses a maximum dimension [#297429]({{kib-pull}}297429).
* Fix an invalid-column error when you add a **Maximum value** dimension to an {{esql}} metric visualization [#296545]({{kib-pull}}296545).
* Fix {{esql}} date buckets being treated as categories instead of time after you save and reload a visualization. This affected the heatmap time scale and sort, chart-switch suggestions, the current-time and partial-data markers in XY charts, and dimension drag and drop [#289058]({{kib-pull}}289058).
* Fix {{esql}} visualizations that use a field variable control (`??field`) dropping the mapped column when you save the visualization through the API [#288785]({{kib-pull}}288785).
* Allow converting date histograms that use **Drop partial intervals** to {{esql}}. The converted chart keeps the setting and still drops partial intervals [#296078]({{kib-pull}}296078).
* Make Vega visualizations that use an {{esql}} data source follow the dashboard time range, the same way Lens and Discover do [#280070]({{kib-pull}}280070).
* Fix saving a dashboard through the API with a tag that doesn't exist, which could crash {{kib}} [#303299]({{kib-pull}}303299).

#### Data ingestion and {{fleet}} [kibana-9.6.0-fixes-data-ingestion-fleet]
* Fix edits to an integration policy not reaching agents when the integration sets its required agent version at the package level, such as Active Directory Entity Analytics [#296354]({{kib-pull}}296354).
* Fix editing an agent policy failing with a `Missing inputs_for_versions` error after a {{kib}} minor upgrade, for integrations with inputs that depend on the agent version, such as auditd logs [#284710]({{kib-pull}}284710).
* Fix bulk integration upgrades keeping the old required agent version, which could make the agent policy advertise a wrong minimum agent version [#294439]({{kib-pull}}294439).
* Fix agents still receiving the old version-specific inputs of an integration policy after you upgrade to a package version without an agent version condition. Later edits to the policy didn't reach those agents [#306187]({{kib-pull}}306187).
* Fix the scheduled upgrade of managed integration policies timing out and leaving agents on stale policy revisions when an agent policy has hundreds of integration policies, especially when the Elastic Package Registry is unreachable. The task now upgrades integration policies in batches [#294411]({{kib-pull}}294411).
* Fix integration installs and upgrades failing with a `mapper_parsing_exception` error after you add a custom analyzer or normalizer to a `@custom` component template. {{fleet}} now rolls over the data stream to apply the change [#291813]({{kib-pull}}291813).
* Fix integration installs failing with `ambiguous_conflict` errors on dashboards when you install an integration into more than one {{kib}} space [#291648]({{kib-pull}}291648).
* Fix integration packages that include more than one trained model installing only the first model [#290145]({{kib-pull}}290145).
* Fix integration upgrades and reinstalls leaving duplicate or stale transforms in {{es}}, such as the Elastic Defend `endpoint.metadata_current` and `endpoint.metadata_united` transforms. {{fleet}} now also removes leftover transforms when you install or upgrade the package [#288902]({{kib-pull}}288902), [#288379]({{kib-pull}}288379).
* Fix integration installs and upgrades failing, and rolling back, when {{es}} reports a transient version conflict while {{fleet}} re-creates the package's transforms. The rollback could leave those transforms missing [#301801]({{kib-pull}}301801).
* Fix {{fleet}} keeping references to old secrets on integration policies after you rotate a credential, and including references to unused secrets in the agent policy [#287642]({{kib-pull}}287642).
* Fix integration policies created in bulk storing secret values inline instead of in the secrets index [#282213]({{kib-pull}}282213).
* Fix editing an integration policy that was created before its package added selectable configuration options, such as the AWS direct access keys and identity federation choices. {{fleet}} now selects the option that matches the existing settings instead of the first option, which could leave a required field empty and block saving. It also keeps that selection when you upgrade the package [#287389]({{kib-pull}}287389).
* Fix {{fleet}} keeping unused version-specific agent policies, which could make {{fleet-server}} crash on startup, and not updating the version-specific agent policies that enrolled agents still use when you edit the agent policy [#287095]({{kib-pull}}287095).
* Fix an error when you save an integration policy after turning off namespace index templates for a policy that has a custom ILM policy assigned [#284818]({{kib-pull}}284818).
* Run transforms from uploaded and custom integration packages with the privileges of the user who installs the package, instead of the {{kib}} internal user. If {{fleet}} can't create an API key for that user, the install fails with a `403` error [#297771]({{kib-pull}}297771).
* Fix saving an integration policy whose `data_stream.dataset` value uses an agent variable placeholder such as `${env.NAME}`. {{fleet}} rejected it with `Dataset must be lowercase`, which made **Save** unavailable and blocked all edits [#295496]({{kib-pull}}295496).
* Fix the {{fleet}} API rejecting string variable values longer than 10,000 characters when you create or update an integration policy in the simplified format, for example large SQL queries that you send with Terraform [#304514]({{kib-pull}}304514).
* Reject invalid dataset names, such as names with hyphens, for integration packages that let you set a dataset, such as Custom AWS Logs [#287557]({{kib-pull}}287557).
* Reject namespaces that contain only whitespace. {{fleet}} accepted them, and ingestion then failed silently while the agent stayed healthy [#286385]({{kib-pull}}286385).
* Fix agents staying on an outdated policy after you save an agent policy whose **Advanced internal YAML settings** contain only comments. {{fleet}} couldn't build the policy for the agents, and now ignores comment-only values [#288430]({{kib-pull}}288430).
* Fix an agent policy failing to reach its agents when one of its integration policies has an ID with non-ASCII characters or leading or trailing spaces, such as some Synthetics project monitor IDs [#303384]({{kib-pull}}303384).
* Raise the limit on output hosts from `10` to `100`. Before, you couldn't save or edit an output with more than 10 hosts [#282397]({{kib-pull}}282397).
* Fix every {{fleet}} setup raising the revision of all agent policies that use a preconfigured {{es}} output after you saved that output in {{fleet}} **Settings** [#306661]({{kib-pull}}306661).
* Fix {{fleet}} silently removing an integration's inputs from agents that don't meet the integration's agent version requirement when you create or upgrade an integration policy, or add agent policies to it. {{fleet}} now shows the impact and asks you to acknowledge it before you save, and the API returns a `400` error unless you set `acknowledge_agent_version_incompatibility: true`. Agents that report a pre-release version, such as `9.6.0-SNAPSHOT`, are no longer flagged as incompatible [#289596]({{kib-pull}}289596), [#306729]({{kib-pull}}306729).
* Fix integration policy space assignments becoming stale after you move an agent policy to another {{kib}} space [#288966]({{kib-pull}}288966).
* Fix the Kafka output **Dynamic Topic** setting wrapping custom format strings, such as `%{[data_stream.type]}-%{[data_stream.namespace]}`, in an extra `%{[...]}`, which produced an invalid topic. {{fleet}} now validates the `%{[...]}` brackets instead. Custom values are now saved as you type them [#285581]({{kib-pull}}285581).
* Fix the ingest pipeline details flyout hiding the **Edit pipeline** button when a processor contains a long value [#291000]({{kib-pull}}291000).
* Fix some integration icons, such as Amazon EBS, RDS, S3, and GitLab, showing as black shapes instead of their logos [#293176]({{kib-pull}}293176).
* Fix integration package uploads being rejected with `429 Too Many Requests` after {{fleet}} installed a bundled package in the background, even though you made no other upload [#295479]({{kib-pull}}295479).
* Fix uploading a new version of an installed custom integration package being rejected when a data stream that uses the package's index template was created before the package was installed. The error for a data stream that the package doesn't own now names the data stream and the options you have [#306214]({{kib-pull}}306214).
* Fix {{fleet}} installing an older bundled version of an integration when you install it without a version while the Elastic Package Registry is reachable. {{fleet}} now installs the latest version from the registry [#285279]({{kib-pull}}285279).
* Fix the {{fleet}} integration sync task running a search across all {{es}} indices every 5 minutes when you haven't set up integration synchronization [#285526]({{kib-pull}}285526).
* Fix {{fleet}} setup failing repeatedly with a circuit breaker error on deployments with large `.fleet-policies` documents, by running its data update in small batches in the background instead of during the setup request [#300777]({{kib-pull}}300777).
* Fix the {{es}} output on a {{fleet-server}} agent policy being replaced when the {{fleet-server}} host has SSL settings [#301068]({{kib-pull}}301068).
* Speed up deleting monitors from Synthetics private locations. {{fleet}} now deploys the private location's updated agent policy in the background instead of making the delete wait for it [#282580]({{kib-pull}}282580).
* Stop showing a false error when you delete an OpenTelemetry input integration policy whose dataset other policies share. The policy was deleted, but {{fleet}} showed `Datastreams matching X are in use by other package policies and cannot be removed` [#291679]({{kib-pull}}291679).
* Fix a `500` error that broke the integration edit page and the upgrade dry run when an agent condition in an integration policy is set to `true` or `false` [#290497]({{kib-pull}}290497).
* Fix agentless Entity Analytics integrations, such as Okta, Active Directory, and Microsoft Entra ID, showing `0` throughput and a broken Discover link in the integration policies table [#286758]({{kib-pull}}286758).
* Fix the **Add integration** page saving an agent-based policy when agentless is the default deployment mode and the integration has a cloud connector option, even though **Elastic Managed Integration** was selected [#299039]({{kib-pull}}299039).
* Fix the save button staying unavailable when you add an agentless integration with its default credential option, such as identity federation for AWS integrations, until you switched to another option and back [#303565]({{kib-pull}}303565).
* Fix agentless policies still appearing in the **Agent policies** search and in the **Agents** policy filter when **Show agentless agents and policies in Fleet** is off on the debug page [#296087]({{kib-pull}}296087).
* Fix agentless agents from other {{kib}} spaces appearing in the **Agents** list when **Show agentless agents and policies in Fleet** is off on the debug page [#293142]({{kib-pull}}293142).
* Fix unenrolled agents of deleted agentless integrations appearing in the **Agents** list when **Show agentless agents and policies in Fleet** is off on the debug page [#304146]({{kib-pull}}304146).
* Show failed and degraded component details in the agentless enrollment flyout once the agent is enrolled, and enable the **Details** action in the integration policy actions menu [#294970]({{kib-pull}}294970).
* Fix deleting an agentless policy leaving its agent active with unrevoked API keys. {{fleet}} now revokes the agent before it removes the deployment [#290181]({{kib-pull}}290181).
* Fix the cleanup of leftover agentless resources deleting integration policies that aren't agentless, and not updating the other agent policies that shared a deleted integration policy, which left their agents running it [#287571]({{kib-pull}}287571).
* Fix the **Confirm managed integration enrollment** step in the agentless enrollment flyout loading forever, and the daily agentless upgrade task skipping agents, when the agents run on version-specific policies [#283434]({{kib-pull}}283434).
* Fix agents enrolled by an older {{fleet-server}} version staying on a deleted version-specific agent policy [#295107]({{kib-pull}}295107).
* Fix `PUT /api/fleet/managed_integrations/{id}` returning `404` for agentless policies created before their agent policy and integration policy shared the same ID. Also fix `DELETE` returning success while the agentless deployment kept running for those policies [#287011]({{kib-pull}}287011).
* Fix agentless agents appearing in the **Agents** list when agents run on version-specific policies and **Show agentless agents and policies in Fleet** is off. Agent status change events for these agents also reported `agentless: false` and the `default` policy namespace [#289394]({{kib-pull}}289394).
* Fix sorting the **Agents** list by **Host** returning neither ascending nor descending order [#286383]({{kib-pull}}286383).
* Fix the version-specific policy message showing in the **Agents** list for agents that meet the integration version requirements [#287504]({{kib-pull}}287504).
* Fix the agent policy filter in the **Agents** list showing no agents for agents on version-specific policies [#281195]({{kib-pull}}281195).
* Fix the **Agents** page showing the **Add a Fleet Server** onboarding screen, even though a healthy {{fleet-server}} agent is online, after {{fleet}} moves that agent to a version-specific policy [#281092]({{kib-pull}}281092).
* Fix agents on version-specific policies reloading their configuration on almost every check-in, and agents staying on an outdated version-specific policy after you remove the integration or input that required it [#280250]({{kib-pull}}280250).
* Fix adding and removing agent tags when you select a checkbox in the tag list. Only selecting the label worked [#279874]({{kib-pull}}279874).
* Fix the output edit flyout freezing, or showing no counts, when thousands of agent policies use the default output [#291972]({{kib-pull}}291972).
* Speed up fetching {{fleet}} outputs by sharing one request between the components that need them and by skipping decryption when {{fleet}} cleans up preconfigured outputs [#287113]({{kib-pull}}287113).
* Remove the **Proxy** setting from Kafka outputs [#282313]({{kib-pull}}282313).
* Fix updating an output or a {{fleet-server}} host through the API deleting stored secrets, such as an output's `ssl.key` or a Kafka password, when the request omits them or sends them as plain text. {{fleet}} now keeps the secrets that a request omits and stores plain-text values as secrets [#299235]({{kib-pull}}299235).
* Fix the **Agent policies** page failing or timing out for agent policies with thousands of integration policies [#297979]({{kib-pull}}297979).
* Fix downloading the agent policy as YAML failing with an `Unresolved alias` error when the policy repeats the same settings in more than one place [#280669]({{kib-pull}}280669).
* Require the **Integrations** read privilege for the full agent policy APIs, and disable **View policy**, **View agent policy**, and the **Run standalone** option when you can't read integration policies [#301951]({{kib-pull}}301951).
* Fix deleting an agent policy succeeding when {{fleet}} can't remove it from integration policies that other agent policies share. That left the integration policies pointing to a deleted agent policy and made the **Edit integration** page fail with `Agent policies not found`. The delete now fails with an error that lists each integration policy that failed. Removing the agent policy from shared integration policies also no longer depends on the Elastic Package Registry, so the delete no longer fails or takes minutes when the registry is unreachable [#300189]({{kib-pull}}300189), [#300384]({{kib-pull}}300384).
* Fix bulk upgrades from the installed integrations page installing the bundled version instead of the latest version [#282829]({{kib-pull}}282829).
* Reject {{fleet}} API requests that upgrade an integration or an integration policy across breaking changes with a `400` error, unless the request sets `acknowledge_breaking_changes: true` [#301973]({{kib-pull}}301973).
* Fix agent upgrade requests and the observability onboarding flow hanging when the response that lists available agent versions from elastic.co stalls partway through. The timeout now covers the whole response [#292788]({{kib-pull}}292788), [#292736]({{kib-pull}}292736).
* Fix the task that records agent status changes writing nothing when the {{es}} response exceeded the maximum response size on large deployments, or when an agent was missing its metadata [#286324]({{kib-pull}}286324).
* Fix API key invalidation failing silently when {{fleet}} invalidates more than 10,000 keys at once, for example when you force-unenroll a large number of agents. {{fleet}} now invalidates keys in batches of 1,000 [#287252]({{kib-pull}}287252).
* Fix several {{fleet}} features failing for agents on version-specific policies. The **Agents** list table crashed for an agent on a managed policy, the uninstall command flyout showed `Unable to fetch uninstall token`, and the checks that protect hosted agents, protected agents, and root privilege changes were skipped [#283071]({{kib-pull}}283071).
* Fix the scheduled unenrollment of inactive agents skipping agents that have a leftover `unenrolled_at` value from an older {{fleet-server}} bug. These agents stayed active with their API keys unrevoked [#300148]({{kib-pull}}300148).
* Fix {{fleet}} agent APIs reading or deleting data across {{kib}} spaces. This affected agent tags, agent file uploads, uploaded file downloads and deletions, and agent IDs looked up by action ID [#284936]({{kib-pull}}284936).
* Fix the task that assigns agents to version-specific policies failing with `AgentPolicyNotFoundError` for agent policies in non-default {{kib}} spaces [#293010]({{kib-pull}}293010).
* Show the **Expired** status for enrollment tokens that passed their expiration time, instead of **Active**. The enrollment tokens list also has an **Expired** filter [#284280]({{kib-pull}}284280).
* Fix the {{fleet}} agent CSV export failing with a `parsing_exception` error when `xpack.reporting.csv.scroll.strategy: scroll` is configured [#286119]({{kib-pull}}286119).
* Fix the tooltip on the `N/A` CPU and memory metrics of offline agents, which wrongly said that monitoring is off or that you lack permission. It now says the agent is offline [#286386]({{kib-pull}}286386).
* Fix extra indentation in the Linux aarch64 install command in the **Add agent** flyout [#286353]({{kib-pull}}286353).
* Fix long agent policy names overflowing the policy list in the **Assign new policy to agent** modal. {{fleet}} now truncates them with an ellipsis [#286381]({{kib-pull}}286381).
* Add a border to the YAML code editor fields on the **Configure integration** page [#286360]({{kib-pull}}286360).
* Fix the managed OTLP API key being created without the `apm/event:write` privilege, which made the managed OTLP service reject it [#281261]({{kib-pull}}281261).
* Default the OpenTelemetry metrics data streams of integration packages to the `time_series` index mode [#281295]({{kib-pull}}281295).
* Fix the `expiration` value in `POST /api/fleet/enrollment_api_keys` being ignored, so enrollment tokens never expired. {{fleet}} now validates the format and returns `400` for an invalid value. The **Create enrollment token** modal also has an **Expiration** field [#281324]({{kib-pull}}281324).
* Fix integration upgrades failing with a `400` error from a proxy in front of {{es}} when the data stream namespace contains non-ASCII characters [#301496]({{kib-pull}}301496).
* Fix {{fleet-server}} ignoring the certificate authorities that you set with the `ssl.certificate_authorities` key in an output's **Advanced YAML configuration** when the output uses a proxy that has a certificate authority and the {{fleet-server}} host has {{es}} SSL settings. {{fleet}} now combines them with the proxy's certificate authority [#301626]({{kib-pull}}301626).
* Fix the **Error patterns** panel on the OpenTelemetry collector details page loading indefinitely when its request fails [#301922]({{kib-pull}}301922).
* Fix an invalid dataset name disabling the save button of an integration policy without showing its validation error [#303036]({{kib-pull}}303036).
* Fix copying an integration policy dropping the integration's condition [#303053]({{kib-pull}}303053).
* Fix editing an integration from the **Installed integrations** page showing the add title and instructions. It now shows the edit title, description, and agent policy [#303069]({{kib-pull}}303069).
* Fix the **Add Elastic Agent to your hosts** button in the dialog that opens after you add an integration not opening the **Add agent** flyout [#303762]({{kib-pull}}303762).
* Fix automatic unenrollments of inactive agents showing as **Unenrolling** and **unenrolled** in the agent activity. They now show as **Automatic unenrolling** and **automatically unenrolled** [#302879]({{kib-pull}}302879).
* Fix `GET /api/fleet/agents/action_status` reporting fewer agents for a bulk action, such as a policy reassign, after many reassign actions for version-specific policies existed [#303364]({{kib-pull}}303364).
* Prevent several pending restart actions for the same agent when you restart an agent more than once while it is offline. `POST /api/fleet/agents/{agentId}/restart` now returns a `409` error when the agent already has a pending restart, unless the request sets `force: true` [#303802]({{kib-pull}}303802).
* Reject integration policy input and stream IDs that contain path-traversal sequences, such as `../`, with a `400` error [#302459]({{kib-pull}}302459).
* Return a `400` error when the `id` in the body of `PUT /api/fleet/agent_policies/{agentPolicyId}` differs from the ID in the path [#303513]({{kib-pull}}303513).
* Reject OpenTelemetry collector settings, such as `receivers`, `exporters`, and `service`, in agent policy `overrides` with a `400` error. After the upgrade, {{fleet}} removes these keys from existing agent policies and redeploys the affected policies. Preconfigured policies in `xpack.fleet.agentPolicies` in `kibana.yml` still load with these keys, but {{fleet}} ignores them and logs a warning, so remove them before you upgrade [#305925]({{kib-pull}}305925).
* Fix the bulk update of agent tags never completing when the {{es}} request that updates the agents times out. The retry skipped the agents that the timed-out request had already updated [#306382]({{kib-pull}}306382).
* Fix agent policies that use the default {{fleet-server}} host leaving out the host's SSL settings, so agents never received its `agent_certificate_authorities` [#307055]({{kib-pull}}307055).
* Show the input status, such as **Healthy**, instead of **Not available** on the agent details page when an agent reports an empty message for an input [#308466]({{kib-pull}}308466).
* Log a warning when package policies fail to upgrade during an integration install or a custom integration update. Before, the install finished with no message [#307056]({{kib-pull}}307056).

#### Data management [kibana-9.6.0-fixes-data-management]
* Prevent component templates listed in `ignore_missing_component_templates` from moving to the end of `composed_of` when you edit or clone an index template [#290171]({{kib-pull}}290171).
* Show the correct index mode for time series data streams in the data streams list and details flyout. Before, they showed **Standard** [#290169]({{kib-pull}}290169).
* Fix lifecycle settings in Index Management appearing as effective for lookup-mode indices and data streams [#292309]({{kib-pull}}292309).
* Fix saving a component template from the wizard adding a data lifecycle even when you set no lifecycle phase. {{es}} then rejected index templates without a data stream that used the component template [#304426]({{kib-pull}}304426).
* Show and enforce the 10 MB limit of **Create pipeline from CSV** in the file picker. Before, the picker showed the general file upload limit, and larger files failed when you created the pipeline [#301246]({{kib-pull}}301246).
* Fix transform actions failing with a generic `500` error when the {{es}} request timed out or failed at the transport level [#287592]({{kib-pull}}287592).
* Fix deleting snapshots failing on long-running deletions of up to 30 minutes, and a snapshot that no longer exists blocking the deletion of others in the same request [#290071]({{kib-pull}}290071).
* Fix a repository cleanup that {{es}} rejects showing as successful. The repository details now show **Error cleaning repository** [#305500]({{kib-pull}}305500).
* Fix the auto-follow patterns page failing with **Error loading auto-follow patterns** when a pattern created through the {{es}} API has no follower index pattern [#303787]({{kib-pull}}303787).
* Announce validation errors to screen readers when you select **Next** in the remote cluster connection form, and move focus to the first error [#304137]({{kib-pull}}304137).
* Fix creating and fetching {{data-sources}} with `allowNoIndex: true` whose title targets a remote cluster that doesn't exist, which returned a `400` error while still saving it [#299790]({{kib-pull}}299790).
* Fix the data view edit flyout discarding your edits when {{kib}} refreshes the data view fields while the flyout is open [#299603]({{kib-pull}}299603).
* Fix several runtime field preview issues: the custom label now appears in the preview row, the preview row stays visible while documents load, and clearing the **Document ID** no longer leaves a stale error [#299810]({{kib-pull}}299810).
* Keep the script in the runtime field editor when you change the field type to or from `composite` [#299025]({{kib-pull}}299025).
* Fix the runtime field editor ignoring **Save** when you edit the script while the preview is still updating [#294753]({{kib-pull}}294753).
* Fix the Ingest Pipelines processor form crashing when the `if` condition of a processor is a script object. The form now shows the script `source` and keeps `lang` and `params` when you save [#307660]({{kib-pull}}307660).

#### Developer tools [kibana-9.6.0-fixes-developer-tools]
* Show a message in Console when an {{es}} request times out. The message explains that the request might still be running and advises you to check its status before you retry [#289481]({{kib-pull}}289481).
* Fix Console losing autocomplete and API reference links for the whole session when loading the {{es}} endpoint definitions failed once. Console now retries the load [#305788]({{kib-pull}}305788).
* Fix Console treating request-like lines inside an unterminated triple-quoted string as separate requests [#287547]({{kib-pull}}287547).
* Fix duplicated **Cut**, **Copy**, and **Paste** actions in the Console context menu [#286704]({{kib-pull}}286704).
* Show autocomplete suggestions for a specific field in Console request bodies before general suggestions for a field with the same name [#286703]({{kib-pull}}286703).
* Insert boolean and numeric autocomplete suggestions in Console as JSON values instead of quoted strings. Templates that equal `false` or `0` are now inserted too [#286699]({{kib-pull}}286699).
* Fix Console body autocomplete not suggesting body fields after a closed triple-quoted string value in the same request [#286695]({{kib-pull}}286695).
* Stop Console from showing autocomplete suggestions inside triple-quoted strings that aren't {{esql}} queries, such as scripts [#282424]({{kib-pull}}282424).
* Make Console body autocomplete open automatically after `{`, `[`, `,`, or `:` in a request body. Also fix text corruption when you accept a suggestion in the middle of a string [#284530]({{kib-pull}}284530).
* Fix Console suggesting the names of other properties as values when a comment is followed by an indented line in a request body [#303070]({{kib-pull}}303070).
* Fix Console suggesting the removed `_scripts/{lang}/{id}` endpoint, with `groovy` and `expressions` as languages, for the put script API [#303183]({{kib-pull}}303183).

#### Discover [kibana-9.6.0-fixes-discover]
* Reset Discover to the default time range when the URL contains an invalid time range, instead of showing the invalid range [#290358]({{kib-pull}}290358).
* Show the configured label for custom presets from the **Quick ranges** setting in the time range selector, instead of the time values. Add a `(rounded)` suffix to the label of rounded relative time ranges [#289066]({{kib-pull}}289066).
* Prevent deleting quick ranges that you configure in **{{stack-manage-app}}** from the time range selector. You can still delete presets that you create [#283527]({{kib-pull}}283527).
* Fix CSV exports covering a different time window than Discover showed for relative time ranges [#278305]({{kib-pull}}278305).
* Show **No breakdown** on the histogram breakdown button when the breakdown field can't be used for the chart, such as a `text` field that isn't aggregatable. Before, the button showed **Breakdown by** the unusable field [#298832]({{kib-pull}}298832).
* Stop adding an extra `/app` to relative URLs that start with `/` in the **Url** field formatter when {{kib}} uses a base path or you use a custom space [#299116]({{kib-pull}}299116).
* Stop showing a sign, such as `+0`, on values that round to zero when `alwaysShowSign` is on, for example in the Lens Metric secondary-value delta [#282919]({{kib-pull}}282919).
* Show a value instead of `NaN` in the percent field format when `fractional` is `false` [#282915]({{kib-pull}}282915).
* Stop the **Short dots** string transform from removing the segment after a single-character segment, for example showing `a.b.c` as `a.c` [#281930]({{kib-pull}}281930).
* Decode Base64 values correctly in the string field format. Server-side formatting such as CSV exports now decodes them, and multi-byte UTF-8 characters display correctly [#281366]({{kib-pull}}281366).
* Apply the `dateFormat` advanced setting in the Date Nanos field format to values that are numbers, such as minimum and maximum aggregation results [#281343]({{kib-pull}}281343).
* Show the correct degrees, minutes, and seconds for geo points with coordinates very close to zero. For example, a latitude of `1e-7` showed as `010000N` instead of `000000N` [#281336]({{kib-pull}}281336).
* Fix highlighting in fields where the string field format applies a lowercase, uppercase, or title case transform [#281098]({{kib-pull}}281098).
* Show durations below 1 ms in microseconds or nanoseconds in the **Human-readable (precise)** duration format, instead of rounding them to `0 ms`. Charts with sub-millisecond latency values now have readable axes [#304935]({{kib-pull}}304935).
* Use the current time zone and date format when {{kib}} formats dates on the server, such as in CSV exports. Before, values that were already formatted kept the old settings after a change [#282501]({{kib-pull}}282501).
* Show `(null)` instead of `-` for null dates in server-generated CSV exports [#281367]({{kib-pull}}281367).
* Fix an error in Discover when an {{esql}} query groups with `BY` by a field that a previous `STATS` command created as an aggregate, for example `STATS x = MAX(bytes) | STATS c = COUNT(*) BY x` [#290259]({{kib-pull}}290259).
* Fix opening a group in the {{esql}} group-by layout in Discover for time series (`TS`) queries. The group failed to open because `TS` queries don't support some functions outside `STATS` [#280580]({{kib-pull}}280580).
* Stop Discover from showing the group-by layout for an {{esql}} `STATS` query that groups by more than one field when a later `WHERE` command refers to a grouping column [#291115]({{kib-pull}}291115).
* Fix the Discover data table showing only the **Summary** column after you switch from Classic to {{esql}} mode. It now shows the columns that your query returns [#302251]({{kib-pull}}302251).
* Fix an error in Discover when you switch the background chart of an {{esql}} metric from bar to line while a maximum value is configured [#301106]({{kib-pull}}301106).
* Fix the Metrics charts in Discover failing with an `Unknown column` error when an {{esql}} `TS` query filters on a metadata field such as `_ignored` [#302705]({{kib-pull}}302705).
* Keep a renamed background search, or an extended search session expiration, when the session status updates at the same moment. Before, the change could be silently reverted [#296401]({{kib-pull}}296401).
* Prevent creating two ad hoc data views with the same custom ID. **Use without saving** is now disabled when you enter a custom data view ID [#292738]({{kib-pull}}292738).
* Fix the surrounding documents and single document views showing **No matching data view** for default ad hoc data views, such as **All logs**, for example after you change the theme and return to Discover [#304432]({{kib-pull}}304432).
* Fix the Discover field list showing stale field type icons after an index is recreated with a different mapping type for an existing field [#301198]({{kib-pull}}301198).
* Stop Discover from reloading the full field list of a data view after every search when a field has conflicting types across indices [#306760]({{kib-pull}}306760).
* Fix being unable to exit inline editing of a Discover panel on a dashboard when the panel has a search error, because the **Discard** button didn't appear [#289918]({{kib-pull}}289918).
* Fix {{esql}} controls that you add while editing a Discover session panel from the library not appearing on the dashboard after you select **Save and return** [#301047]({{kib-pull}}301047).
* Hide filter buttons in the data table for values that {{es}} ignored because they exceed `ignore_above`, since a filter on them can't match a document [#287807]({{kib-pull}}287807).
* Fix search highlighting showing stray `@kibana-highlighted-field@` tag text when you search a multi-value field for a term such as `field` or `kibana` [#283345]({{kib-pull}}283345).
* Keep focus on a field when you pin or unpin it in the document viewer **Table** tab, so focus follows the field to its new position [#220097]({{kib-pull}}220097).
* Keep a minimum height for the table in the document viewer so it stays usable when there is little space [#304043]({{kib-pull}}304043).

#### {{es}} content connectors [kibana-9.6.0-fixes-elasticsearch-content-connectors]
* Map the document `id` field of content connector indices as `keyword` instead of `long` when {{kib}} creates the index, so large numeric IDs don't fail to index [#297711]({{kib-pull}}297711).
* Raise the size limits for connector configuration values, descriptions, and advanced snippets on the **Connectors** page in the {{es}} solution, so you can save large values such as custom SSL certificate chains [#297832]({{kib-pull}}297832).
* Fix deleted connectors remaining in the content connectors list after a successful delete [#290859]({{kib-pull}}290859).
* Fix the **View logs** button on an agentless connector's page opening Discover with filters that show `(null)` instead of the connector ID and agent ID [#281155]({{kib-pull}}281155).

#### {{product.observability}} solution [kibana-9.6.0-fixes-observability-solution]
For the {{product.observability}} 9.6.0 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

#### {{elastic-sec}} solution [kibana-9.6.0-fixes-security-solution]
For the {{elastic-sec}} 9.6.0 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

#### {{es}} solution [kibana-9.6.0-fixes-elasticsearch-solution]
* Fix the document preview for a query rule failing with a 404 error when the document ID contains a slash [#287214]({{kib-pull}}287214).
* Fix the query rule flyout tooltips not being announced by screen readers in Chrome with VoiceOver [#295021]({{kib-pull}}295021).

#### {{esql}} editor [kibana-9.6.0-fixes-esql-editor]
* Fix autocomplete for the second argument of `MV_CONTAINS` when the first argument is a variable, and enable the Type dropdown in the controls flyout for multi-value variables [#288972]({{kib-pull}}288972).
* Fix the {{esql}} query that Discover builds when you filter on a value of a multi-value field, such as a `text` field. The query no longer adds an invalid cast like `::text` [#287416]({{kib-pull}}287416).
* Fix {{esql}} autocomplete not suggesting functions after `NOT`, or arguments inside a nested function call, in expressions such as `AND NOT CONTAINS(...)` [#284277]({{kib-pull}}284277).
* Fix {{esql}} control variables not being recognized inside a `PROMQL` expression, such as `{app=?variable}` [#281437]({{kib-pull}}281437).
* Fix autocomplete after a `PROMQL` command suggesting only the grouping labels as columns. It now also suggests the `step` column and the column for the expression result [#280538]({{kib-pull}}280538).
* Fix autocomplete after `TS_INFO` and `METRICS_INFO` suggesting columns from the source time series data. It now suggests the metadata that these commands return [#280524]({{kib-pull}}280524).
* Fix the {{esql}} editor validation and autocomplete for `STATS` aggregations in `TS` queries. For example, `TS my_ts_index | STATS AVG(requests_total)` no longer shows `Invalid input types for AVG` [#297978]({{kib-pull}}297978).
* Accept columns that you create in the `BY` clause of `STATS` when you use them in the aggregations of the same command, for example `STATS COUNT() WHERE addr != null BY addr = address` [#295730]({{kib-pull}}295730).

#### {{kib}} platform [kibana-9.6.0-fixes-kibana-platform]
* Fix the date range picker calendar ignoring the `dateFormat:tz` and `dateFormat:dow` advanced settings. It could apply a range in the browser time zone instead of the time zone you set, and it ignored your first day of the week [#299851]({{kib-pull}}299851).
* Fix the date range picker rejecting {{es}} date math that combines rounding with a further offset, such as `now/y+3M` [#287010]({{kib-pull}}287010).
* Fix the time range selector tooltip showing the dates from when you set a relative range, such as **Last 15 minutes**, after you select **Refresh**. The selector now updates the dates on every refresh [#297346]({{kib-pull}}297346).
* Fix the **Ingest your data** section appearing on the Analytics overview for roles that can't add data [#297717]({{kib-pull}}297717).
* Fix Search apps, such as Search Home, Getting Started, and Playground, appearing in Observability spaces through global search and direct URLs [#290553]({{kib-pull}}290553).
* Fix the space switcher disappearing from the {{kib}} header when the request that loads the current space fails, by retrying the request [#294584]({{kib-pull}}294584).
* Fix settings pages failing to load when a stored UI setting has an invalid value [#288350]({{kib-pull}}288350).
* Fix server-side features, such as rule runs, sometimes using the previous value of an advanced setting for up to 10 seconds after you change it [#284972]({{kib-pull}}284972).
* Show **data views** instead of **index patterns** in the saved object type label when you copy saved objects, such as a dashboard, to another space [#297621]({{kib-pull}}297621).
* Fix the **Loading Elastic** screen briefly flashing white before it switches to dark when the color mode is set to system [#276724]({{kib-pull}}276724).
* Fix file pickers across {{kib}} lacking an accessible name, so screen reader users can identify their purpose [#293281]({{kib-pull}}293281).
* Prompt you before you leave the role management or the create and edit space screens with unsaved changes, so you don't lose your edits [#283525]({{kib-pull}}283525), [#283513]({{kib-pull}}283513).
* Fix {{kib}} logging `version_conflict_engine_exception` errors on page loads that authenticate with basic credentials and no session cookie. {{kib}} activated the user profile twice at the same time. The errors were harmless because the retry succeeded [#291066]({{kib-pull}}291066).
* Fix saving your user profile settings failing with a `400` error when your display language isn't enabled for the deployment [#302172]({{kib-pull}}302172).
* Fix the change password form losing what you typed when {{kib}} refreshes your user profile in the background, which could submit an incomplete current password [#301119]({{kib-pull}}301119).
* Fix unexpected logouts after {{kib}} refreshes an expired access token [#286038]({{kib-pull}}286038).
* Fix PKI sessions being invalidated when in-flight requests are cancelled over HTTP/2, which ended the session. This affects deployments that set `server.protocol: http2`, which is the default when TLS is turned on [#285153]({{kib-pull}}285153).
* Fix the browser sending hundreds of requests per second while some async searches run over HTTP/2, such as EQL searches and the searches behind alerts tables [#302641]({{kib-pull}}302641).
* Hide the **Activate user** button in the deactivated-user callout for users with read-only security privileges, because the button did nothing [#289801]({{kib-pull}}289801).
* Fix API keys appearing on more than one page, or not at all, when you page through the API keys list [#296117]({{kib-pull}}296117), [#294059]({{kib-pull}}294059).
* Stop {{kib}} from crashing when it can't write audit logs, for example when the log file location is read-only or the disk is full. {{kib}} now reports a degraded state. If a write fails after startup, it also turns the audit logger off [#287360]({{kib-pull}}287360), [#282347]({{kib-pull}}282347).
* Fix audit log records omitting the client IP address for requests over HTTP/2 [#285344]({{kib-pull}}285344).
* Fix {{kib}} adding the `report-to` parameter of the `Permissions-Policy` headers to only the last directive, so violation reports for the other directives now reach your reporting endpoint [#299786]({{kib-pull}}299786).
* Stop {{kib}} from including command-line arguments in the OpenTelemetry process data it reports. It now reports only how many arguments were present (`process.args_count`) [#295796]({{kib-pull}}295796).
* Fix {{kib}} failing to start with the error `APM is disabled, but context propagation is enabled` when OpenTelemetry tracing is on, `elastic.apm.active` is `false`, and `elastic.apm.contextPropagationOnly` isn't set [#300651]({{kib-pull}}300651).
* Fix `bin/kibana-plugin install` finishing before the last file in the plugin archive is fully written, which could leave the installed plugin directory with that file missing or empty [#301845]({{kib-pull}}301845).
* Fix the **More** menu in the side navigation closing by itself when the navigation items change, for example when a deep link resolves [#306300]({{kib-pull}}306300).
* Fix role saves failing when an index privilege entry has more than 100 index names. Role arrays, such as index names, remote index names, and `run_as` users, now accept up to 1,000 entries [#306413]({{kib-pull}}306413).

#### Machine learning and {{infer}} [kibana-9.6.0-fixes-machine-learning-inference]
* Report token usage from the successful attempt, not from a failed attempt, when {{kib}} retries a chat completion [#282747]({{kib-pull}}282747).
* Fix calls failing for legacy AI connector configurations when {{kib}} is restricted to the default LLM and the call uses the {{infer}} endpoint behind the default connector. Agent Builder now also uses feature-specific settings that an administrator configured before it uses the default connector [#293855]({{kib-pull}}293855).
* Fix LLM model resolution failing when you don't have the Actions privilege and an {{infer}} endpoint is configured in model settings [#290533]({{kib-pull}}290533).
* Fix users without the `searchInferenceEndpoints.read` privilege seeing every available LLM instead of only the LLMs allowed for the feature they use [#290457]({{kib-pull}}290457).
* Block chat completion calls that use a non-default model when `genAiSettings:defaultAIConnectorOnly` is on. These calls now fail with a 400 error instead of succeeding [#288107]({{kib-pull}}288107).
* Fix AI features failing or crashing when a prompt or response contains a model special token, such as `<|endoftext|>`, and fix 400 errors from Claude models caused by empty text content blocks [#283177]({{kib-pull}}283177).
* Fix {{kib}} becoming unresponsive when an LLM response stream never ends or is very slow [#286849]({{kib-pull}}286849).
* Fix {{kib}} logging an unhandled promise rejection error when an AI feature can't read the anonymization settings and never sends a request [#304251]({{kib-pull}}304251).
* Fix Agent Builder requests failing with a 400 error on Google Vertex AI {{infer}} endpoints because the tool definitions contained keywords that Vertex AI rejects [#284810]({{kib-pull}}284810), [#307062]({{kib-pull}}307062).
* Fix Agent Builder requests that use tools failing with an `INVALID_ARGUMENT` error when the Gemini connector sends them to Google Vertex AI [#300040]({{kib-pull}}300040).
* Fix requests to Gemini models failing with a 400 error when an Agent Builder tool reuses a shared parameter definition, such as the time range in the dashboards tool [#295880]({{kib-pull}}295880).
* Fix Agent Builder and Attack Discovery failing on Anthropic `chat_completion` endpoints because {{kib}} sent a `temperature` value that the model rejects [#281179]({{kib-pull}}281179).
* Fix AI features failing with Claude models that reject forced tool use, such as Claude Sonnet 5.5 and Opus 5.5. {{kib}} now sends `tool_choice: auto` to these models, so the model decides whether to call a tool [#301398]({{kib-pull}}301398).
* Fix Agent Builder running tools with empty arguments when a model provider, such as Amazon Bedrock, returns several tool calls in one response [#301775]({{kib-pull}}301775).
* Fix workflow auto-complete suggesting only connectors. It now also suggests {{infer}} endpoints that you set in feature settings [#292431]({{kib-pull}}292431).
* Fix the product documentation installer shutting {{kib}} down when it downloads a corrupt or incomplete artifact [#291142]({{kib-pull}}291142).
* Fix the index data visualizer not showing the anomaly detection and data frame analytics job creation cards when you open the page from a link to a data view or Discover session [#298432]({{kib-pull}}298432).
* Fix data frame analytics audit messages being readable from a space where the job doesn't exist [#297821]({{kib-pull}}297821).
* Fix the field statistics flyout closing while you inspect a field in the anomaly detection job wizard [#292297]({{kib-pull}}292297).
* Fix the data drift page hiding **Analyze data drift without saving** and the data view name field when the comparison pattern briefly matched the reference pattern while you typed [#304648]({{kib-pull}}304648).
* Fix adding a geo job chart from Anomaly Explorer to a case staying in the loading state [#289363]({{kib-pull}}289363).
* Fix excessive resource use when a request sends a very large detector list to the job estimation APIs, by limiting the list size [#291203]({{kib-pull}}291203).
* Limit the trained model pipeline simulation to 100 documents and a 10 MB response. A larger response returns a `413` error [#304271]({{kib-pull}}304271).
* Fix the data frame analytics results explorer still showing the previous job's results when you switch to another job of the same type [#284964]({{kib-pull}}284964).
* Fix the **Apply annotation to this series** checkbox not being cleared when you edit an existing annotation that isn't applied to a series [#279875]({{kib-pull}}279875).
* Fix the **Sort by** and **Order** selections being lost in the single metric viewer when you open the settings for a second split field [#294604]({{kib-pull}}294604).
* Stop the data recognizer page from calling the recognize API three times on load. It now calls the API once [#293067]({{kib-pull}}293067).
* Fix the sparkline filling the whole expansion popover when you view patterns in ungrouped mode in Discover [#295734]({{kib-pull}}295734).
* Fix the **Summary** sparklines for {{esql}} `CHANGE_POINT` results staying on a loading spinner in dashboards, Agent Builder, and other saved search panels [#291478]({{kib-pull}}291478).
* Fix the {{esql}} field statistics table staying empty when the query or time range changes while statistics are loading [#298642]({{kib-pull}}298642).
* Fix file upload failing to analyze NDJSON files larger than 5 MB, because the part of the file sent for analysis could end in an incomplete last document [#284960]({{kib-pull}}284960).
* Restrict testing trained models to users with admin-level Machine learning privileges, and run the test with the current user's privileges [#282002]({{kib-pull}}282002).
* Make the trained model inference, deployment update, and deployment stop APIs reject a deployment ID that doesn't belong to the model ID in the request [#280511]({{kib-pull}}280511).
* Fix chat requests failing through OpenAI-compatible gateways, such as LiteLLM, that reject a conversation containing earlier tool calls when no tools are listed. This affected Agent Builder after a tool had already run [#284017]({{kib-pull}}284017).
* Fix the cursor jumping when you edit an {{infer}} endpoint ID [#280894]({{kib-pull}}280894).
* Fix the region count text in the **Manage region preferences** modal not expanding or collapsing the zone when you select it, and the modal shrinking when you dismiss the model availability notice [#280253]({{kib-pull}}280253), [#280242]({{kib-pull}}280242).
* Fix gaps in AI anonymization. The built-in account rule no longer lets account names in JSON or SPL reach the model unmasked, and no longer corrupts {{esql}} text. Custom patterns now use RE2 syntax, so a slow pattern can no longer turn masking off for a request. Patterns that you saved earlier keep working. A saved pattern that RE2 can't compile still runs on the previous regex engine. If it times out, the **If masking cannot run** setting decides whether {{kib}} blocks the request or sends it without that pattern's masks. A regex timeout no longer fails other requests in progress. A new built-in rule masks IPv6 addresses, and well-known public sites are no longer masked as host names [#300154]({{kib-pull}}300154).
* Fix the model list on the **Elastic Inference Service** page showing outdated models after you save region preferences, until you refresh the browser [#300999]({{kib-pull}}300999).
* Fix the index data visualizer showing an approximate document count, instead of the exact count, for some data sets of fewer than 100,000 documents [#301594]({{kib-pull}}301594).
% #300999 carries the nonstandard label release_note:bug, so the generator does not pick it up. Consider changing it to release_note:fix.

#### Workflows [kibana-9.6.0-fixes-workflows]
* Fix YAML comments and formatting being stripped when an agent edits a workflow [#288075]({{kib-pull}}288075).
* Fix the `generate_workflow` tool timing out when it edits large workflows, and fix edits to steps nested in `if` or `foreach` steps failing [#299949]({{kib-pull}}299949).
* Fix the `generate_workflow` tool writing `http` steps that fail at run time because they pass objects, such as query parameters, with `{{ }}`, which always renders a string. The tool now uses `${{ }}` for objects, arrays, numbers, and booleans [#301589]({{kib-pull}}301589).
* Fix the **Workflows** editor flagging valid Liquid map lookups with a variable key, such as `{{ inputs.payload.rules[ep.rule_id].name }}`, as invalid [#289418]({{kib-pull}}289418).
* Fix the YAML editor flagging valid Liquid variables as invalid, such as `data.set` values that use `${{ }}`, numeric path segments such as `foreach.item.2`, the `first`, `last`, and `size` properties, and variables set by an earlier `data.set` step [#295421]({{kib-pull}}295421).
* Show a warning instead of an error when the editor can't tell whether a `foreach` collection is an array, so the message no longer stops you from enabling a workflow that runs correctly [#283360]({{kib-pull}}283360).
* Hide the actions menu and the editing shortcuts when the workflow editor is read-only [#289510]({{kib-pull}}289510).
* Fix the workflow page crashing and losing your draft when you highlight unsaved changes after deleting lines from the workflow [#304986]({{kib-pull}}304986).
* Remember your editor mode, graph layout mode, and floating control bar setting when you open another workflow, and fix graph nodes being misplaced the first time the graph view renders [#289079]({{kib-pull}}289079).
* Fix step and connector icons being hard to read in dark mode, in the workflow list, the step picker, and the YAML editor [#277617]({{kib-pull}}277617).
* Fix Liquid expressions in the `waitForInput` schema, including property default values, not being rendered [#276414]({{kib-pull}}276414).
* Fix the email step showing a broken-image placeholder instead of its icon in the actions menu and the workflow list [#287419]({{kib-pull}}287419).
* Fix the AI agent chat in the workflow editor in two cases. In a resumed conversation, the editor now shows the agent's proposed change with **Accept** and **Decline**. Saving a new workflow no longer adds a second `workflow.yaml` attachment to the conversation [#286167]({{kib-pull}}286167).
* Fix the execution tree showing **Not run** for the retry attempts and the `fallback` row of a step that uses `on-failure`, even though they ran. The tree now shows their real status and time [#299074]({{kib-pull}}299074).
* Fix the execution tree repeating the same error three times when a step inside a `foreach` fails. The error now appears once, on the step where it started [#299019]({{kib-pull}}299019).
* Show the nested steps of an iteration when you select it in the execution flyout, without expanding it by hand [#290782]({{kib-pull}}290782).
* Keep the selected step in the execution flyout after you refresh the page, share the link, or go back, and copy the field path, such as `steps.{step}.output.{field}`, from step output tables so you can use it in YAML [#290915]({{kib-pull}}290915).
* Fix the execution tree of a finished run showing **Not run** for steps that never ran, and showing steps that follow a `workflow.execute` step as its children. Those steps now stay as siblings [#290781]({{kib-pull}}290781).
* Make the graph view of an execution highlight only the branch that ran in workflows with `if`, `switch`, or `parallel` steps [#281696]({{kib-pull}}281696).
* Fix overlapping and misaligned nodes in the graph view layout, such as nested `if` steps overlapping inside a `foreach`, `foreach` boxes about twice as wide as their steps, and branches that jog sideways [#281304]({{kib-pull}}281304), [#297799]({{kib-pull}}297799).
* Fix the filter options in the executions view not loading when the execution index or the execution data stream doesn't exist [#298697]({{kib-pull}}298697).
* Show **Waiting for input** and **Waiting for child workflow** as separate options in the executions filter, instead of several options that are all labeled **Waiting** [#285345]({{kib-pull}}285345).
* Fix unsaved workflow test runs appearing in the execution history of a saved workflow with the same ID [#293652]({{kib-pull}}293652).
* Fix large workflow executions failing to open or showing only their first 1,000 steps. {{kib}} now loads steps separately, loads up to 10,000 automatically, and shows **Show more** when more remain [#292678]({{kib-pull}}292678), [#288622]({{kib-pull}}288622).
* Restore the actions that complete a waiting run in the execution flyout (**Provide action** or **Approve**/**Reject**), the **Action is required** badge in the executions list, and the link to the run when you select a `workflow.execute` step or a child-run step [#290910]({{kib-pull}}290910).
* Open the inputs modal with the run's inputs filled in when you select **Re-run** in the execution flyout, instead of starting a new run immediately [#290872]({{kib-pull}}290872).
* Fix the **Executions** button not closing the execution flyout when the flyout is already open [#290779]({{kib-pull}}290779).
* Add **Cancel execution** to the execution flyout so you can cancel a running execution from it [#290778]({{kib-pull}}290778).
* Fix **Re-run** on a test execution failing with a `400` error when the workflow is turned off [#290780]({{kib-pull}}290780).
* Fix the workflow execution view repeatedly checking for an execution that doesn't exist and showing repeated error messages. The view now stops after a `404` response and waits longer between checks after `500` and network errors [#299548]({{kib-pull}}299548).
* Fix a crash when you select **Trigger** in the execution details of a single-step test run [#282920]({{kib-pull}}282920).
* Fix the **Test workflow** modal flagging required inputs that have defaults as missing [#299799]({{kib-pull}}299799).
* Fix manual trigger input defaults that are falsy, such as `0`, `false`, or an empty string, being ignored when you run a single step [#299064]({{kib-pull}}299064).
* Fix a workflow run failing, and the workflow missing that run, when {{es}} is briefly unavailable and {{kib}} retries creating an execution that {{es}} had already saved [#297308]({{kib-pull}}297308).
* Fix a parent workflow running some steps twice when child workflows finish at the same time [#290913]({{kib-pull}}290913).
* Fail an execution when {{kib}} can't schedule the task that resumes it after a `wait` step or a `retry` delay of 5 seconds or more. Before, the execution could stay in the waiting state and overload the {{kib}} node [#293658]({{kib-pull}}293658).
* Fix a workflow that waits for input or approval staying stuck when {{kib}} can't pass your response on for processing. {{kib}} now retries and, if it still fails, takes your response back so you can answer again [#300207]({{kib-pull}}300207).
* Fix the resume API accepting a step that belongs to a different execution than the one in the request. The API now returns a `409` error [#299264]({{kib-pull}}299264).
* Speed up workflow runs. {{kib}} no longer waits for execution logs to be written before it starts the next step, which slowed runs with nested loops [#293892]({{kib-pull}}293892).
* Fix event-triggered workflows looping forever when they call a child workflow that emits the same event [#300361]({{kib-pull}}300361).
* Fix workflow agent tools changing data without asking for approval. In chat, `execute_workflow` and `resume_workflow_execution` now ask first. In `ai.agent` steps and other runs with no one to answer, they refuse steps that change data unless the step pre-approves them with `approvals.auto_approved_apis`, and `workflow_execute_step` no longer gets stuck waiting for an approval that no one can give [#299856]({{kib-pull}}299856).
% Consider whether #299856 needs a breaking change entry. `ai.agent` steps that used `execute_workflow` or `resume_workflow_execution` with steps that change data used to run, and now they are refused unless pre-approved. The PR is labeled release_note:fix only.
* Fix the editor flagging `on-failure` as an error on `waitForApproval`, `waitForInput`, `workflow.execute`, and `workflow.executeAsync` steps, and saving the workflow dropping it [#291974]({{kib-pull}}291974).
* Fix workflow executions failing with a `version_conflict_engine_exception` error when several updates to the same execution happen at the same time, for example when a run starts to wait. {{kib}} now retries these updates [#283735]({{kib-pull}}283735).
* Fix cluster health turning yellow on single-node {{es}} clusters because the workflow execution indices asked for a replica that can't be allocated. These indices now expand replicas automatically, and {{kib}} updates existing indices when it starts [#290445]({{kib-pull}}290445).
* Fix `variables` values rendering empty when you run a single step with the **Historical** context [#287347]({{kib-pull}}287347).
* Fix one workflow validation request with many {{esql}} steps sending thousands of requests to {{es}} and blocking {{kib}}. A validation now checks at most 100 {{esql}} steps and reports the rest as not checked [#300477]({{kib-pull}}300477).
* Fix input values that you provide when you run a workflow failing validation or being changed when they contain text that looks like a Liquid template. Provided values now stay literal unless they use the explicit `${{ ... }}` whole-expression form [#280311]({{kib-pull}}280311).
* Fix values that you insert with `{{ }}` into `if`, `while`, `retry`, `continue`, `data.filter`, and `data.find` conditions being read as KQL syntax. {{kib}} now compares inserted values as literal text, so `*` no longer acts as a wildcard and leading and trailing spaces are no longer trimmed [#299558]({{kib-pull}}299558).
% Consider moving #299558 to breaking changes: values that contain KQL syntax, such as `*`, or an empty or missing variable, now behave differently in workflow conditions. The PR describes it as a behavior change and a security fix, but its labels are release_note:fix only.
* Speed up `data.map` on large lists. {{kib}} no longer rebuilds the workflow context for every field it renders [#290833]({{kib-pull}}290833).
* Fix workflows that the AI agent generates writing `{{ now }}` as unformatted text in {{es}} documents, which {{es}} mapped as `text` instead of `date`. The generator now uses `{{ now | date_to_xmlschema }}` [#291211]({{kib-pull}}291211).
* Fix the `elasticsearch.indices.exists` workflow step crashing the workflow or returning an output you can't use in conditions [#289580]({{kib-pull}}289580).
* Fix Base64 decoding corrupting binary data such as images and PDFs. Use the new `base64_decode_bytes` Liquid filter to decode Base64 data to bytes, and `kibana.request` multipart form fields now accept binary content [#288952]({{kib-pull}}288952).
* Fix HTTP connector requests losing query parameters that you write directly in the request `path` [#282162]({{kib-pull}}282162).
* Fix custom steps failing with HTTP `404` when {{kib}} uses a server base path [#283101]({{kib-pull}}283101).
* Return a generic `404` error from all workflow operations when you request a workflow ID that you can't access, so the response doesn't reveal whether the ID exists [#299475]({{kib-pull}}299475).
* Fix the workflow list and execution API endpoints returning a `500` error when `page * size` goes past 10000. They now return a `400` error, and `GET /api/workflows` caps `size` at 10000 [#301966]({{kib-pull}}301966).
* Fix searching the workflow list for an exact workflow name returning every workflow that shares a word with it. The list now shows the exact match first, and results match all the words you enter [#302755]({{kib-pull}}302755).
* Prevent deleting a workflow that runs as a service account while it has running or paused executions, so those executions couldn't resume. The request now fails with a `409` error [#303000]({{kib-pull}}303000).
* Fix Agent Builder saying that the `workflow.output` and `workflow.fail` steps don't exist, and not knowing the output of `parallel` steps, when it generates workflows [#303484]({{kib-pull}}303484).
* Fix a workflow's schedule being updated in the space you are working in instead of the space the workflow belongs to [#287988]({{kib-pull}}287988).
* Stop scheduled runs that were already queued from starting for a workflow that you disabled [#287986]({{kib-pull}}287986).
* Fix workflows that you turned off disappearing from an agent's pre-execution workflow settings while the agent still ran them, so you couldn't remove them. They now show as `{name} (disabled)` [#286826]({{kib-pull}}286826).
* Fix workflows that declare `inputs` at the top level, outside the manual trigger, showing no parameters when you use them as Agent Builder or MCP tools [#285149]({{kib-pull}}285149).
* Stop requiring the `read` privilege to run a workflow, so you can let users run approved workflows without letting them read the definitions [#284822]({{kib-pull}}284822).
* Fix a `wait` step keeping a workflow running past a timeout that expires earlier, such as the timeout of the workflow, of an enclosing step, or of a `parallel` branch [#302132]({{kib-pull}}302132).
* Fix the alert and document pickers that you use to run a workflow showing unfiltered results when you reopen the dialog, enter the same query as before, and change the time range [#307139]({{kib-pull}}307139).
* Fix `elasticsearch.*` steps rejecting shorthand request bodies that {{es}} accepts, such as `term` and `match` queries with a plain value, and silently dropping `aggs` and nested sort fields from the request [#307502]({{kib-pull}}307502).

% !!DEFERRED!! The following entries are not in build candidate 9.6.0-3b4aea2b (Kibana commit 7cd2c77d4e30). Re-check them against the next build candidate.
% * Show a waiting `waitForInput` step in the workflow execution flyout with a **Provide action** link instead of a banner, and make the execution flyout resizable [#294078]({{kib-pull}}294078).
% Not on the 9.6 branch (backport:skip, merged to main on Oct 28 with a v9.6.0 label). Check the label before you keep it. Still absent from build candidate 9.6.0-3b4aea2b.
% * Hide models outside your region preferences on the Feature settings page [#298958]({{kib-pull}}298958).
% Not on the 9.6 branch (backport:skip, merged to main on Oct 22 with a v9.6.0 label). The PR now carries release_note:fix. Still absent from build candidate 9.6.0-3b4aea2b.
% Merged to main with a v9.6.0 label and a release_note label after Nov 10, but not in build candidate 9.6.0-3b4aea2b. The 9.6 backports of #306548 (#307049) and #306107 (#306962) are still open, and #305649 has no backport PR. These are PR titles, not drafts, so read each PR before you add it.
% * [Inference] Fix ChatGPT 6 reasoning [#306548]({{kib-pull}}306548).
% * [Cases] Update the existing case attachment instead of adding a duplicate in Agent Builder [#306107]({{kib-pull}}306107).
% * [Alerting v2] Split dispatcher hydration queries that exceed the response size cap [#305649]({{kib-pull}}305649).

% The {{esql}} Data Federation bullet in the {{esql}} editor section summarizes these entries. Add PR links there if you want them.
% * Support federated data sources in the alerting v2 threshold rule builder [#279142]({{kib-pull}}279142).
% * Detect and update out-of-date CloudFormation templates for federated identity [#291272]({{kib-pull}}291272).
% * Move {{esql}} Data Federation to technical preview [#296656]({{kib-pull}}296656).
% * Add the `dataFederation:enabled` advanced setting to hide the {{esql}} Data Federation management UI without turning off the service [#295062]({{kib-pull}}295062).
% * Add an **Open in Discover** action to each dataset in the Data Federation datasets table [#294551]({{kib-pull}}294551).
% * Add CloudFormation authentication for S3 federated identity, change the S3 federated identity options to manual setup commands, and mark federated identity as recommended with a description for each method [#292695]({{kib-pull}}292695), [#291964]({{kib-pull}}291964), [#291726]({{kib-pull}}291726).
% * Add the ability to define {{esql}} data source privileges in the **Roles** management page [#288519]({{kib-pull}}288519).
% * Skip the no data screen in Discover and Dashboards when a federated data source exists [#279421]({{kib-pull}}279421).
% * Fix the **Elasticsearch query** rule {{esql}} time field selector not listing the timestamp fields of federated datasets [#296021]({{kib-pull}}296021).
% * Hide the Data Federation UI unless the license is Enterprise in stateful deployments [#294697]({{kib-pull}}294697).

% Removed from 9.6.0: Context Engine is not announced yet. Add these back when the feature is announced.
% * Fix automations that you create from the workflow page not appearing in the list [#290819]({{kib-pull}}290819).
% * Rename the `.ai-index-*` indices to `ai-index-*` [#279660]({{kib-pull}}279660).
% * Add a workflow YAML preview to the automation rows in Context Engine [#282233]({{kib-pull}}282233).
% * Add a **Knowledge Indicators** tab to the AI index detail page, with type filters and expandable rows that show each stored knowledge indicator as JSON [#286456]({{kib-pull}}286456).
% * Teach the workflow authoring skill about knowledge indicator steps [#287154]({{kib-pull}}287154).

% Removed from 9.6.0: Team:Security Investigations owns these. They belong in the Security solution notes.
% The other Cases and Anonymization entries from this block are listed in 9.6.0, following review on #300810. Entries that first shipped in a 9.5 patch release are also listed in that release.
% * Fix **Run workflow** on **Select all** alerts running the workflow on only the loaded page of about 100 alerts. It now runs on every matching alert, up to 500 [#292151]({{kib-pull}}292151). Team:Security Investigations, label release_note:bug.
% * Fix **Associated users** and **Associated hosts** metrics not including entity attachments [#283036]({{kib-pull}}283036).

% Removed from 9.6.0: Serverless-only. The CPS (cpsEnabled) and UIAM (xpack.security.uiam) settings exist only for the serverless offering, and 284524 only changes config/serverless.es.yml.
% * Restore anomaly detection and data frame analytics in Serverless Search [#284524]({{kib-pull}}284524).
% * Fix external UIAM API key task grants, and clone API keys when scheduling workflow Task Manager tasks [#283807]({{kib-pull}}283807), [#281474]({{kib-pull}}281474).
% * Show information about the projects that {{kib}} queried in the inspector flyout when cross-project search has linked projects [#287597]({{kib-pull}}287597).
% * Fix API key tags missing from Elastic Cloud rules not being removed or migrated after a rule receives a valid key [#292364]({{kib-pull}}292364).
% * Fix stored UIAM task API keys being presented in a form that rules can't use [#285163]({{kib-pull}}285163).
% * Fix an organization-level API key causing a generic parse failure when you create or enable a rule, by returning a clear `400` error [#282287]({{kib-pull}}282287).
% * Support project routing when Discover resolves {{esql}} time fields [#287482]({{kib-pull}}287482).
% * Fix `ApiKey` credentials being forwarded with the wrong scheme [#297713]({{kib-pull}}297713).
% * Pass the selected project routing to the data visualizer chart [#286647]({{kib-pull}}286647).
% * Fix the event rate chart in the anomaly detection wizard [#286639]({{kib-pull}}286639).

% Removed from 9.6.0: rolled back before BC1 (revert #283183, rollback #284281) and not re-added.
% * Support `??` parameters in PromQL [#281486]({{kib-pull}}281486).

% Removed from 9.6.0: internal or not user-facing (internal Canvas route limit, dependency upgrade).
% * Limit the number of data table cells that the Canvas functions route creates [#287935]({{kib-pull}}287935).
% * Upgrade `@elastic/charts` to 73.3.1 [#298033]({{kib-pull}}298033), [#296879]({{kib-pull}}296879), [#294108]({{kib-pull}}294108).

% Removed from 9.6.0: Nightshift-labelled PRs that don't add a new Kibana connector. Nightshift routes to the Observability notes.
% * Make the Kubernetes connector available in workflows [#280854]({{kib-pull}}280854).
% * Add a public-conversation option to the `ai.agent` workflow step [#280364]({{kib-pull}}280364).

% Removed from 9.6.0: AlertZero (Security) owns #300500, and #301460 is internal to a fix that is already listed.
% * Fix retried approvals in workflows running as the first approver instead of the current approver [#300500]({{kib-pull}}300500).
% * Handle non-Error rejections when {{fleet}} updates package policies in bulk [#301460]({{kib-pull}}301460).
% Consider #300500: the engine change is generic, but the bug (a retried proposal action) is specific to AlertZero proposals and the PR carries Team: SecuritySolution. It also depends on #300827, which is release_note:skip.

% Consider adding these two PRs. Their authors labeled them release_note:skip, but the PR description contains user-facing text.
% * Stop the default `Permissions-Policy` header from blocking the Maps starting location, the Canvas `location()` function, and fullscreen for Vidyard embeds [#299876]({{kib-pull}}299876).
% * Return an error when an Agent Builder MCP server tool call has arguments with more than 10,000 array elements [#300541]({{kib-pull}}300541).
% * Stop the visualization editor from taking focus when it opens, so screen readers announce the page instead of the configuration panel or field counts [#304081]({{kib-pull}}304081).

% Removed from 9.6.0: Security solution entries (AlertZero, Entity Analytics, Security Investigations, Security Solution navigation and skills). They belong in the Security solution notes.
% * Report a Hunt Watch proposal that the gate could not create instead of completing silently [#302151]({{kib-pull}}302151).
% * Group Alert Triage false positives into open proposals [#300606]({{kib-pull}}300606).
% * Keep Context after Workflows in the Security navigation when AlertZero is on [#301972]({{kib-pull}}301972).
% * Reorder the Security solutions side navigation items for AlertZero [#300830]({{kib-pull}}300830).
% * Enable the endpoint response actions skill in Agent Builder by default [#299402]({{kib-pull}}299402).
% * Update the Entity Analytics skill description and content [#301628]({{kib-pull}}301628).
% * Resolve in-app proposal links against the {{kib}} base path [#300283]({{kib-pull}}300283).
% * Keep a Hunt Watch report retryable when the dataset-match call fails [#302188]({{kib-pull}}302188).
% * Resolve alerts when the Attack Discovery gate adds fewer than 10, and stop Attack Discovery generation when the model refuses with `content_filter` [#302303]({{kib-pull}}302303), [#302304]({{kib-pull}}302304).
% * Link Alert Analysis conversations to their alerts [#302452]({{kib-pull}}302452).
% * Release dead claims on verdicted alerts in the Alert Triage sweep, and stop reporting already-closed alerts as closed by an Alert Triage proposal [#302456]({{kib-pull}}302456), [#302574]({{kib-pull}}302574).
% * Group only candidate values in Entity Store resolution matcher rules, and back off failing built-in resolution rules [#301739]({{kib-pull}}301739), [#302533]({{kib-pull}}302533).
% * Update MITRE ATLAS to version 2026.09 [#302501]({{kib-pull}}302501).
% * Return extracted observables when you attach alerts to a case [#302629]({{kib-pull}}302629).
% * Fix the attack flyout not opening on the Notes Management page [#302875]({{kib-pull}}302875).
% * Re-authorize rule type parameters when you enable or bulk-enable rules [#301111]({{kib-pull}}301111).
% * Sync integration sources on the privileged users watchlist [#301374]({{kib-pull}}301374).
% * Group resolved entity rows by the group's values [#302420]({{kib-pull}}302420).
% * Allow updating the API key owner of Entity Store tasks [#303566]({{kib-pull}}303566).
% * Apply attachment create checks when you replace an attachment [#302633]({{kib-pull}}302633).
% * Fix the activity feed failing on unknown user action source types [#302937]({{kib-pull}}302937).
% * Stop naming the decider in Alert Triage outcome comments [#303162]({{kib-pull}}303162).
% * Tell the investigation when alerts were already closed when you approve an Alert Triage proposal [#303417]({{kib-pull}}303417).
% * Fix the details panel not scrolling in the new analyzer flyout [#303358]({{kib-pull}}303358).
% * Update the Security Assistant conversation delete behavior [#303363]({{kib-pull}}303363).
% * Update the Security Assistant conversation delete-all behavior [#303365]({{kib-pull}}303365).
% * Fix the Cloud Security rules page going blank when the benchmarks request fails [#303937]({{kib-pull}}303937).
% * Implement the `--force` option on the get-file response [#303948]({{kib-pull}}303948).
% * Cases entries owned by Security Investigations, such as extractObservables on API writes [#301895]({{kib-pull}}301895), [#304155]({{kib-pull}}304155). Observables are a Security feature.
% * Automatic Import entries from the security-siem-conduit team. The 9.6.0 notes have no Automatic Import entries [#303093]({{kib-pull}}303093), [#303129]({{kib-pull}}303129), [#304143]({{kib-pull}}304143).

% Left out after the build candidate 9.6.0-2ca5c2aa update.
% Same-release fixes for features that first ship in 9.6.0: cases analytics v2 incremental IDs [#296586]({{kib-pull}}296586), Fleet asset verification after install [#305116]({{kib-pull}}305116), {{alerting-v1-system-short}} alert actions in the {{alerting-v2-system-short}} alerts table [#303780]({{kib-pull}}303780), and the alert details link warning for {{alerting-v2-system-short}} action policy workflows [#304512]({{kib-pull}}304512).
% Off by default: inactive status for agents on sentinel policy versions (LaunchDarkly flag fleet.enableSentinelPolicyVersion) [#303898]({{kib-pull}}303898), and the workflow editor step minimap (workflows:experimentalFeatures) [#277445]({{kib-pull}}277445).
% Internal: schema string helpers [#301658]({{kib-pull}}301658) and the feature flag provider wait [#304444]({{kib-pull}}304444). Low value: the Create connector flyout spinner [#303094]({{kib-pull}}303094), which also carries release_note:skip.
% Security solution: [#296500]({{kib-pull}}296500), [#301086]({{kib-pull}}301086), [#301259]({{kib-pull}}301259), [#302055]({{kib-pull}}302055), [#302149]({{kib-pull}}302149), [#302450]({{kib-pull}}302450), [#303648]({{kib-pull}}303648), [#303773]({{kib-pull}}303773), [#304019]({{kib-pull}}304019), [#304299]({{kib-pull}}304299), [#304468]({{kib-pull}}304468), [#305384]({{kib-pull}}305384), [#305389]({{kib-pull}}305389), [#305424]({{kib-pull}}305424), [#305449]({{kib-pull}}305449), [#305574]({{kib-pull}}305574), [#305679]({{kib-pull}}305679), [#306379]({{kib-pull}}306379), [#306415]({{kib-pull}}306415), [#306533]({{kib-pull}}306533), [#306664]({{kib-pull}}306664).
% Observability solution: [#277720]({{kib-pull}}277720), [#302483]({{kib-pull}}302483), [#302552]({{kib-pull}}302552), [#302776]({{kib-pull}}302776), [#304536]({{kib-pull}}304536), [#305091]({{kib-pull}}305091), [#305594]({{kib-pull}}305594), [#306568]({{kib-pull}}306568).

% Left out after the build candidate 9.6.0-3b4aea2b update.
% Same-release fixes for features that first ship in 9.6.0: the **Data container** tab for {{alerting-v2-system-short}} alerts that have no rule [#306233]({{kib-pull}}306233), the Cases app header covering a fullscreen alerts table [#307491]({{kib-pull}}307491), and agents rejecting a rotated uninstall token [#306375]({{kib-pull}}306375). The rotate button and API are new in 9.6.0 (#278923).
% Off by default: Kafka Kerberos keytab username (feature flag fleet.enableKafkaKerberosAuth) [#307344]({{kib-pull}}307344), [#307853]({{kib-pull}}307853).
% Left out until the UI ships: the optional `tokenType` setting of the HTTP connector, available through the API only until the UI ships [#307482]({{kib-pull}}307482).
% Low value or no visible symptom: lazy mounting of cell action popovers for the Security alerts table [#308143]({{kib-pull}}308143), and HTML escaping of array values in TSVB and Canvas Markdown code spans [#306743]({{kib-pull}}306743).
% Consider adding these two PRs. Their authors labeled them release_note:skip, but they fix user-facing alerting behavior. [#306209]({{kib-pull}}306209) stops recovered alerts from staying in task state after they stop flapping. [#307955]({{kib-pull}}307955) deletes delayed alert documents that no rule run tracks.
% Security solution: [#302418]({{kib-pull}}302418), [#304243]({{kib-pull}}304243), [#304858]({{kib-pull}}304858), [#304971]({{kib-pull}}304971), [#306604]({{kib-pull}}306604), [#306666]({{kib-pull}}306666), [#306885]({{kib-pull}}306885), [#306893]({{kib-pull}}306893), [#307081]({{kib-pull}}307081), [#307089]({{kib-pull}}307089), [#307137]({{kib-pull}}307137), [#307158]({{kib-pull}}307158), [#308354]({{kib-pull}}308354).
% Observability solution: [#306731]({{kib-pull}}306731), [#306998]({{kib-pull}}306998), [#307098]({{kib-pull}}307098), [#307441]({{kib-pull}}307441).

% Removed from 9.6.0: other entries that the notes leave out.
% * Fix the APM waterfall silently re-rooting on truncated traces [#284971]({{kib-pull}}284971). Observability solution.
% * Fix Synthetics monitor status alerts showing the location ID instead of the location name when a pending alert recovers [#300220]({{kib-pull}}300220). Observability solution.
% * Fix the Synthetics monitor health API logging users out when a monitor is shared to all spaces [#302177]({{kib-pull}}302177). Observability solution.
% * Include the run-tests and manage-rules sub-features in the Synthetics **All** privilege [#302481]({{kib-pull}}302481).
% * Make the daily Synthetics private location clean up optional and faster [#294989]({{kib-pull}}294989).
% * Make `error.id` optional in the APM trace error lookup so a trace doesn't return a `500` error [#302541]({{kib-pull}}302541).
% * Skip malformed APM trace documents instead of failing with a `500` error [#302557]({{kib-pull}}302557).
% * Escape the user KQL query as an {{esql}} string literal in APM links to Discover [#302893]({{kib-pull}}302893).
% * Abort the in-flight APM telemetry collection on cancel and set a 10-minute timeout [#303081]({{kib-pull}}303081).
% * Resolve the APM service telemetry SDK fields across the time range instead of from one sampled document [#303994]({{kib-pull}}303994).
% * Rebuild grouping for custom threshold groups reinjected from rule state [#303098]({{kib-pull}}303098).
% * Size the metric threshold and custom threshold look-back guardrail on the rule schedule [#303559]({{kib-pull}}303559).
% * Fix the approximation badge rendering above the **Group by** button instead of in line with the toolbar controls in Discover [#300717]({{kib-pull}}300717). Same-release polish of the approximation badge that 9.6.0 adds in #291464.

% Folded into the single Kibana Universal Alerting entry for 9.6.0. Add these back only if you want separate entries.
% * Add quick-fix code actions, a **Prettify** shortcut, live validation, inline completions, and an {{esql}} help menu with recommended queries to the {{esql}} query sandbox in the alerting v2 rule editor [#289736]({{kib-pull}}289736), [#289532]({{kib-pull}}289532), [#290863]({{kib-pull}}290863).
% * Add the `POST /api/alerting/v2/rules/_bulk_create` API to create up to 100 {{kib}} alerting v2 rules in one request [#288950]({{kib-pull}}288950).
% * Add the Create Alert Event API to ingest external alert events into alerting v2 [#270769]({{kib-pull}}270769).
% * Add an **Update API key** action, for one rule or in bulk, that regenerates the API key a rule uses to query your data [#281337]({{kib-pull}}281337).
% * Add a **View change history** option to the alerting v2 rule details menu and rule row actions to browse previous versions of a rule [#284942]({{kib-pull}}284942).
% * Show alerting v1 rules and alerting v2 rules on the same page [#289314]({{kib-pull}}289314).
% * Add severity configuration to the alerting v2 threshold rule builder [#288657]({{kib-pull}}288657).
% * Add **Create** and **AI Agent** options to the empty state of the alerting v2 action policy page [#285856]({{kib-pull}}285856).
% * Add a channel selector to the Slack action in the alerting v2 rule form, with the option to enter a channel that is not in the list [#278778]({{kib-pull}}278778).
% * Use the Slack v2 connector for new Slack actions in the alerting v2 rule form [#278451]({{kib-pull}}278451).
% * Add an Agent Builder attachment for alerting v2 rules [#285472]({{kib-pull}}285472).
% * Add an Agent Builder attachment for alerting v2 episodes, with automatic attachment [#285275]({{kib-pull}}285275).
% * Redesign the alerting v2 rule form into four steps: build your query, set your schedule, choose your outcome, and set your execution behaviors [#283528]({{kib-pull}}283528).
% * Fix a large alerting v2 alerts list overloading the browser and causing freezing, reloading, or lag [#297528]({{kib-pull}}297528).
% * Add `auto_expand_replicas` to the `.rule-events` and `.alert-actions` data streams [#287544]({{kib-pull}}287544).
% * Fix bulk-disabling alerting v2 rules marking them as disabled while their background tasks keep running [#281468]({{kib-pull}}281468).
% * Fix removing all tags from an alerting v2 rule not saving [#288962]({{kib-pull}}288962).
% * Fix the alerting v2 query sandbox timestamp not changing from the first selected option [#281854]({{kib-pull}}281854).
% * Mark the alerting v2 privileges as experimental in the **Roles** page [#288163]({{kib-pull}}288163).

## 9.5.9 [kibana-9.5.9-release-notes]

:::{important}
The 9.5.9 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Fixes [kibana-9.5.9-fixes]

#### {{alerting-v1-system-short}} [kibana-9.5.9-fixes-classic-alerting]
* Restrict access to reports to the user profile that created them. Before, someone with the same username in a different realm could list, download, and delete your reports, including the output of your scheduled reports. An API key can now access only the reports that it created. Reports that the key's owner created in {{kib}}, or that a different API key created, are no longer included. Reports from before this change stay accessible by username, and so do new reports from schedules created before 9.5.6. To protect the reports of such a schedule, delete the schedule and create it again [#309520]({{kib-pull}}309520).
* Prevent a rule, connector, or report ID that contains `/` or `..` from pointing the request that {{kib}} sends to a different API endpoint. {{kib}} now encodes these IDs in requests from the rules, connectors, and reporting pages [#310203]({{kib-pull}}310203).
* Fix the create rule form ignoring the default schedule interval that a rule type sets. New rules started at 1 minute, or at the configured minimum interval when it's longer. When the rule type default is shorter than the minimum, the form now uses the minimum [#311128]({{kib-pull}}311128).
* Fix grouped Custom threshold rules that use **Last value** so one group with no value in the current time window no longer recovers every group's alerts. Other groups keep their alerts, and a group with no recent data follows the rule's no-data setting. A search that fails for another reason, such as **Last value** on a keyword field, now fails the rule run instead of being reported as no data [#308622]({{kib-pull}}308622).
% !!DEFERRED!! Not in the latest BC. The 9.5 backport PR (#307262) is still open as of 2026-12-18. Re-verify against the next BC.
% * Fix rule runs failing, and sending no notifications at all, when one of the rule's actions references a connector that was deleted. {{kib}} now skips the actions of the deleted connector with a warning and sends the remaining actions [#307022]({{kib-pull}}307022).
% !!DEFERRED!! Not in the latest BC (9.5.9-7ae680ff, built from 9be5973c). The 9.5 backport (#305345) merged after the BC was cut. Re-verify against the next BC.
% * Fix the anomaly detection jobs health rule failing when it checks many jobs, because the list of job IDs was too long for a single {{es}} request [#304645]({{kib-pull}}304645).

% #### {{alerting-v2-system-short}} [kibana-9.5.9-fixes-universal-alerting]
% !!DEFERRED!! Not in the latest BC (9.5.9-7ae680ff, built from 9be5973c). The 9.5 backport (#311919) merged after the BC was cut. Re-verify against the next BC, and uncomment the heading with the bullet.
% * Fix a failed action policy request, such as a create or update that returns a `409` conflict error, invalidating the user-created API key that authenticated it about an hour later [#311734]({{kib-pull}}311734).

% #### Cases [kibana-9.5.9-fixes-cases]
% !!DEFERRED!! Not on the 9.5 branch. #307171 has no 9.5 backport PR as of 2026-12-18. Re-verify against the next BC, and uncomment the heading with the bullet.
% * Fix the "N more activities" button on the **Activity** tab of large cases counting the last page of activities, which is already on screen. For example, a case with 45 activities showed "35 more" instead of "30 more" [#307171]({{kib-pull}}307171).

#### Dashboards and Visualizations [kibana-9.5.9-fixes-dashboards-visualizations]
* Fix {{esql}} time charts in Discover, visualizations, and dashboards hiding a complete bar, usually the last full one, when the time range includes a daylight saving time change [#307735]({{kib-pull}}307735).
% !!DEFERRED!! Not in the latest BC. There is no 9.5 backport PR as of 2026-12-18. Re-verify against the next BC.
% * Fix a flickering scrollbar on table panels in dashboards [#300733]({{kib-pull}}300733).

#### Data ingestion and {{fleet}} [kibana-9.5.9-fixes-data-ingestion-fleet]
* Require the privileges to write the assets that a custom package contains when you upload the package, such as {{kib}} assets, detection rules, AI prompts, {{ml}} modules and models, and ILM policies. After the upgrade, a role that could upload these packages gets a `403` error that lists the missing privileges until you grant them. Installing packages from the package registry, including a self-hosted registry, isn't affected [#310482]({{kib-pull}}310482).
* Limit the write access that each {{fleet}} sub-feature privilege grants through the saved objects API to the saved object types that the privilege manages. For example, a role with only **Agent policies: All** can no longer update {{fleet}} outputs, and a role with only **Settings: All** can no longer update agent policies. Read access doesn't change [#308342]({{kib-pull}}308342).
* Fix {{fleet}} deleting ILM policies that it didn't create for an integration when you uninstall the integration, upgrade it, or retry a failed install. {{fleet}} now deletes an ILM policy only when the policy's `_meta` names the package. Other policies stay in place, and {{kib}} logs a warning that names them [#310990]({{kib-pull}}310990).
* Fix saving an agent policy that uses **All spaces** showing an error next to the success message, because {{fleet}} failed to install the {{kib}} assets of its integrations. {{fleet}} now installs the assets in every space that doesn't have them yet [#310226]({{kib-pull}}310226).
* Fix the agentless policies API returning `enabled: false` for inputs that are enabled, such as `aws-s3` inputs that the integration allows for agentless deployments. As a result, {{fleet}} showed no inputs or outputs for these policies [#310833]({{kib-pull}}310833).
* Fix creating an agent binary download source with an ID that already exists and `is_default: true` removing the default from the current default download source. The request still fails with a `409` conflict error, and the current default stays the default [#310572]({{kib-pull}}310572).
* Fix the rollback action and the agent rollback API rejecting an agent in the **Upgrade monitoring** state. You can now roll back the upgrade during monitoring, as bulk rollback already allowed [#311071]({{kib-pull}}311071).
* Fix the agent actions menu staying open after you close the **Add / remove tags** popover. On the agent list, the menu stayed on top of the **Agent activity** flyout [#310259]({{kib-pull}}310259).
* Use collector wording in the title and description of the JSON flyout that **View collector JSON** opens for an OpAMP collector. The flyout described the data as {{agent}} data [#309941]({{kib-pull}}309941).
% !!DEFERRED!! Not in the latest BC. There is no 9.5 backport PR as of 2026-12-18. Re-verify against the next BC.
% * Fix the agent policy form saving `0` when you enter letters or decimals for the inactivity or unenroll timeout. The form now shows an error [#310466]({{kib-pull}}310466).
% !!DEFERRED!! Not in the latest BC. The 9.5 backport PR (#306739) is still open as of 2026-12-18. Re-verify against the next BC.
% * Fix agents still receiving the old version-specific inputs of an integration policy after you upgrade to a package version without an agent version condition. Later edits to the policy didn't reach those agents [#306187]({{kib-pull}}306187).

#### Data management [kibana-9.5.9-fixes-data-management]
* Fix the node list of **View nodes with the selected attribute** in the ILM policy editor failing to load when the node attribute contains `/`, such as `rack:eu/west/1` [#311141]({{kib-pull}}311141).
% !!DEFERRED!! Not in the latest BC (9.5.9-7ae680ff, built from 9be5973c). The 9.5 backport (#311908) merged after the BC was cut. Re-verify against the next BC.
% * Fix cloning a managed index template or component template in Index Management copying its `managed` and `managed_by` metadata to the clone. Deleting the clone then showed a warning that {{es}} re-creates missing managed templates [#310643]({{kib-pull}}310643).

#### Developer tools [kibana-9.5.9-fixes-developer-tools]
* Fix copying from the Console output panel copying the `"""` blocks that **Triple quotes in output** shows, which aren't valid JSON. Console now copies valid JSON for JSON responses [#310806]({{kib-pull}}310806).
* Fix lines overlapping in the Console editors when you set a large font size [#309149]({{kib-pull}}309149).

#### Discover [kibana-9.5.9-fixes-discover]
* Fix searching saved queries by name in the **Load query** popover ignoring non-ASCII characters. A search for `通信障害` returned every saved query, and a search for `café` also matched `cafe` [#310050]({{kib-pull}}310050).

#### {{product.observability}} solution [kibana-9.5.9-fixes-observability-solution]
For the {{product.observability}} 9.5.9 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

#### {{elastic-sec}} solution [kibana-9.5.9-fixes-security-solution]
For the {{elastic-sec}} 9.5.9 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

#### {{kib}} platform [kibana-9.5.9-fixes-kibana-platform]
* Fix {{kib}} ignoring `server.keepaliveTimeout` for HTTP/1.x clients when `server.protocol` is `http2`. These connections used a shorter default of 5 seconds, which could close idle connections soon after the last response. The setting now applies [#310291]({{kib-pull}}310291).
* Fix keyboard focus leaving the time range selector when you use the keyboard to open a panel, such as **Custom range**. **Tab** then moved focus to the page behind the popover, and **Esc** no longer closed it. Focus now moves into the panel that you open [#307559]({{kib-pull}}307559).
* Fix KQL queries that {{kib}} builds from a value that contains `{` or `}`, such as `Policy{x}`, failing with a syntax error. {{kib}} now escapes curly braces in these values [#311323]({{kib-pull}}311323).

% #### Machine learning and {{infer}} [kibana-9.5.9-fixes-machine-learning-inference]
% !!DEFERRED!! Not in the latest BC. There is no 9.5 backport PR as of 2026-12-18. Re-verify against the next BC, and uncomment the heading with the bullet.
% * Fix tool calling failing with newer OpenAI reasoning models, such as `gpt-5.6*`, `gpt-6-luna*`, and `gpt-6-sol*`, in Agent Builder and Workflows. {{kib}} now sends a reasoning effort of `none` when a request includes function tools [#306548]({{kib-pull}}306548).

#### Workflows [kibana-9.5.9-fixes-workflows]
* Fix the Agent Builder tools that run a workflow, or a single workflow step, running steps that can change data without asking for approval. In chat, the tools now ask first. In an `ai.agent` workflow step, where no one can approve, the agent stops at the request and the step doesn't run. Calls from MCP clients aren't affected [#299856]({{kib-pull}}299856).
* Fix a scheduled workflow running with the API key of an earlier save when two saves of the same workflow overlap, such as when two people save it at about the same time. Each save now replaces the scheduled task with one that uses the API key of that save and matches the saved workflow. {{kib}} skips a scheduled run that finds a different version of the workflow than the one its schedule was saved with, and logs a warning that asks you to save the workflow again [#308893]({{kib-pull}}308893).

## 9.5.8 [kibana-9.5.8-release-notes]

### Features and enhancements [kibana-9.5.8-features-enhancements]

#### Elastic Agent Builder [kibana-9.5.8-features-agent-builder]
* Update the PagerDuty (MCP) connector, available in Agent Builder and Workflows, to support the consolidated `browse_*` and `manage_*` tools that PagerDuty now provides. The connector no longer has its previous read actions. To migrate, refer to [{{kib}} 9.5.8 breaking changes](breaking-changes.md#kibana-9.5.8-breaking-changes) [#306563]({{kib-pull}}306563).

#### Data ingestion and {{fleet}} [kibana-9.5.8-features-data-ingestion-fleet]
* Add support for `secret: true` on package variables of `type: yaml`. {{fleet}} stores their values as secrets instead of as plain text in the package policy [#308415]({{kib-pull}}308415).

#### {{product.observability}} solution [kibana-9.5.8-features-observability-solution]
For the {{product.observability}} 9.5.8 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

#### {{elastic-sec}} solution [kibana-9.5.8-features-security-solution]
For the {{elastic-sec}} 9.5.8 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

### Fixes [kibana-9.5.8-fixes]

#### {{alerting-v1-system-short}} [kibana-9.5.8-fixes-classic-alerting]
* Fix the rule details page staying empty, with only an `Unable to load rule` error, when you don't have permission to view the rule or the rule isn't found. The page now shows that you don't have permission, or that the rule wasn't found [#310246]({{kib-pull}}310246).
* Fix one-time maintenance windows that you create through the API without `recurring` getting a second occurrence one year later, and moving to the `upcoming` status, when you unarchive or cancel them [#309244]({{kib-pull}}309244).
* Fix the `[Elastic Cloud Trial]` prefix missing from the subject of emails that the built-in Elastic email service sends from {{ech}} trial deployments [#307748]({{kib-pull}}307748).
* Fix alert documents staying `active` after no rule run tracks them anymore, such as duplicate documents of the same alert and documents that older {{kib}} versions left active. A rule run now untracks them without sending notifications [#307392]({{kib-pull}}307392).
* Fix report jobs staying in the **Processing** status until they time out when the headless browser exits while it sets up the page. The jobs now fail right away [#304934]({{kib-pull}}304934).
* Fix {{kib}} crashing with an `EPIPE` error when a headless browser that has started exits while {{kib}} is sending it a command [#304934]({{kib-pull}}304934).

#### Cases [kibana-9.5.8-fixes-cases]
* Fix updating a case with `PATCH /api/cases` accepting a case template that belongs to a different solution. The request now fails with a `400` error when the template doesn't exist or belongs to a different solution [#305937]({{kib-pull}}305937).

#### Dashboards and Visualizations [kibana-9.5.8-fixes-dashboards-visualizations]
* Fix ad hoc data views, such as the ones that {{esql}} visualizations create, appearing in the **Data view** list when you add a control [#307355]({{kib-pull}}307355).
* Fix URL drilldown and TSVB markdown templates failing with a `not defined` or `unknown variable` error when they use block parameters, such as `{{#each items as |item|}}`, or `{{this}}` [#306742]({{kib-pull}}306742).
* Fix keyboard focus stopping on the document count badge of each option in an options list control, even though screen readers hide the badge [#294203]({{kib-pull}}294203).

#### Data ingestion and {{fleet}} [kibana-9.5.8-fixes-data-ingestion-fleet]
* Fix agent policies showing `0` unprivileged agents when agents run unprivileged. The FIPS agent count had the same problem [#309624]({{kib-pull}}309624).
* Fix duplicating an agent policy not copying its advanced settings, such as the agent logging level, or its `keep_monitoring_alive` and `required_versions` settings [#309923]({{kib-pull}}309923), [#309936]({{kib-pull}}309936).
* Reject agent policy API requests that set a global data tag with an empty name, with a `400` error [#310062]({{kib-pull}}310062).
* Remove the keys that agent policy `overrides` do not accept, such as the OpenTelemetry collector keys `receivers`, `exporters`, and `service`, from stored agent policies when {{fleet}} sets up after the upgrade. {{fleet}} updates and redeploys only the active agent policies that had these keys [#306439]({{kib-pull}}306439).
* Require the {{fleet}} **Settings: All** privilege, in addition to **Agent policies: All**, to set `outputs`, `fleet`, or `agent.download` overrides on an agent policy through the API. Requests that set these overrides without **Settings: All** now fail with a `403` error, even if the values don't change. Preconfigured agent policies in `kibana.yml` aren't affected [#309087]({{kib-pull}}309087).
* Fix agent policies that use the default {{fleet-server}} host leaving out the host's SSL settings. Agents on these policies never received the host's `agent_certificate_authorities`. A deployed policy gets the settings at its next revision. To apply them now, save the default {{fleet-server}} host again in {{fleet}} **Settings** [#307055]({{kib-pull}}307055).
* Fix agents on an agent policy in a space other than the default space losing the inputs of all their integrations while they still report as healthy. This affected only policies that include an integration version with an agent version condition, such as Azure Billing 1.14.0 [#308577]({{kib-pull}}308577).
* Fix every {{fleet}} setup raising the revision of all agent policies that use a preconfigured {{es}} output after you saved that output in {{fleet}} **Settings** [#306661]({{kib-pull}}306661).
* Hide the remote output health callout when you switch the output type while you edit a saved remote {{es}} output [#310061]({{kib-pull}}310061).
* Fix {{fleet}} hiding and rejecting {{agent}} versions with a patch number of 10 or higher, such as 9.4.10, by treating them as lower than 9.4.2. The upgrade dialog also no longer offers lower patch versions to agents on patch 10 or higher [#308679]({{kib-pull}}308679).
* Fix the **Retry Upgrade** button in the "Upgrade failed" popover on the **Installed integrations** page not starting a new upgrade [#309452]({{kib-pull}}309452).
* Fix copying an integration policy failing with a `400` error when the source policy comes from a duplicated agent policy or from a package that declares {{es}} privileges [#308796]({{kib-pull}}308796).
* Fix the **Category** field on an integration's overview page being empty for packages whose category contains only prerelease packages [#310195]({{kib-pull}}310195).
* Fix the `aarch64` tabs in the {{fleet}} install instructions showing `x86_64` labels in the Chinese, Japanese, French, and German UI [#310319]({{kib-pull}}310319).
* Fix expired diagnostics file requests staying in the "Generating diagnostics file..." state on the agent **Diagnostics** tab when the agent never finished uploading the file. They now count as expired and appear only when you turn on **Show expired file requests** [#309949]({{kib-pull}}309949).
* Show **View collector JSON** instead of **View agent JSON** in the actions menu of an OpAMP collector [#309925]({{kib-pull}}309925).
* Show the input status, such as **Healthy**, instead of **Not available** on the agent details page when an agent reports an empty message for an input [#308466]({{kib-pull}}308466).
* Fix the **Save and deploy changes** dialog for an integration policy showing an empty list of agent policies when you remove every agent policy from an integration policy that agents use. The dialog now names the removed policies [#310060]({{kib-pull}}310060).
* Fix the {{fleet}} package policy API rejecting string array variables, such as log file `paths`, with more than 100 entries when you use the simplified `inputs` object format. The limit is now 1,000 entries [#309667]({{kib-pull}}309667).
* Fix {{fleet}} silently removing an integration's inputs from agents that don't meet the integration's agent version requirement when you create or upgrade an integration policy, or add agent policies to it. {{fleet}} now shows the impact and asks you to acknowledge it before you save, and the API returns a `400` error unless you set `acknowledge_agent_version_incompatibility: true`. Bulk and automatic upgrades skip the affected integration policies [#306729]({{kib-pull}}306729).
* Fix uploading a new version of an installed custom integration package being rejected when a data stream that uses the package's index template was created before the package was installed. The error for a data stream that the package doesn't own now explains why and lists your options [#306214]({{kib-pull}}306214).
* Fix the bulk update of agent tags never completing when the {{es}} request that updates the agents times out. The retry skipped the agents that the timed-out request had already updated [#306382]({{kib-pull}}306382).
* Log a warning when package policies fail to upgrade during an integration install or a custom integration update. Before, the install finished with no message [#307056]({{kib-pull}}307056).
* Return a `400` error when a {{fleet}} agent list request sorts by a field that {{fleet}} doesn't support for agents, or when an agent report request exports or sorts on one. Queries that name an unsupported field or use a wildcard in a field name, such as `host*:value`, also return a `400` error on every path that lists agents. Sorting and searching on supported agent fields, wildcard values, and free-text searches work as before [#304105]({{kib-pull}}304105).
* Limit free-text search in {{fleet}} agent queries to supported agent fields. A search term with no field name, such as `my-host` or `web-*`, no longer matches fields outside the agent mappings, such as `upgrade_details.metadata.reason`. Searches that name a field, and free-text searches on supported fields, return the same results as before [#307032]({{kib-pull}}307032).

#### Data management [kibana-9.5.8-fixes-data-management]
* Fix the Ingest Pipelines processor form crashing when the `if` condition of a processor is a script object. The form now shows the script `source` and keeps `lang` and `params` when you save [#307660]({{kib-pull}}307660).

#### Developer tools [kibana-9.5.8-fixes-developer-tools]
* Fix Console suggesting the names of other properties as values when a comment is followed by an indented line in a request body [#303070]({{kib-pull}}303070).

#### Discover [kibana-9.5.8-fixes-discover]
* Stop Discover from reloading the full field list of a data view after every search when a field has conflicting types across indices [#306760]({{kib-pull}}306760).

#### {{product.observability}} solution [kibana-9.5.8-fixes-observability-solution]
For the {{product.observability}} 9.5.8 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

#### {{elastic-sec}} solution [kibana-9.5.8-fixes-security-solution]
For the {{elastic-sec}} 9.5.8 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

#### {{kib}} platform [kibana-9.5.8-fixes-kibana-platform]
* Fix role saves failing when an index privilege entry has more than 100 index names. Role arrays, such as index names, remote index names, and `run_as` users, now accept up to 1,000 entries [#306413]({{kib-pull}}306413).
* Fix reindexing indices with large documents, such as `.ml-state-*`, failing in Upgrade Assistant with circuit breaker or memory errors. Upgrade Assistant now lowers the batch size based on the average document size [#306853]({{kib-pull}}306853).
* Fix Upgrade Assistant treating a reindex as complete when {{es}} ends the `_reindex` task with a top-level error, such as a circuit breaker exception. Upgrade Assistant could then switch aliases to an empty index and delete the original index. The reindex now fails and keeps the original index [#306850]({{kib-pull}}306850).

#### Machine learning and {{infer}} [kibana-9.5.8-fixes-machine-learning-inference]
* Fix Google Vertex AI rejecting requests with a `400` error when a tool or structured-output schema defines a string `const` value without a `type` [#307062]({{kib-pull}}307062).
* Fix the index data visualizer showing an approximate document count, instead of the exact count, for some data sets of fewer than 100,000 documents [#301594]({{kib-pull}}301594).

#### Workflows [kibana-9.5.8-fixes-workflows]
* Fix the **Workflows** editor flagging valid Liquid map lookups with a variable key, such as `{{ inputs.payload.rules[ep.rule_id].name }}`, as invalid [#289418]({{kib-pull}}289418).
* Fix a connector step running a connector whose type doesn't match the step `type`, such as a `slack` step that runs a Server log connector. The step now fails with an error that names both types. When `connector-id` is a name that several connectors share, the step uses the connector whose type matches [#309165]({{kib-pull}}309165).

## 9.5.7 [kibana-9.5.7-release-notes]

### Fixes [kibana-9.5.7-fixes]

**Elastic Agent Builder**:
* Fix Agent Builder running tools with empty arguments when a model provider, such as Amazon Bedrock, returns several tool calls in one response [#301775]({{kib-pull}}301775).
* Fix the Agent Builder anomaly detection jobs tool failing with `Insufficient privileges to access feature` for every user, including superusers, when an agent runs it in an `ai.agent` workflow step or in Agent Builder chat [#301983]({{kib-pull}}301983).

**Alerting and cases**:
* Fix bulk untracking of alerts also untracking alerts for rule types you aren't authorized for [#304048]({{kib-pull}}304048).
* Fix repeated connection failures to an unreachable MCP server exhausting {{kib}} memory. The MCP connector now stops retrying for a cooling period [#303996]({{kib-pull}}303996).
* Fix the MCP connector keeping connections to an unreachable MCP server open after each request [#303987]({{kib-pull}}303987).
* Fix rules that you created with your own API key failing with an `api key has been invalidated` error after a workflow edits them [#300667]({{kib-pull}}300667).
* Fix the rules list failing to load when one or more rules can't be loaded correctly. The list now leaves those rules out and shows a warning [#300110]({{kib-pull}}300110).
* Fix IBM Resilient additional fields on case templates showing the connector's default value instead of the value you saved [#303132]({{kib-pull}}303132).
* Fix searching cases by comment text, alert ID, or event ID returning no cases [#304470]({{kib-pull}}304470).
* Fix closing a case that reached the limit of 10,000 user actions [#301378]({{kib-pull}}301378).

**Dashboards and Visualizations**:
* Fix {{esql}} metric visualization background trendlines failing when `EVAL` copies or overwrites the time-bucket column [#299104]({{kib-pull}}299104).
* Fix the Visualizations API applying the `collapse_by` setting of a pie, treemap, mosaic, or waffle chart group to a different group [#304907]({{kib-pull}}304907).
* Fix dashboards with Lens charts that you create through the API showing unsaved changes when you open them [#304886]({{kib-pull}}304886).

**Data ingestion and {{fleet}}**:
* Fix the collectors of deleted managed integrations appearing in the {{fleet}} **Agents** list even when you hide managed integration resources [#304146]({{kib-pull}}304146).
* Fix the **Add Elastic Agent to your hosts** button in the dialog that opens after you add an integration not opening the **Add agent** flyout [#303762]({{kib-pull}}303762).
* Return a `400` error when the `id` in the body of `PUT /api/fleet/agent_policies/{agentPolicyId}` differs from the ID in the path [#303513]({{kib-pull}}303513).
* Fix agent policies failing to apply when an integration policy ID contains characters that {{es}} rejects in role descriptor names, such as IDs generated for Synthetics project monitors [#303384]({{kib-pull}}303384).
* Fix editing an integration from the **Installed integrations** page showing the add title and instructions. It now shows the edit title, description, and agent policy [#303069]({{kib-pull}}303069).
* Fix copying an integration policy dropping the integration's condition [#303053]({{kib-pull}}303053).
* Fix an invalid dataset name disabling the save button of an integration policy without showing its validation error [#303036]({{kib-pull}}303036).
* Fix automatic unenrollments of inactive agents showing as **Unenrolling** and **unenrolled** in the agent activity. They now show as **Automatic unenrolling** and **automatically unenrolled** [#302879]({{kib-pull}}302879).
* Reject integration policy input and stream IDs that contain path-traversal sequences, such as `../`, with a `400` error [#302459]({{kib-pull}}302459).
* Reject {{fleet}} API requests that upgrade an integration or an integration policy across breaking changes with a `400` error, unless the request sets `acknowledge_breaking_changes: true` [#301973]({{kib-pull}}301973).
* Require the **Integrations** read privilege for the full agent policy APIs, and disable **View policy**, **View agent policy**, and the **Run standalone** option when you can't read integration policies [#301951]({{kib-pull}}301951).
* Fix updating an output or a {{fleet-server}} host through the API deleting stored secrets, such as an output's `ssl.key` or a Kafka password, when the request omits them or sends them as plain text. {{fleet}} now keeps the secrets that a request omits and stores plain-text values as secrets [#299235]({{kib-pull}}299235).
* Fix the {{es}} output on a {{fleet-server}} agent policy being replaced when the {{fleet-server}} host has SSL settings [#301068]({{kib-pull}}301068).
* Fix integration upgrades failing with a `400` error from a proxy in front of {{es}} when the data stream namespace contains non-ASCII characters [#301496]({{kib-pull}}301496).
* Fix {{fleet-server}} ignoring the certificate authorities that you set with the `ssl.certificate_authorities` key in an output's **Advanced YAML configuration** when the output uses a proxy that has a certificate authority and the {{fleet-server}} host has {{es}} SSL settings. {{fleet}} now combines them with the proxy's certificate authority [#301626]({{kib-pull}}301626).
* Fix the **Error patterns** panel on the OpenTelemetry collector details page loading indefinitely when its request fails [#301922]({{kib-pull}}301922).
* Fix the {{fleet}} API rejecting string variable values longer than 10,000 characters when you create or update an integration policy in the simplified format, for example large SQL queries that you send with Terraform [#304514]({{kib-pull}}304514).
* Reject OpenTelemetry collector settings, such as `receivers`, `exporters`, and `service`, in agent policy `overrides` with a `400` error. Agent policies that already store these keys, including preconfigured policies in `xpack.fleet.agentPolicies` in `kibana.yml`, still load, and {{fleet}} ignores the keys the next time it builds the policy that agents receive [#305925]({{kib-pull}}305925).
* Fix {{fleet}} not reporting agents assigned to a version-specific agent policy as inactive once they stop checking in. This broke inactivity-based unenrollment and the inactive agent filter and counts for those agents [#303898]({{kib-pull}}303898).

**Data management**:
* Fix the component template wizard adding a data lifecycle when no lifecycle phase is configured, which made {{es}} reject index templates without a data stream that use the component template [#304426]({{kib-pull}}304426).
* Fix `400` errors when you create or fetch {{data-sources}} with `allowNoIndex: true` whose title targets a remote cluster that doesn't exist. The create request returned the error even though {{kib}} saved the data view [#299790]({{kib-pull}}299790).

**Discover**:
* Fix the **Surrounding documents** and **Single document** views failing with "No matching data view" for default ad hoc data views such as **All logs**, for example after you change the theme and reload the page [#304432]({{kib-pull}}304432).
* Fix SQL and EQL async searches sending too many requests to check for results when {{kib}} is accessed over HTTP/2 [#302641]({{kib-pull}}302641).
* Fix {{esql}} controls that you add while editing a Discover session panel from the library not appearing on the dashboard after you select **Save and return** [#301047]({{kib-pull}}301047).
* Fix the Metrics charts in Discover failing with an `Unknown column` error when an {{esql}} `TS` query filters on a metadata field such as `_ignored` [#302705]({{kib-pull}}302705).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.7 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.7 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix saving your user profile settings failing with a `400` error when your display language isn't enabled for the deployment [#302172]({{kib-pull}}302172).
* Fix `bin/kibana-plugin install` finishing before the last file in the plugin archive is fully written, which could leave the installed plugin directory with that file missing or empty [#301845]({{kib-pull}}301845).

**Machine learning and {{infer}}**:
* Fix AI features failing with Claude models that reject forced tool use, such as Claude Sonnet 5.5 and Opus 5.5. {{kib}} now sends `tool_choice: auto` to these models, so the model decides whether to call a tool [#301398]({{kib-pull}}301398).
* Fix {{kib}} logging an unhandled error when it can't read the anonymization settings for an AI request [#304251]({{kib-pull}}304251).

**Workflows**:
* Fix workflows that the AI agent generates writing `{{ now }}` as unformatted text in {{es}} documents, which {{es}} mapped as `text` instead of `date`. The generator now uses `{{ now | date_to_xmlschema }}` [#291211]({{kib-pull}}291211).
* Fix the email step showing a broken-image placeholder instead of its icon in the actions menu and the workflow list [#287419]({{kib-pull}}287419).
* Fix the `generate_workflow` tool timing out when it edits large workflows, and fix edits to steps nested in `if` or `foreach` steps failing [#299949]({{kib-pull}}299949).

## 9.5.6 [kibana-9.5.6-release-notes]

:::{important}
The 9.5.6 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.5.6-features-enhancements]

**Elastic Agent Builder**:
* Add options to include frozen tier data in Agent Builder tools. Frozen tier data stays excluded unless you opt in [#297481]({{kib-pull}}297481), [#299437]({{kib-pull}}299437).

**Data ingestion and {{fleet}}**:
* Sort agent policies alphabetically in the **Assign new policy to agent** modal [#296067]({{kib-pull}}296067).

**{{es}} solution**:
* Clarify in the Salesforce connector's document-level security tooltip that access applies per object type, not per record [#297728]({{kib-pull}}297728).

**{{kib}} platform**:
* Add the `i18n.detectBrowserLocale` setting. Set it to `false` to stop {{kib}} from choosing the interface language from the browser's language preferences, while still letting you pick your own language [#295756]({{kib-pull}}295756).

### Fixes [kibana-9.5.6-fixes]

**Elastic Agent Builder**:
* Fix Agent Builder agents refusing to run {{esql}} queries with `execute_esql` when the queries don't come from `generate_esql`, such as queries written in custom instructions or skills [#300045]({{kib-pull}}300045).
* Fix {{esql}} queries in Agent Builder failing on clusters that lack the remote cluster privilege, even when no remote clusters are requested [#295560]({{kib-pull}}295560).
* Fix the Agent Builder natural language search tool querying indices that aren't allowed to the tool. The tool now returns an error when no allowed indices are available [#295885]({{kib-pull}}295885).
* Fix bulk import not letting you select MCP tools that have no description [#300886]({{kib-pull}}300886).

**Alerting and cases**:
* Fix rules creating duplicate alerts, and leaving the original alerts active, when a rule run stops before it saves its state [#293521]({{kib-pull}}293521).
* Fix rules and background tasks silently stopping for several minutes when a concurrent update prevents their completed run from being recorded [#295415]({{kib-pull}}295415).
* Fix recurring tasks with rrule schedules running the same occurrence twice, or getting stuck after a timeout [#297486]({{kib-pull}}297486).

**Dashboards and Visualizations**:
* Fix the dashboard top menu and **Edit** button not appearing in embedded dashboards when `show-top-menu=true` is set [#299599]({{kib-pull}}299599).
* Fix Lens metric panels failing to render when filters return no results and dynamic coloring uses a maximum dimension [#297429]({{kib-pull}}297429).
* Fix an invalid-column error when you add a **Maximum value** dimension to an {{esql}} metric visualization in Lens [#296545]({{kib-pull}}296545).
* Fix Lens {{esql}} metric background trendlines failing for queries with multiple piped `STATS` commands [#294577]({{kib-pull}}294577).
* Fix Lens {{esql}} metric background trendlines failing when the time field is renamed before aggregation [#297591]({{kib-pull}}297591).
* Fix Lens as code `range` columns dropping open bounds, including ranges with no lower bound, no upper bound, or neither [#300099]({{kib-pull}}300099).
* Fix Lens as code terms columns ranked by a custom `last_value` metric losing the sort field in the API round trip. The API now accepts an optional `time_field` on the custom rank-by [#292378]({{kib-pull}}292378).
* Fix the dashboard API dropping {{esql}} Lens panels whose color mapping assigns colors to `boolean`, `null`, multi-value, or open-ended range values [#298850]({{kib-pull}}298850).
* Fix the **Save and return** button appearing instead of **Save** when you create a visualization [#296261]({{kib-pull}}296261).

**Data ingestion and {{fleet}}**:
* Fix an agent policy showing an outdated minimum {{agent}} version after you upgrade several integration policies at once [#294439]({{kib-pull}}294439).
* Fix integration policy edits not reaching {{agent}} for packages that declare their {{agent}} version requirement in the package manifest [#296354]({{kib-pull}}296354).
* Fix agents enrolled by an older {{fleet-server}} being left on a deleted version-specific agent policy [#295107]({{kib-pull}}295107).
* Fix automatic integration policy upgrades redeploying the agent policy once for each integration policy, which slowed upgrades and could make them time out when the Elastic Package Registry is unreachable [#294411]({{kib-pull}}294411).
* Fix integrations whose default deployment option is **Elastic Managed Integration** saving an agent-based policy when they also have a cloud connector option [#299039]({{kib-pull}}299039).
* Fix deleting an agent policy silently leaving its ID in shared integration policies. The delete now fails with an error that explains the cause [#300189]({{kib-pull}}300189).
* Fix {{fleet}} bulk agent action APIs not validating the `agents` input consistently. Invalid input now returns a `400` error instead of running the action [#299837]({{kib-pull}}299837).
* Fix the managed integration enrollment flyout not showing component health details, and the **Details** action being unavailable for managed integration policies [#294970]({{kib-pull}}294970).
* Fix the **Agent policies** page taking tens of seconds, or failing with an `HTTP 500` error, when agent policies contain thousands of integration policies [#297979]({{kib-pull}}297979).
* Fix agent policies for managed integrations appearing in agent policy searches and filters when **Show agentless agents and policies in {{fleet}}** is turned off [#296087]({{kib-pull}}296087).
* Fix {{fleet}} rejecting integration policies whose `data_stream.dataset` uses an agent variable placeholder such as `${env.NAME}` [#295496]({{kib-pull}}295496).
* Fix {{fleet}} running {{es}} transforms from uploaded integration packages with {{kib}}'s internal system identity. Transforms in uploaded packages now run as the user who installed the package [#297771]({{kib-pull}}297771).
* Fix scheduled unenrollment not deactivating inactive agents that have a stale `unenrolled_at` value [#300148]({{kib-pull}}300148).
* Fix {{fleet}} setup tripping the {{es}} request circuit breaker on deployments with large agent policy documents [#300777]({{kib-pull}}300777).
* Fix {{fleet}} hanging when the Elastic product versions API stops responding. The lookup of available {{agent}} versions now honors its timeout and falls back to the versions bundled with {{kib}} [#292736]({{kib-pull}}292736).
* Fix installed integration icons rendering as black shapes [#293176]({{kib-pull}}293176).

**Data management**:
* Fix the runtime field editor ignoring **Save** when you edit a field's script while the preview is still updating [#294753]({{kib-pull}}294753).
* Fix the runtime field editor discarding the script when you change the field type to or from `composite` [#299025]({{kib-pull}}299025).
* Fix the runtime field preview not showing a field's custom label, and the preview row disappearing while documents load [#299810]({{kib-pull}}299810).
* Fix saved object labels showing "index patterns" instead of "data views" when you copy a dashboard that references data views in another space [#297621]({{kib-pull}}297621).

**Discover**:
* Fix Discover showing an invalid time range from the URL instead of falling back to the default time range [#290358]({{kib-pull}}290358).
* Fix field type icons staying stale in the field list when you recreate an index with a different mapping type for an existing field [#301198]({{kib-pull}}301198).
* Fix the histogram **Breakdown by** button showing a breakdown field that can't be used for the chart [#298832]({{kib-pull}}298832).
* Fix the sparkline filling the whole popover when you view patterns in ungrouped mode in Discover [#295734]({{kib-pull}}295734).
* Fix renaming a background search, or extending a search session's expiration, being reverted when the session status updates at the same time [#296401]({{kib-pull}}296401).
* Fix Discover session panels on dashboards getting stuck in inline editing mode when the search returns an error [#289918]({{kib-pull}}289918).
* Fix the **Url** field formatter adding an extra `/app` segment to relative URLs that start with a slash when {{kib}} runs behind a base path or in a custom space [#299116]({{kib-pull}}299116).

**{{es}} solution**:
* Fix content connector indexes created from {{kib}} failing to ingest documents with large numeric IDs by mapping the document `id` field as `keyword` [#297711]({{kib-pull}}297711).
* Fix the **Connectors** page rejecting long connector configuration values, such as SSL certificate chains [#297832]({{kib-pull}}297832).
* Fix the **Rule ID**, **Metadata field**, and **Values** tooltips on the query rules **Create rule** page not being announced by screen readers in Chrome with VoiceOver [#295021]({{kib-pull}}295021).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.6 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.6 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix tag filters in listing pages, such as the dashboards list, returning no results when a tag name contains an ampersand (`&`) [#297231]({{kib-pull}}297231).
* Fix the date range picker applying calendar selections in the browser time zone instead of the time zone set in `dateFormat:tz`, and ignoring the first day of the week set in `dateFormat:dow` [#299851]({{kib-pull}}299851).
* Fix Permissions-Policy violation reports reaching the configured reporting endpoint only for the last directive. Reports for every directive now reach it [#299786]({{kib-pull}}299786).
* Fix the Analytics overview page showing the **Ingest your data** section when you can't add data or upload files [#297717]({{kib-pull}}297717).
* Fix paging through the API keys list showing the same API key on more than one page, or leaving a key out [#296117]({{kib-pull}}296117).
* Fix {{kib}}'s OpenTelemetry process resource exposing command-line arguments. {{kib}} now records the number of arguments instead [#295796]({{kib-pull}}295796).

**Machine learning and {{infer}}**:
* Fix the data frame analytics audit messages API returning messages for jobs that don't exist in the current {{kib}} space [#297821]({{kib-pull}}297821).
* Fix the {{esql}} field statistics table being left empty when you change the query or time range while statistics are still loading [#298642]({{kib-pull}}298642).
* Fix legacy AI connectors failing the default LLM check when their underlying {{infer}} endpoint matches the requested LLM [#293855]({{kib-pull}}293855).
* Fix tool calls failing on Gemini when a tool's input schema reuses a shared sub-schema [#295880]({{kib-pull}}295880).
* Fix tool schemas sent through the Gemini connector being rejected by Google Vertex AI [#300040]({{kib-pull}}300040).

**Workflows**:
* Fix workflow manual trigger inputs ignoring falsy default values, such as `false` or `0` [#299064]({{kib-pull}}299064).

## 9.5.5 [kibana-9.5.5-release-notes]

:::{important}
The 9.5.5 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/t/kibana-9-4-8-9-5-5-security-update-esa-2026-193/390866) for more details.
:::

### Features and enhancements [kibana-9.5.5-features-enhancements]

**Elastic Agent Builder**:
* Enable agents to find case templates by name, so you can ask an agent to create a case from a template without knowing its ID. If the name matches more than one template, the agent asks you which one to use [#287744]({{kib-pull}}287744).

### Fixes [kibana-9.5.5-fixes]

**Elastic Agent Builder**:
* Fix Agent Builder tools hanging or timing out on data streams that span the frozen tier. Tools now skip frozen tier indices [#292349]({{kib-pull}}292349).
* Fix Agent Builder tracing applying the default space's GenAI privacy settings in every space. Each conversation now uses the privacy settings of its own space [#290750]({{kib-pull}}290750).
* Add the case template ID and version fields to the Agent Builder `cases-analytics` skill so agents can filter and group cases by template [#291716]({{kib-pull}}291716).
* Fix agents being unable to update template fields on a case. The `cases-management` skill now describes how to set them [#287638]({{kib-pull}}287638).

**Alerting and cases**:
* Fix forced rule runs and schedule changes being silently dropped when you request them while the rule is finishing a run [#293492]({{kib-pull}}293492).
* Fix Agent Builder rules failing after about an hour because they kept the agent's temporary API key [#291318]({{kib-pull}}291318).
* Fix bulk alert tag updates also changing matching alerts in other {{kib}} spaces [#285874]({{kib-pull}}285874).
* Fix Jira Service Management and Opsgenie connector actions failing when the rendered alert message exceeds 130 characters. The connectors now truncate the message instead [#291698]({{kib-pull}}291698).
* Fix the email connector HTTP test sending caller-supplied subject and message content. The test now sends fixed content [#288664]({{kib-pull}}288664).
* Fix the **Auto-push case to connected external system** option missing from the Cases rule action when case templates are enabled [#292187]({{kib-pull}}292187).
* Fix the **Create case** button in the **Add to case** selector being available to users who can't create cases [#292761]({{kib-pull}}292761).

**Dashboards and Visualizations**:
* Increase the TinyMath expression length limit so longer visualization formulas don't fail [#290314]({{kib-pull}}290314).
* Fix **Go to URL** drilldowns leaving Mustache tokens such as `event.values.[0]` unreplaced in the drilldown name [#290363]({{kib-pull}}290363).
* Fix {{esql}} metric chart background trendlines failing for queries that use `FORK` [#287819]({{kib-pull}}287819).
* Fix new **Last value** columns being exported with **Show array values** turned on even when the option is off, which caused {{es}} errors when you imported them [#292864]({{kib-pull}}292864).
* Fix filter pills showing **filter value is invalid or incomplete** when the filter value is an empty string [#290383]({{kib-pull}}290383).
* Fix clicking the unsaved changes indicator on the dashboard save button opening two save dialogs [#293087]({{kib-pull}}293087).

**Data ingestion and {{fleet}}**:
* Fix deleting a managed integration policy leaving the agent listed as active [#290181]({{kib-pull}}290181).
* Fix agents for Elastic managed integrations enrolled in other {{kib}} spaces appearing in the {{fleet}} **Agents** list [#293142]({{kib-pull}}293142).
* Fix version-specific agent policy assignment failing repeatedly for agent policies in non-default {{kib}} spaces [#293010]({{kib-pull}}293010).
* Fix the {{fleet}} output edit flyout freezing or showing no counts when thousands of agent policies use the output [#291972]({{kib-pull}}291972).
* Fix {{agent}} upgrade and agent policy requests hanging for up to two minutes and failing with a reset connection when {{kib}} can't retrieve the list of available {{agent}} versions [#292788]({{kib-pull}}292788).
* Fix integration upgrades failing when you add a custom analyzer or normalizer to a `@custom` component template after the write index is created. {{fleet}} now rolls over the data stream instead [#291813]({{kib-pull}}291813).
* Fix {{fleet}} installing only the first trained model when an integration package includes several [#290145]({{kib-pull}}290145).
* Fix `ambiguous_conflict` errors on dashboard assets when you install an integration in multiple {{kib}} spaces [#291648]({{kib-pull}}291648).
* Fix integration policy upgrades and edits failing when a package policy condition is stored as a boolean [#290497]({{kib-pull}}290497).
* Fix {{fleet}} showing an error when you delete an OpenTelemetry input integration policy that shares a dataset with another policy [#291679]({{kib-pull}}291679).
* Fix the **Edit pipeline** button in the ingest pipeline details flyout moving off-screen when a processor contains a long value [#291000]({{kib-pull}}291000).

**Data management**:
* Fix Index Management moving component templates listed in `ignore_missing_component_templates` to the end of `composed_of` when you edit or clone an index template [#290171]({{kib-pull}}290171).
* Fix Index Management showing **Standard** as the index mode of time series data streams instead of the mode {{es}} reports [#290169]({{kib-pull}}290169).
* Fix the document trends chart and its URL getting out of sync on the data set quality details page when you select a quality card while the page loads [#291004]({{kib-pull}}291004).

**Developer tools**:
* Fix Console reporting {{es}} request timeouts as connection failures. Console now explains that the request might still be running and suggests checking its status before you retry [#289481]({{kib-pull}}289481).

**Discover**:
* Fix Discover {{esql}} breakdowns failing when a second `STATS` groups by an aggregate from the first `STATS` [#290259]({{kib-pull}}290259).

**{{es}} solution**:
* Add an **Expand site group members** toggle to SharePoint Online connectors for compact document-level security [#288070]({{kib-pull}}288070).
* Add a **Sync all mail folders** option to the Outlook connector [#291396]({{kib-pull}}291396).
* Add an **Index full raw email (including headers)** option to the Gmail and Outlook connectors, which by default index only the message body and minimal headers [#291419]({{kib-pull}}291419).
* Fix deleted content connectors remaining in the connectors list [#290859]({{kib-pull}}290859).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.5 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.5 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Hide the **Activate user** action on deactivated users when you have read-only access [#289801]({{kib-pull}}289801).
* Fix a failed audit log write after startup crashing {{kib}}. {{kib}} now reports a degraded state and turns the audit logger off instead [#287360]({{kib-pull}}287360).
* Fix {{kib}} shutting down when the product documentation installer downloads a corrupt or incomplete artifact [#291142]({{kib-pull}}291142).
* Fix PDF and PNG reports using too much memory and failing on memory-constrained instances when you generate them from a wide browser window [#289062]({{kib-pull}}289062).
* Fix duplicate user profile activations when {{kib}} renders a page for a request that uses basic authentication, which logged `version_conflict_engine_exception` errors [#291066]({{kib-pull}}291066).

**Machine learning and {{infer}}**:
* Fix streaming {{infer}} requests returning no content when `elasticsearch.compression` is enabled, which made Agent Builder report an empty response [#290381]({{kib-pull}}290381).
* Fix LLM feature settings listing every connector when you lack inference privileges, instead of only the allowed connectors [#290457]({{kib-pull}}290457).
* Fix LLM resolution failing when you lack the Actions privilege and an {{infer}} endpoint is configured in model settings [#290533]({{kib-pull}}290533).
* Add support for list fields, such as OAuth2 scopes for OpenAI and Azure OpenAI, when you create an {{infer}} endpoint [#290352]({{kib-pull}}290352).
* Fix the anomaly detection bucket span estimation API accepting an unlimited number of detectors, which could exhaust {{kib}} server resources [#291203]({{kib-pull}}291203).
* Fix the field statistics flyout in the anomaly detection job wizard closing on its own while the wizard validates the job [#292297]({{kib-pull}}292297).

**Workflows**:
* Fix the `elasticsearch.indices.exists` workflow step crashing the workflow or returning an output you can't use in conditions [#289580]({{kib-pull}}289580).

## 9.5.4 [kibana-9.5.4-release-notes]

:::{important}
The 9.5.4 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/t/kibana-8-19-22-9-4-7-9-5-4-security-update-esa-2026-187/390860) for more details.
:::

### Fixes [kibana-9.5.4-fixes]

**Elastic Agent Builder**:
* Fix MCP tools dropping extra arguments that the schema allows through `additionalProperties` before execution [#287815]({{kib-pull}}287815).

**Alerting and cases**:
* Relabel the top-level **Alerting** privilege as **Alerting V2** in the Roles UI and mark it experimental [#288163]({{kib-pull}}288163).
* Fix the **Tracking containment** rule editor breaking when you select a data view [#289778]({{kib-pull}}289778).
* Fix **Sync alerts** and **Extract observables** not applying when you change a case template from the sidebar [#288636]({{kib-pull}}288636).
* Fix Alerting V2 rules from not saving when you remove all rule tags [#288962]({{kib-pull}}288962).

**Dashboards and Visualizations**:
* Fix the **Update filter** button being unreachable when the filter editor is taller than the screen [#289163]({{kib-pull}}289163).
* Fix sibling dashboard panels not dimming during inline editing on dashboards that have no controls [#288939]({{kib-pull}}288939).
* Fix {{esql}} visualizations dropping field variable controls (`??field`) after you save them through the Visualizations API [#288785]({{kib-pull}}288785).
* Fix Options list filters stopping after you delete a collapsible dashboard section [#287923]({{kib-pull}}287923).

**Data ingestion and {{fleet}}**:
* Fix {{fleet}} blocking a package policy save when every enrolled agent is incompatible with the package version, including agents that report a pre-release version. {{fleet}} shows a warning instead of blocking the save [#289596]({{kib-pull}}289596).
* Fix managed integrations appearing in the {{fleet}} **Agents** list when they use a version-specific policy [#289394]({{kib-pull}}289394).
* Fix package policy space assignments becoming stale after you move an agent policy to another {{kib}} space [#288966]({{kib-pull}}288966).
* Fix Elastic Defend metadata transforms accumulating as duplicates in {{es}} across stack upgrades [#288379]({{kib-pull}}288379) [#288902]({{kib-pull}}288902).
* Fix comment-only values in {{fleet}} agent policy advanced YAML settings leaving agents stuck on an outdated policy [#288430]({{kib-pull}}288430).

**Data management**:
* Fix classic streams leaving a stale {{es}} data stream mappings override after you remove all field overrides [#288788]({{kib-pull}}288788).

**Developer tools**:
* Fix Console treating request-like lines inside an unterminated triple-quoted string as standalone requests [#287547]({{kib-pull}}287547).

**Discover**:
* Cancel in-progress async searches in Discover and on dashboards when you navigate away in the browser, so {{es}} does not keep running them [#287949]({{kib-pull}}287949).
* Fix custom time-range presets from the **Time filter quick ranges** advanced setting showing raw time values instead of their labels, and add a **(rounded)** suffix to rounded relative ranges [#289066]({{kib-pull}}289066).

**{{es}} solution**:
* Add an **Expand role members** toggle to {{sn}} connectors for compact document-level security [#288071]({{kib-pull}}288071).
* Fix Query Rules document preview failing when the document ID contains slashes [#287214]({{kib-pull}}287214).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.4 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.4 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix unexpected logouts after an access token is refreshed during a search or dashboard refresh [#286038]({{kib-pull}}286038).
* Fix user profile rows using the wrong height in user pickers [#288451]({{kib-pull}}288451).

**Machine learning and {{infer}}**:
* Fix Anomaly Explorer hanging when you add a geo job chart to a case [#289363]({{kib-pull}}289363).

## 9.5.3 [kibana-9.5.3-release-notes]

### Features and enhancements [kibana-9.5.3-features-enhancements]

**Alerting and cases**:
* Warn in the field library and template editors when a required case field has no default value, because automated case creation can't fill it in, and show a field's name and type as permanent as soon as you create it [#285453]({{kib-pull}}285453).
* Enforce required global fields on API and workflow case creation when case templates are enabled, and accept `extended_fields` on the public and workflow case create and update APIs [#283350]({{kib-pull}}283350).

**Developer tools**:
* Raise the Dev Tools Console **Copy to curl** limit so a request-body string of up to `100000` characters copies successfully [#287526]({{kib-pull}}287526).

### Fixes [kibana-9.5.3-fixes]

**Elastic Agent Builder**:
* Fix the research agent re-asking clarifying questions you already answered in the same round [#284800]({{kib-pull}}284800).
* Fix disabled pre-execution workflows disappearing from Agent Builder settings so you cannot remove them. A disabled workflow stays visible and is labeled **(disabled)** [#286826]({{kib-pull}}286826).

**Alerting and cases**:
* Fix legacy custom fields and their v2 field-definition counterparts falling out of sync, by linking each legacy field to its definition and keeping both representations equal on every write [#282772]({{kib-pull}}282772).
* Fix cases created from a case template by a rule action not inheriting the template's external connector, **Sync alerts** and **Extract observables** settings, and assignees [#284854]({{kib-pull}}284854).
* Fix matching fields missing from Cases Activity search results [#284940]({{kib-pull}}284940).
* Fix case attachment UI issues, including delete controls on saved-object attachments and the more-actions menu for read-only access [#285456]({{kib-pull}}285456).
* Fix saved Lens visualizations missing from case attachments, and add helper text in the markdown editor for inline Timeline and Lens references [#286164]({{kib-pull}}286164).
* Fix creating a case from a workflow, a case template, or {{ml}} so **Sync alerts** is not turned on unless that solution enables it [#286670]({{kib-pull}}286670).
* Fix the **Additional fields** editor on the {{sn-itsm}}, {{sn-sir}}, and Jira connectors rejecting Mustache context variables as invalid JSON [#286578]({{kib-pull}}286578).
* Fix required-on-close validation skipping global fields that a template includes by `$ref` [#287306]({{kib-pull}}287306).
* Fix a template `$ref` global field ignoring its hide-on-value condition when the controlling field is in another section [#287308]({{kib-pull}}287308).
* Fix global field column selections not syncing between the Cases list and table views [#287327]({{kib-pull}}287327).
* Fix the Cases list keeping the previous page after you change filters [#287945]({{kib-pull}}287945).
* Fix custom threshold **no data** alerts firing for groups that belong to a different custom threshold rule [#287151]({{kib-pull}}287151).
* Fix custom threshold **Rate** aggregations not firing when a counter increases from 0 to a positive value [#283973]({{kib-pull}}283973).
* Fix experimental alerting system `.rule-events` and `.alert-actions` data streams requesting a replica on single-node clusters, which left those shards unassigned [#287544]({{kib-pull}}287544).
* Fix alerting resource installation using unbounded concurrency, which could exhaust {{kib}} heap when many contexts and namespaces install at once [#287643]({{kib-pull}}287643).

**Dashboards and Visualizations**:
* Fix by-reference visualization panels disappearing from dashboards when the panel's `savedObjectRef` reference is missing [#285476]({{kib-pull}}285476).
* Fix metric chart background trendlines failing for {{esql}} time-series queries that use `TBUCKET(...)` [#284839]({{kib-pull}}284839).
* Fix the Maps timeslider close button registering clicks only on the top quarter of the control [#287441]({{kib-pull}}287441).
* Fix Canvas functions API creating data tables with more than 50 columns per row [#287935]({{kib-pull}}287935).

**Data ingestion and {{fleet}}**:
* Fix package policy inputs for newer agent versions not being backfilled after a {{kib}} minor upgrade [#284710]({{kib-pull}}284710).
* Avoid querying {{es}} for integration sync when no cross-cluster replication follower index exists [#285526]({{kib-pull}}285526).
* Fix space awareness on Fleet agent tag, upload, file, and unenroll API handlers [#284936]({{kib-pull}}284936).
* Fix Fleet wrapping a Kafka **Dynamic topic** multi-field format string such as `%{[data_stream.type]}-%{[data_stream.namespace]}`, which produced an invalid topic expression [#285581]({{kib-pull}}285581).
* Fix Fleet package manifests accepting cluster privileges outside the documented allow list [#286084]({{kib-pull}}286084).
* Fix Fleet agent CSV export failing when `xpack.reporting.csv.scroll.strategy` is `scroll`, or when **Search in frozen indices** is enabled [#286119]({{kib-pull}}286119).
* Fix the Fleet agent-status-change task failing when the {{es}} response is too large [#286324]({{kib-pull}}286324).
* Fix sorting the Agents table by **Host** so it uses the hostname keyword field instead of the analyzed text field [#286383]({{kib-pull}}286383).
* Fix package policies accepting a whitespace-only namespace, which saved while ingestion failed silently [#286385]({{kib-pull}}286385).
* Fix the CPU and memory tooltip on offline agents showing misleading messages instead of clearly stating the agent is offline [#286386]({{kib-pull}}286386).
* Fix managed integration throughput index patterns for streams that use a dynamic dataset [#286758]({{kib-pull}}286758).
* Fix update and delete of legacy managed integration policies returning HTTP 404 or reporting success while the deployment kept running [#287011]({{kib-pull}}287011).
* Fix stale version-specific Fleet policies remaining after their agent version dropped out of the bounded set, and refresh variants that still have enrolled agents [#287095]({{kib-pull}}287095).
* Fix slow Fleet outputs fetching on Fleet setup and Integrations UI page load  [#287113]({{kib-pull}}287113).
* Fix Fleet API-key invalidation failing when more than 10,000 keys need to be invalidated at once [#287252]({{kib-pull}}287252).
* Fix the Fleet integration policy editor showing the wrong credential method for policies created before the package introduced `var_groups` [#287389]({{kib-pull}}287389).
* Fix the version-specific policy icon showing on agents that already meet the policy's version requirements [#287504]({{kib-pull}}287504).
* Fix the Fleet policy editor not validating `data_stream.dataset` on integration packages [#287557]({{kib-pull}}287557).
* Fix managed integration orphan cleanup so it respects package-policy ownership and the force flag [#287571]({{kib-pull}}287571).
* Fix Fleet package policies keeping stale secret references after you rotate credentials [#287642]({{kib-pull}}287642).

**Developer tools**:
* Fix Dev Tools Console autocomplete not triggering at request-body completion positions, and fix template expansion and text corruption when accepting a suggestion mid-string [#284530]({{kib-pull}}284530).
* Fix Dev Tools Console body autocomplete after a closed triple-quoted string value [#286695]({{kib-pull}}286695).
* Fix Console autocomplete inserting boolean and numeric suggestions as quoted strings instead of JSON primitives [#286699]({{kib-pull}}286699).
* Fix Console body autocomplete preferring a same-name global rule over an explicit field rule [#286703]({{kib-pull}}286703).
* Fix duplicate **Cut**, **Copy**, and **Paste** actions in the Dev Tools Console context menu [#286704]({{kib-pull}}286704).

**Discover**:
* Fix {{esql}} filters generating invalid casts such as `::text` for types {{esql}} does not support [#287416]({{kib-pull}}287416).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.3 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.3 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix the date range picker rejecting {{es}} date math that combines rounding with a further offset, such as `now/y+3M`. Chained expressions stay as shorthand instead of converting to absolute dates [#287010]({{kib-pull}}287010).
* Fix audit log records omitting the client IP address for requests made over HTTP/2 [#285344]({{kib-pull}}285344).
* Fix PKI authentication sessions being invalidated when in-flight HTTP/2 requests are cancelled, which logged you out. This affects deployments with `server.protocol: http2`, the default in 9.0.0 when TLS is enabled [#285153]({{kib-pull}}285153).
* Fix {{kib}} failing to start when the file-based audit log appender cannot write. {{kib}} reports a degraded state instead [#282347]({{kib-pull}}282347).

**Machine learning and {{infer}}**:
* Fix hung LLM response streams blocking the {{kib}} event loop [#286849]({{kib-pull}}286849).
* Fix chat {{infer}} requests using a non-default connector when `genAiSettings:defaultAIConnectorOnly` is enabled [#288107]({{kib-pull}}288107).

**Workflows**:
* Fix generated workflow edits stripping YAML comments and formatting [#288075]({{kib-pull}}288075).
* Fix single-step workflow runs dropping `variables` from the historical context override [#287347]({{kib-pull}}287347).
* Fix the **Filter executions** dropdown showing the same **Waiting** label for waiting-for-input and waiting-for-child statuses. The dropdown now uses **Waiting**, **Waiting for input**, and **Waiting for child workflow** [#285345]({{kib-pull}}285345).

## 9.5.2 [kibana-9.5.2-release-notes]

### Features and enhancements [kibana-9.5.2-features-enhancements]

**Alerting and cases**:
* Add a public API to create, update, and delete case templates (`POST`, `PUT`, and `DELETE /api/cases/templates`), including a dry-run mode that validates a template without saving it [#280144]({{kib-pull}}280144).
* Improve the Cases view, cases list, and field library by keeping the case details panel in view as you scroll, saving status and other fields immediately when changed, and adding drag-and-drop field reordering to the field library [#282197]({{kib-pull}}282197).
* Add an Agent Builder tool to attach saved dashboards, maps, Discover sessions, and Lens visualizations to a case [#279680]({{kib-pull}}279680).

**Dashboards and Visualizations**:
* Restore **Defer loading panels below "the fold"** (`labs:dashboard:deferBelowFold`) so off-screen dashboard panels wait to fetch data until they scroll into view. The setting is off by default [#284004]({{kib-pull}}284004).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.2 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.2 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{es}} solution**:
* Add a toggle to the **Manage region preferences** modal so you can remove a custom region policy and revert to allowing all regions [#282769]({{kib-pull}}282769).

**Workflows**:
* Add step-level `if` skip conditions to all workflow step types except the `if` step, which continues to use `condition` [#279210]({{kib-pull}}279210).
* Enable running a workflow with only the `execute` privilege, without also requiring the `read` privilege on the workflow definition [#284822]({{kib-pull}}284822).

### Fixes [kibana-9.5.2-fixes]

**Elastic Agent Builder**:
* Fix missing screen reader announcements when toggling the **Show active only** filter on the agent tools page [#282276]({{kib-pull}}282276).
* Fix Agent Builder queries failing with a security exception on {{es}} 9.4 when you configure {{ccs}} index patterns but the cluster doesn't have the remote cluster client role [#281609]({{kib-pull}}281609).
* Fix chat completion streams continuing after you cancel a request, and cap their duration at 10 minutes [#285119]({{kib-pull}}285119).
* Fix Agent Builder requests to Google Vertex AI {{infer}} endpoints failing when tool schemas include JSON Schema fields that Vertex doesn't accept [#284810]({{kib-pull}}284810).
* Fix Agent Builder conversations failing when a prompt contains special tokens such as `<|endoftext|>`, or when Claude models receive empty text blocks [#283177]({{kib-pull}}283177).
* Restore legacy root-level inputs in Agent Builder workflow tool schemas so existing workflow tools keep working [#285149]({{kib-pull}}285149).
* Fix concurrent conversations silently dropping a round when two clients replied at the same time. Case attachment requests that now conflict return HTTP 409 instead of appearing to succeed [#281887]({{kib-pull}}281887).
* Fix agent custom instructions failing to save because the full edit payload was sent, which broke access control entries [#277176]({{kib-pull}}277176).
* Fix visualizations generated from a specified index silently returning an empty chart when the query read from a different source. Agent Builder now retries once and then reports an error [#282212]({{kib-pull}}282212).
* Fix the custom answer text field losing focus after you select its radio button when an agent asks a clarifying question [#283326]({{kib-pull}}283326).

**Alerting and cases**:
* Fix Cases free-text search failing when a case's extended fields produced too many runtime-field values [#284475]({{kib-pull}}284475).
* Fix case Activity recording a row for every unchanged template or global field default when you create a case [#284310]({{kib-pull}}284310).
* Fix assigning users to a case creating duplicate activity entries [#284035]({{kib-pull}}284035).
* Fix field library toggle filters missing from **More filters** on the **All cases** page [#283645]({{kib-pull}}283645).
* Fix duplicate required-on-close validation errors when a template references a global field that is also required on close [#283922]({{kib-pull}}283922).
* Fix a template `$ref` field silently dropping its local display and validation overrides [#283072]({{kib-pull}}283072).
* Prevent changing a field definition's name or type after creation, which previously orphaned stored case values [#282770]({{kib-pull}}282770).
* Resolve case field-definition references without regard to capitalization so renaming a field's casing no longer hides it from templates [#282450]({{kib-pull}}282450).
* Fix global case field defaults not being applied to cases created through the API or workflow steps, and prevent the field-migration backfill from overwriting values you've already set or cleared [#283185]({{kib-pull}}283185).
* Fix the case details **Associated Users** and **Associated Hosts** counts omitting directly attached user and host entities [#283036]({{kib-pull}}283036).
* Fix the Alerting V2 update API rejecting a valid change of a signal rule's query format to `composed` [#283754]({{kib-pull}}283754).

**Dashboards and Visualizations**:
* Fix Lens metric trendline breakdown ordering to rank by the trendline's own metric instead of falling back to alphabetical order [#283159]({{kib-pull}}283159).
* Fix histogram granularity to preserve the saved bar count instead of resetting to **Auto** above 7 bars. The effective ceiling remains the `histogram:maxBars` advanced setting [#283058]({{kib-pull}}283058).
* Fix duration format to preserve decimal and compact settings on round-trip, except when using the automatic (`auto-approximate`) duration format [#282815]({{kib-pull}}282815).
* Fix the dashboards list endpoint not sorting by last updated date in descending order when no search query is set [#282363]({{kib-pull}}282363).

**Data ingestion and {{fleet}}**:
* Fix deleting a package policy from an agent policy with many agents blocking on a full synchronous redeploy instead of deploying asynchronously [#282580]({{kib-pull}}282580).
* Fix Fleet bulk upgrades installing the bundled package version instead of the latest registry version [#282829]({{kib-pull}}282829).
* Fix Fleet lookups that treated version-specific policy IDs as base policy IDs, which could return HTTP 404 for Fleet Server policy revisions and miss agents [#283071]({{kib-pull}}283071).
* Fix the managed integration enrollment flyout failing to detect enrolled agents assigned to version-specific policies [#283434]({{kib-pull}}283434).
* Fix expired Fleet enrollment tokens still showing as **Active**, and add an **Expired** status to the enrollment tokens list [#284280]({{kib-pull}}284280).
* Fix disabling namespace index templates for a package policy with a custom ILM policy failing with an ILM update error [#284818]({{kib-pull}}284818).

**Developer tools**:
* Fix Dev Tools Console showing autocomplete suggestions inside non-query triple-quoted strings [#282424]({{kib-pull}}282424).

**Discover**:
* Fix formatted numbers showing a sign when the rounded value is zero [#282919]({{kib-pull}}282919).
* Fix the percent field formatter rendering `NaN` when `fractional` is `false` [#282915]({{kib-pull}}282915).
* Fix server-side date formatting, including CSV exports, keeping the previous timezone or date pattern after you change those settings [#282501]({{kib-pull}}282501).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.2 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.2 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Prevent leaving the role management page without a confirmation when there are unsaved changes [#283525]({{kib-pull}}283525).

**Machine learning and {{infer}}**:
* Fix the Data Frame Analytics results explorer not updating when you switch to another job of the same type [#284964]({{kib-pull}}284964).
* Fix file upload analysis failing for NDJSON files larger than 5 MB [#284960]({{kib-pull}}284960).
* Require administrator privileges to test trained models, and run pipeline simulation as the current user so tests can't access data you shouldn't see [#282002]({{kib-pull}}282002).

**Workflows**:
* Warn instead of block enabling a workflow when the editor can't statically prove a `foreach` collection is an array [#283360]({{kib-pull}}283360).

## 9.5.1 [kibana-9.5.1-release-notes]

### Features and enhancements [kibana-9.5.1-features-enhancements]

**Alerting and cases**:
* Add limits on case templates and fields (200 templates and 200 fields per owner, and size limits on template and field definitions) to keep large template libraries performant, and clean up the field library editor [#281650]({{kib-pull}}281650).
* Store assignee usernames, full names, and email addresses on cases so case analytics dashboards can show assignee details without an extra lookup. Available by default in traditional deployments [#281579]({{kib-pull}}281579).

**Data management**:
* Add an **Import from another stream** flow in the Data lifecycle tab to reuse another stream's lifecycle configuration [#275948]({{kib-pull}}275948).
* Add transition animations to the Streams data lifecycle phase preview so editing or switching lifecycle methods no longer flashes between states [#277149]({{kib-pull}}277149).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.1 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.1 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

### Fixes [kibana-9.5.1-fixes]

**Elastic Agent Builder**:
* Fix Agent Builder retrying indefinitely on repeated empty responses from Anthropic models, which could exhaust the conversation before surfacing an error [#281616]({{kib-pull}}281616).
* Fix Anthropic chat completion requests unexpectedly setting `temperature: 0` when no temperature was configured, which could cause errors for Agent Builder and Attack Discovery [#281179]({{kib-pull}}281179).
* Fix the attachment input pill border color in Agent Builder chat [#282279]({{kib-pull}}282279).
* Fix ES|QL truncating the Tool Success Rate panel in the Agent Builder overview dashboard to 0% whenever there was at least one failure [#282026]({{kib-pull}}282026).

**Alerting and cases**:
* Fix the all cases list and case activity log to render user-picker, toggle, and checkbox field values correctly, and hide markdown-only fields from the column picker [#282870]({{kib-pull}}282870).
* Fix duplicate activity entries when setting legacy custom fields [#282813]({{kib-pull}}282813).
* Fix the all cases table column selector and template activity log to read from global fields after migrating to case templates [#282129]({{kib-pull}}282129).
* Fix duplicate field-definition records being created when a legacy custom field is edited multiple times [#282060]({{kib-pull}}282060).
* Fix the case list metrics bar to reflect the current search, filters, and date range instead of showing unfiltered totals [#280576]({{kib-pull}}280576).
* Prevent deleting a field definition that is still referenced by an active case template [#280493]({{kib-pull}}280493).
* Fix the timestamp field in the alerting rule query sandbox not updating after the first selection [#281854]({{kib-pull}}281854).
* Fix bulk-disabling alerting rules leaving their background execution tasks running after the rule shows as disabled [#281468]({{kib-pull}}281468).

**Dashboards and Visualizations**:
* Fix terms formatting to preserve multi-field grouping and column format on round-trip [#282760]({{kib-pull}}282760).
* Fix terms include and exclude values to preserve numbers instead of converting them to strings [#282752]({{kib-pull}}282752).
* Fix a Lens panel failing to load after duplicating it and then modifying its ad hoc data view, caused by colliding data view IDs [#281786]({{kib-pull}}281786).
* Fix a Visualizations API error when reading back an XY chart with an annotation layer backed by an ad hoc data view [#281079]({{kib-pull}}281079).
* Fix the Visualizations API dropping the custom name of an ad hoc, form-based data view on round-trip [#280546]({{kib-pull}}280546).
* Fix Metric chart values colored by a value outside the configured range to use the default text color instead of blending into the background [#280816]({{kib-pull}}280816).
* Disable **Fast mode** for Basic and Platinum licenses; approximate results in Discover and Dashboards require an Enterprise license [#279903]({{kib-pull}}279903).
* Fix the dashboards listing page failing to load when the `savedObjects:listingLimit` advanced setting exceeds 1,000 [#282100]({{kib-pull}}282100).

**Data ingestion and {{fleet}}**:
* Increase the maximum number of hosts allowed on Elasticsearch, remote Elasticsearch, Logstash, and Kafka outputs from 10 to 100 [#282397]({{kib-pull}}282397).
* Remove the proxy configuration option from Kafka outputs, which never supported it [#282313]({{kib-pull}}282313).
* Fix a layout flash and unexpected switch to the Fleet app when you select **Add integration** from the Integrations app [#281493]({{kib-pull}}281493).
* Fix enrollment API keys ignoring the requested expiration so tokens never expired regardless of the value you set [#281324]({{kib-pull}}281324).
* Fix Fleet-managed OpenTelemetry metrics data streams to use time series index mode by default for integration packages [#281295]({{kib-pull}}281295).
* Fix managed OTLP API keys being created without the required APM privileges, which caused the managed OTLP endpoint to reject events [#281261]({{kib-pull}}281261).
* Fix the agent policy filter on the agents list page to match agents assigned to version-specific policies [#281195]({{kib-pull}}281195).
* Fix Fleet Server detection to recognize agents assigned to version-specific Fleet Server policies, which could leave the onboarding screen showing indefinitely [#281092]({{kib-pull}}281092).
* Fix agents on version-specific policies reloading their configuration on almost every check-in, and agents staying on an outdated version-specific policy after you remove the integration or input that required it [#280250]({{kib-pull}}280250).
* Fix Fleet secrets being stored inline instead of in the secrets index when package policies are created in bulk [#282213]({{kib-pull}}282213).
* Fix the agent policy download endpoint returning an HTTP 500 error for policies that reuse the same permissions object in more than one place [#280669]({{kib-pull}}280669).

**Data management**:
* Fix ILM Explain data not returning results for hidden and system indices in Index Management [#282137]({{kib-pull}}282137).

**Discover**:
* Fix the Short Dots transform dropping single-character path segments, for example rendering `a.b.c` as `a.c` [#281930]({{kib-pull}}281930).
* Align the null-value label for server-side date fields with the client so CSV exports and the UI both show `(null)` [#281367]({{kib-pull}}281367).
* Fix the Date Nanos formatter ignoring the configured date format for numeric values, such as aggregation results [#281343]({{kib-pull}}281343).
* Fix Geo point degrees-minutes-seconds output rounding near-zero coordinates up to a full degree [#281336]({{kib-pull}}281336).
* Fix CSV exports covering a different time window than what was shown in Discover for relative time ranges. For scheduled reports, this applies only to reports created or re-saved after upgrading; existing schedules keep their previous behavior until recreated [#278305]({{kib-pull}}278305).
* Fix cascading drilldowns failing on ES|QL `TS` queries in Discover [#280580]({{kib-pull}}280580).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.1 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.1 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{es}} solution**:
* Fix connector log filters showing `(null)` instead of the connector or agent ID on the agentless connector's **View logs** page [#281155]({{kib-pull}}281155).
* Fix the cursor jumping to the end of the field when editing an inference endpoint ID [#280894]({{kib-pull}}280894).
* Reject Query Rules and Synonyms set and rule IDs containing invalid characters before they reach Elasticsearch [#276710]({{kib-pull}}276710).

**{{esql}} editor**:
* Fix PromQL queries dropping value columns after the first pipe, keeping only grouping labels [#280538]({{kib-pull}}280538).
* Fix autocomplete suggesting continuation columns after `TS_INFO` and `METRICS_INFO`, which replace the table with metadata rows [#280524]({{kib-pull}}280524).

**Machine learning and {{infer}}**:
* Strengthen trained model ID checks so the infer, update, and stop APIs can't be used to access a different model's deployment [#280511]({{kib-pull}}280511).

**Workflows**:
* Fix custom workflow steps, including `security.enableRule` and `security.disableRule`, calling Kibana APIs in the default space instead of the workflow's own space [#280986]({{kib-pull}}280986).

## 9.5.0 [kibana-9.5.0-release-notes]

### Features and enhancements [kibana-9.5.0-features-enhancements]

**Elastic Agent Builder**:
* Create skills in Agent Builder chat, preview drafts in attachments, and save them from the conversation [#265883]({{kib-pull}}265883).
* Enable Agent Builder to pause and ask up to five clarifying multiple-choice questions before acting, then resume after you answer [#274672]({{kib-pull}}274672).
* Share private agents with selected people using per-agent access control alongside **Public**, **Shared**, and **Private** visibility [#267530]({{kib-pull}}267530).
* Add an embeddable Agent Builder conversation input that opens **Agent Builder** and sends the message with attachments preserved [#272166]({{kib-pull}}272166).
* Enable Agent Builder tracing by default so you can view trace waterfalls for each response, use the built-in traces skill, and monitor activity in the overview dashboard while excluding sensitive prompts and tool parameters by default [#276174]({{kib-pull}}276174).
* Add install, open, and delete controls to the **Agent Builder Traces** option on the **GenAI Settings** page, and prevent deleted dashboards from being reinstalled when {{kib}} restarts [#276643]({{kib-pull}}276643).
* Set a resizable custom width for Agent Builder attachment canvas flyouts in full-screen view and overlay mode in the sidebar [#265200]({{kib-pull}}265200).
* Add optional `connector_ids` to the Agent Builder conversation API to limit which connectors a request can use [#267333]({{kib-pull}}267333).
* Show permitted system indices and aliases in Agent Builder index selection, including alerts, ML anomaly results, SLOs, the entity store, exception lists, SIEM signals, and {{stack-monitor-app}} [#265819]({{kib-pull}}265819).
* Run several Agent Builder conversations at the same time, and track each conversation's status in the chats panel with **In progress**, **Awaiting your input**, **Unread**, and **Error** indicators [#267980]({{kib-pull}}267980) [#271689]({{kib-pull}}271689).
* Route low-effort Agent Builder operations such as {{esql}} generation and conversation title generation to a configurable fast model, set per feature in **Feature settings**, with automatic fallback to the default model [#265520]({{kib-pull}}265520) [#274849]({{kib-pull}}274849) [#275607]({{kib-pull}}275607).

**Alerting and cases**:
* Enable Cases as Data by default so you can analyze cases, activity, and attachments through dedicated indices and a prebuilt **Case Analytics** data view that stays current as custom fields change without replacing the space's default data view [#279831]({{kib-pull}}279831) [#280001]({{kib-pull}}280001).
* Enable the redesigned Cases list, details, and settings pages by default [#279367]({{kib-pull}}279367).
* Snooze and unsnooze individual alerts with optional expiry or auto-unsnooze conditions [#264090]({{kib-pull}}264090).
* Add a **Stack Alerts** feature privilege so roles can read and act on alerts without rule management access [#273804]({{kib-pull}}273804).
* Add an **Inspect** action to view and run the {{es}} query used by custom threshold rules from the rule details page [#262354]({{kib-pull}}262354).
* Move the unified **Rules** page into {{stack-manage-app}} so navigation context remains visible [#269568]({{kib-pull}}269568).
* Search, summarize, and update cases from Agent Builder chat with a cases skill, tools, and case attachments [#271438]({{kib-pull}}271438).
* Add **Add to chat** and **Summarize case** actions to the case details page [#276635]({{kib-pull}}276635) [#279105]({{kib-pull}}279105).
* Attach **Lens** visualizations to cases from **Attach saved object** [#274959]({{kib-pull}}274959) [#277040]({{kib-pull}}277040).
* Attach Discover sessions, dashboards, and maps to cases [#272423]({{kib-pull}}272423).
* Redesign case attachments with a unified **Attachments** tab, collapsible sections and item counts by type, **Type** and **Author** filters, **Refresh**, and an **Attach** action on the **Activity** and **Attachments** tabs [#270518]({{kib-pull}}270518) [#272759]({{kib-pull}}272759) [#269560]({{kib-pull}}269560).
* Add a warning when a selected file already exists in a case [#279327]({{kib-pull}}279327).
* Extract case observables automatically when alerts are added through the API, workflows, or Agent Builder [#273455]({{kib-pull}}273455).
* Improve case templates with toggle fields, unique template names, and a simplified default starter template [#277626]({{kib-pull}}277626).
* Split the case template editor into **Fields** and **Configuration** tabs [#277269]({{kib-pull}}277269).
* Add autocomplete and inline validation to the case template YAML editor [#279346]({{kib-pull}}279346).
* Set default connectors and case settings in case templates [#275690]({{kib-pull}}275690).
* Add a display-only Markdown field type to case templates [#278329]({{kib-pull}}278329).
* Add public Cases APIs to discover applicable `extended_fields` and apply template defaults when creating a case [#279684]({{kib-pull}}279684) [#280143]({{kib-pull}}280143).
* Add `xpack.alerting.alertsService.totalFieldsLimit` (default `2800`, range `2500`–`5000`) to control {{es}} `index.mapping.total_fields.limit` on `.alerts-*` indices and templates [#274024]({{kib-pull}}274024).
* Add a `cases-analytics` skill to Agent Builder so agents can answer aggregate and reporting questions about cases and build visualizations and dashboards from the cases analytics indices [#277580]({{kib-pull}}277580).

**Connectivity**:
* Add a **OneDrive** connector to search files, browse drives, and read file content in Agent Builder and Workflows [#275244]({{kib-pull}}275244).
* Add a **Box** connector to search files and folders and read file content in Agent Builder and Workflows [#271306]({{kib-pull}}271306).
* Add an **Outlook** connector to search and browse email messages and download attachments in Agent Builder and Workflows [#266766]({{kib-pull}}266766).
* Add a **Snowflake** connector to run SQL queries, explore databases and tables, and search with Cortex Search in Agent Builder and Workflows [#264827]({{kib-pull}}264827).
* Add an **Azure Blob Storage** connector to list containers and blobs, read blob content, and search storage in Agent Builder and Workflows [#259439]({{kib-pull}}259439).
* Add a **HubSpot** connector to search and retrieve contacts, companies, deals, tickets, and engagements in Agent Builder and Workflows [#257675]({{kib-pull}}257675).
* Add a **Sublime Security** connector to investigate and act on email threats in Agent Builder and Workflows [#279707]({{kib-pull}}279707).
* Add a **Filter by feature** control to the create-connector flyout, and show the HTTP connector in standard connector lists [#271686]({{kib-pull}}271686).
* Improve authentication options for Agent Builder connectors by listing recommended methods first with a **Recommended** badge and hiding legacy options when you create new connectors [#273410]({{kib-pull}}273410).
* Add `secretQueryParams` support to the HTTP connector so encrypted query parameters are stored in connector secrets and injected into request URLs [#258291]({{kib-pull}}258291).
* Add **Slack (v2)** connector actions for looking up conversation history, channel details, workspace users, and users by email in Agent Builder and Workflows [#273548]({{kib-pull}}273548).
* Enable OAuth authorization for the **GitHub** and **Slack (v2)** connectors so you can connect using your own OAuth apps [#259549]({{kib-pull}}259549).
* Add **OAuth Client Credentials (Private Key JWT)** authentication to the **SharePoint Online** connector so you can authenticate with a certificate instead of a client secret [#268847]({{kib-pull}}268847).

**Dashboards and Visualizations**:
* Make the Dashboards and Visualizations APIs generally available, with breaking request and response schema changes detailed in [{{kib}} 9.5.0 breaking changes](breaking-changes.md#kibana-9.5.0-breaking-changes).
* Make [dashboards and visualizations in Agent Builder chat](docs-content://explore-analyze/ai-features/agent-builder/agent-builder-dashboards-and-visualizations.md) generally available.
* Add and remove **Options list**, **Range slider**, and **Time slider** controls on dashboards from Agent Builder chat [#275584]({{kib-pull}}275584).
* Create and edit custom Vega visualizations in Agent Builder chat [#275257]({{kib-pull}}275257).
* Add **Links** panel support to the Dashboards API [#268965]({{kib-pull}}268965).
* Add `access_control.access_mode` support to `PUT /api/dashboards/{id}` for updating dashboard permissions [#266700]({{kib-pull}}266700).
* Add a **Write a query** values source for filter controls so you can pre-filter options-list and range-slider values with {{esql}} [#266492]({{kib-pull}}266492).
* Highlight related dashboard panels when you select an {{esql}} control label [#264426]({{kib-pull}}264426).
* Add feedback when filters or drilldowns cannot apply to computed values on {{esql}} XY, heatmap, and partition charts [#269722]({{kib-pull}}269722).
* Show unavailable filter and drilldown actions with an explanation when a {{esql}} data table column is not filterable [#269635]({{kib-pull}}269635).
* Make the **Fast mode** approximation option applicable to **Vega** visualizations that use an {{esql}} query [#276999]({{kib-pull}}276999).
* Apply the dashboard time range, query bar, filters, and controls to **Vega** panels that use {{esql}} [#277120]({{kib-pull}}277120) [#280070]({{kib-pull}}280070).
* Add a **Use global filters** layer setting to {{esql}} visualizations in **Lens** [#264613]({{kib-pull}}264613).
* Add background trendlines to {{esql}} metric visualizations [#272499]({{kib-pull}}272499).
* Add a **Density** option to **Lens** Metric charts, with **Default** used for new charts and **Compact** preserved for existing ones [#265526]({{kib-pull}}265526).
* Add **Style template** presets (**Top**, **Middle**, **Bottom**, **Custom**) to **Lens** Metric charts [#265304]({{kib-pull}}265304).
* Place unpinned controls above the top dashboard section instead of below it [#273089]({{kib-pull}}273089).
* Change the default **Include empty rows** setting in **Lens** to depend on visualization type [#271856]({{kib-pull}}271856).
* Update the dashboard empty state in edit mode to card-style actions aligned with **Add to dashboard** [#269407]({{kib-pull}}269407).
* Set numeric **Lens** heatmap Y-axis buckets to descending sort by default for natural numeric order [#268961]({{kib-pull}}268961).
* Add a **Go to dashboard** button to the dashboard save toast when saving from outside the **Dashboard** app [#268326]({{kib-pull}}268326).
* Re-enable **Go to Discover** drilldowns for {{esql}} **Lens** charts, carrying filters and the query bar state [#267245]({{kib-pull}}267245).
* Record dashboard create, update, delete, view, and refresh actions as structured user activity events [#265821]({{kib-pull}}265821).
* Redesign **Add to dashboard** with **New** and **From library** tabs, featured items, and a renamed **Vega** entry [#264457]({{kib-pull}}264457).
* Update default **Lens** annotation colors to improve contrast with chart palettes while preserving colors you set [#262507]({{kib-pull}}262507).
* Add spacing above collapsible dashboard section headers to clarify which panels belong to each section [#274377]({{kib-pull}}274377).
* Increase the maximum combined panels, sections, and pinned controls on a dashboard from 100 to 1,000 [#272931]({{kib-pull}}272931).

**Data ingestion and {{fleet}}**:
* Add opt-in namespace-level customization for integrations so you can apply a `{namespace}@custom` component template (for example, `production@custom`) to a namespace's data streams, backed by dedicated namespace-level index templates [#262568]({{kib-pull}}262568).
* Add an ILM policy picker to **Data retention settings** in the integration policy editor so you can assign an ILM policy to an integration namespace (requires opt-in for namespace-level customization) [#275197]({{kib-pull}}275197).
* Add bulk revoke and delete actions and status and agent policy filters to the **Enrollment tokens** page in {{fleet}} [#265916]({{kib-pull}}265916).
* Add a **Cancel unenrollment** action in the agent activity flyout so you can cancel a scheduled automatic unenrollment of inactive agents during the grace period [#271270]({{kib-pull}}271270).
* Add **Remove collector** actions for OpAMP collectors in {{fleet}}, including bulk removal, as a technical preview [#268711]({{kib-pull}}268711).
* Show dedicated **Health**, **Info**, and **Config** tabs and the collector configuration view on the details page for OpAMP-managed collectors in {{fleet}} as a technical preview [#278816]({{kib-pull}}278816).
* Add an **Elastic Agent** and **OTel Contrib Collector** runtime selector to the **Add Collector** flyout as a technical preview [#280137]({{kib-pull}}280137).
* Enable automatic installation of dependencies for composable integration packages during package installation [#263762]({{kib-pull}}263762).
* Rename user-facing **Cloud Connector** copy to **Federated Identity** across {{fleet}} federated-identity onboarding flows [#261353]({{kib-pull}}261353).
* Enable OpenTelemetry-based permission verification for **Federated Identity** setups in {{fleet}} by default [#265619]({{kib-pull}}265619).
* Replace the **Status** filter on **Browse integrations** with a **More** filter, and hide deprecated integrations and content packs by default [#277812]({{kib-pull}}277812).
* Add an optional `dryRun` parameter to {{fleet}} bulk agent API endpoints so you can preview affected agent counts without creating actions [#276377]({{kib-pull}}276377).
* Remove the **Give feedback** button from the {{fleet}} top navigation [#273641]({{kib-pull}}273641).
* Update the **Add Collector** flyout in {{fleet}} to generate collector configs that ship through the {{ecloud}} Managed OTLP Endpoint when available [#270324]({{kib-pull}}270324).
* Add **Condition** fields to integration, input, and stream settings in the package policy editor [#270315]({{kib-pull}}270315).
* Add support for using a remote {{es}} output as the exporter target for OpenTelemetry integrations as a technical preview [#270267]({{kib-pull}}270267).
* Add a `data_stream.type` variable to the simplified package policy API so input-only packages can route data to a different index prefix (for example, `logs-*` instead of `metrics-*`) [#269895]({{kib-pull}}269895).

**Data management**:
* Add [**ES|QL Data Federation**](elasticsearch://reference/query-languages/esql/esql-data-federation.md) management UI in {{stack-manage-app}}. This feature enables you to create and manage external data sources (Amazon S3 initially) and query datasets using {{esql}} [#265681]({{kib-pull}}265681).
  * This is an experimental feature and is not enabled by default. To try it out, set `esql.federation.enabled: true` in your Elasticsearch configuration and `xpack.dataFederation.enabled: true` in your Kibana configuration.
* Add hot, frozen, and delete phases to **Data lifecycle** in the index and component template wizards, and add a unified editor for successful and failed data lifecycles in data stream details [#273960]({{kib-pull}}273960) [#273965]({{kib-pull}}273965) [#275740]({{kib-pull}}275740).
* Add `min_age`, `min_docs`, `min_size`, `min_primary_shard_docs`, and `min_primary_shard_size` rollover conditions to **Index Lifecycle Management** hot-phase actions [#270398]({{kib-pull}}270398).
* Add **Force merge index** and **Force merge on clone** settings for searchable snapshots in the **Index Lifecycle Management** policy editor for hot, cold, and frozen phases [#264698]({{kib-pull}}264698).

**Developer tools**:
* Add response filtering in **Dev Tools Console** so you can filter output with **JQ expression** or **Regular expression** mode [#272078]({{kib-pull}}272078).

**Discover**:
* Add **Save to Dashboard** in Discover so you can save sessions directly to a dashboard from the save modal [#260092]({{kib-pull}}260092).
* Add a change point chart view for {{esql}} change-point results [#265331]({{kib-pull}}265331).
* Show a **Change point chart** in the row flyout for {{esql}} change-point result rows [#271793]({{kib-pull}}271793).
* Remove the **Technical preview** badge from change point views in **Discover** and on the **Change point detection** page [#274950]({{kib-pull}}274950).
* Show sparkline charts in the table for {{esql}} queries that return a `Sparkline` column [#268785]({{kib-pull}}268785).
* Integrate Agent Builder with {{esql}} Discover for data analysis, context sync, drill-down queries, and **Run in new tab** [#261970]({{kib-pull}}261970).
* Improve Agent Builder time-over-time analysis in Discover by overlaying the selected and preceding time ranges as separate lines on the same time axis [#270338]({{kib-pull}}270338).
* Render inline highlighting in Discover for {{esql}} `TOP_SNIPPETS` results when the `highlight` option is enabled [#271519]({{kib-pull}}271519).
* Add tab-scoped actions to Discover's application menu, including inspect and mode switching [#269590]({{kib-pull}}269590).
* Open background-search **Inspect** details in a child flyout from **Background searches** in Discover [#250252]({{kib-pull}}250252).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.0 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.0 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{es}} solution**:
* Add a trial usage badge with period progress and a **Manage subscription** link to the Search homepage [#268598]({{kib-pull}}268598).
* Add **Elastic Cloud**, **Usage**, and **Organization** links to the Search homepage header on {{ecloud}} deployments [#267434]({{kib-pull}}267434).
* Add **Out-of-range date handling** to the MongoDB native connector so syncs clamp or convert out-of-range dates instead of failing [#277685]({{kib-pull}}277685).

**{{esql}} editor**:
* Enable **Fast mode** in Discover and Dashboards to run eligible {{esql}} `STATS` queries faster by using [approximate results](https://www.elastic.co/docs/reference/query-languages/esql/esql-query-approximation) [#276384]({{kib-pull}}276384).
* Add AI-driven inline code completion in the {{esql}} editor, including ghost hints and **Undo AI fix** / **Keep AI fix** review actions [#256857]({{kib-pull}}256857).
* Add **Fix with AI** quick-fix actions for {{esql}} validation errors in the editor [#269455]({{kib-pull}}269455).
* Enable **Natural language** to {{esql}} in the {{esql}} editor when your subscription level includes this feature [#266561]({{kib-pull}}266561).
* Warn when a closed lookup index is referenced in `LOOKUP JOIN` instead of offering **Create lookup index** [#274534]({{kib-pull}}274534).
* Sort columns in the **Lookup Index** editor [#273734]({{kib-pull}}273734).
* Replace free-text filtering with **KQL** search and autocomplete in the **Lookup Index** editor [#271284]({{kib-pull}}271284).
* Make the {{esql}} `FUSE` command generally available [#273994]({{kib-pull}}273994).
* Improve recommended {{esql}} queries for remote-cluster sources [#273292]({{kib-pull}}273292).

**{{kib}} platform**:
* Add a customization modal for reordering and hiding solution navigation items, with personalized preferences preserved across sessions [#270276]({{kib-pull}}270276).
* Add a new date range picker in Discover and Dashboards that accepts flexible relative and absolute time ranges in plain text [#260163]({{kib-pull}}260163).
* Add nine commonly used presets to the time picker, including **Yesterday**, **Last 3 hours**, and **This week until now** [#270254]({{kib-pull}}270254).
* Add display language selection (Beta) to the profile and user menu [#260835]({{kib-pull}}260835).
* Use the browser `Accept-Language` header to select the UI language on all deployment types when no profile language or locale cookie is set [#275996]({{kib-pull}}275996).
* Persist your last selected space in the user profile and restore it on the next visit when **Remember last selected space** is enabled [#268053]({{kib-pull}}268053).
* Set the `theme:darkMode` default to **System** so {{kib}} matches your OS appearance on first visit [#273826]({{kib-pull}}273826).
* Search within **Inspect** flyouts for request and response details, background searches, and saved objects [#269744]({{kib-pull}}269744).
* Add UI in **Snapshot and Restore** to view and set the `persistent.repositories.default_repository` cluster setting [#265592]({{kib-pull}}265592).
* Add create, read, update, and delete routes at `/api/tags` for saved-object tags while keeping legacy `/api/saved_objects_tagging` routes deprecated [#266220]({{kib-pull}}266220).
* Enforce the `form-action` Content Security Policy directive, previously available only in report-only mode [#267937]({{kib-pull}}267937).
* Add `notifications.connectors.default.email` as a Docker environment variable [#272761]({{kib-pull}}272761).

**Machine learning and {{infer}}**:
* Replace the standalone **Select data view** page with an inline data source picker on AIOps and Data Visualizer pages [#266672]({{kib-pull}}266672).
* Show warnings on the **Feature settings** page when assigned models or endpoints are unavailable [#262262]({{kib-pull}}262262).
* Add **Manage region preferences** to the Elastic {{infer-cap}} Service page, including a **Geographies** tab for restricting {{infer}} routing by geography or cloud region and region availability badges in model details [#278461]({{kib-pull}}278461) [#277331]({{kib-pull}}277331).
* Add a read-only privilege tier for browsing {{infer}} endpoints and **Feature settings** in **Model Management** without write access [#272204]({{kib-pull}}272204).
* Add **Feature settings** entries for `ai.prompt`, `ai.summarize`, and `ai.classify` workflow steps so each step can use a model configured per space [#268945]({{kib-pull}}268945).
* Show **Preview**, **Deprecated**, and **End-of-life** badges on Elastic {{infer-cap}} Service models and the **Feature settings** page, with callouts when assigned models are deprecated or past end of life [#268083]({{kib-pull}}268083).
* Restructure **Feature settings** with **Use AI features**, **Global model**, and **Feature specific models** toggles and clearer save validation [#266184]({{kib-pull}}266184).
* Improve the **Add inference endpoint** and **Edit inference endpoint** flyouts with clearer task-type selection, always-visible endpoint ID, and a footer **Save** button that remains unavailable until the form passes validation [#262143]({{kib-pull}}262143).
* Hide the {{es}} service provider from the **Add inference endpoint** flyout on the **External Inference** page [#261851]({{kib-pull}}261851).
* Prefer Jina Embeddings v5 when installing **Elastic documentation** on Elastic {{infer-cap}} Service, with ELSER as a fallback [#275461]({{kib-pull}}275461).
* Add **Token usage tracking** for {{infer}} calls, and install a token usage dashboard when you enable the setting in **GenAI Settings** [#260956]({{kib-pull}}260956).
* Add `SPARKLINE` to the recommended {{esql}} query for **Identify patterns** in Log Pattern Analysis [#269438]({{kib-pull}}269438).
* Add model memory estimation to the edit-job flyout for anomaly detection and data frame analytics jobs, with **Apply** on **Model memory limit** [#266590]({{kib-pull}}266590).
* Route anomaly detection and data frame analytics feedback through the shared **Give feedback** experience with ML-specific questions [#265015]({{kib-pull}}265015).
* Restore **Start deployment** and **Update deployment** for rerank trained models, and tailor the deployment flyout for rerank models [#261119]({{kib-pull}}261119).

**Workflows**:
* Integrate Agent Builder into the Elastic Workflows YAML editor: open the sidebar automatically with **What do you want to automate?**, and align workflow attachment and diff previews with the editor [#276297]({{kib-pull}}276297) [#275765]({{kib-pull}}275765) [#278343]({{kib-pull}}278343).
* Add human-in-the-loop approval and external input steps to approve, reject, or submit structured input in {{kib}} or through signed links and Slack notifications [#275273]({{kib-pull}}275273).
* Add a built-in Agent Builder tool to list recent workflow runs without an execution ID [#269335]({{kib-pull}}269335).
* Add a `cases.removeTags` workflow step to remove tags from a case in one step [#268465]({{kib-pull}}268465).
* Add a `cases.pushCases` workflow step to push cases to their external connectors [#267539]({{kib-pull}}267539).
* Add case workflow triggers so workflows can start when cases are created, updated, change status, receive attachments, or receive comments [#257284]({{kib-pull}}257284).
* Make Elastic Workflows version history generally available, recording every save so you can compare versions and restore a previous definition [#276311]({{kib-pull}}276311).
* Add a `queue` concurrency strategy so excess runs wait in a durable backlog until a slot opens, with configurable `queue-size` and `queue-ttl` [#268596]({{kib-pull}}268596).
* Add a date range filter when you select a historical workflow or step execution for replay or testing [#266706]({{kib-pull}}266706).
* Show a read-only workflow graph in the editor when **Elastic Workflows: Experimental Features** is enabled in **Advanced Settings** [#276383]({{kib-pull}}276383).
* Sort the **Name** and **Enabled** columns in the Elastic Workflows list [#271286]({{kib-pull}}271286).
* Add optional descriptions to `ai.classify` step categories to provide richer classification context [#271134]({{kib-pull}}271134).
* Support built-in JSON Schema input types with `$ref: '#/kibana/definitions/<id>'` in workflow YAML for validation, autocomplete, and automatically filled manual-run inputs [#270006]({{kib-pull}}270006).
* Combine **Triggers** and **Steps** into one **Triggers and Steps** column in the workflows list [#269454]({{kib-pull}}269454).
* Add go-to-definition in the workflow YAML editor for template references to steps, inputs, constants, and variables [#259339]({{kib-pull}}259339).
* Make the `search.rerank` workflow step available across {{kib}} deployments so you can reorder documents by relevance using a rerank {{infer}} endpoint [#263706]({{kib-pull}}263706).

### Fixes [kibana-9.5.0-fixes]

**Elastic Agent Builder**:
* Fix agent reasoning appearing in a collapsible panel instead of inline, and fix tables and attachments not rendering correctly in step text [#272967]({{kib-pull}}272967).
* Fix attachments from one Agent Builder conversation appearing in the next, and improve **Add to chat** attachment handling [#273017]({{kib-pull}}273017).
* Fix a stray vertical delimiter beside attachment titles in Agent Builder chat [#276018]({{kib-pull}}276018).
* Fix the missing loading state for inline attachments while Agent Builder is still streaming the attachment [#264408]({{kib-pull}}264408).
* Fix **Conversation not found** errors when you send the first message in a new Agent Builder conversation [#270597]({{kib-pull}}270597).
* Fix the converse API returning `500` instead of the correct status when {{infer}} fails, including `404` for unknown endpoints and `410` for deprecated models [#266147]({{kib-pull}}266147).
* Fix Agent Builder metadata indexing failures caused by stale field mappings after schema changes [#263754]({{kib-pull}}263754).
* Fix **Manage components** resetting your selected agent to the default when you collapse the panel [#263044]({{kib-pull}}263044).
* Fix agent execution returning `500` instead of `403` when connector privileges are missing [#267329]({{kib-pull}}267329).
* Fix the inability to remove all tools from an agent, including auto-included tools, when Elastic capabilities are turned off [#264632]({{kib-pull}}264632).
* Fix {{esql}} query escaping when Agent Builder generates dashboard visualizations, so patterns such as `GROK` work correctly [#272493]({{kib-pull}}272493).

**Alerting and cases**:
* Fix custom fields and templates missing from the redesigned **Case settings** page when case templates are turned off [#280215]({{kib-pull}}280215).
* Fix case viewing and saving after the applied template is deleted, and stop the **Apply template** modal from loading indefinitely [#278716]({{kib-pull}}278716).
* Fix applying a case template failing when its required fields need values by validating them in the confirmation modal before saving [#278499]({{kib-pull}}278499).
* Fix template resolution from the wrong case owner in `cases.createCaseFromTemplate` [#268719]({{kib-pull}}268719).
* Fix the case file upload modal showing byte-based size limits and unclear unsupported-file errors [#277567]({{kib-pull}}277567).
* Fix attachment removal activity titles always showing "removed comment" instead of the attachment type [#277037]({{kib-pull}}277037).
* Fix **Save and return** from **Lens** in the case markdown editor not updating the comment [#275117]({{kib-pull}}275117).
* Fix filters and queries being dropped when you add a **Lens** visualization to a case [#279532]({{kib-pull}}279532).
* Fix observable auto-extraction when alerts are added through the case comments API [#274969]({{kib-pull}}274969).
* Fix pushing a case to an external connector not marking all attachments as pushed [#274451]({{kib-pull}}274451).
* Fix phrase search in the **All Cases** search bar so quoted phrases match exactly [#266827]({{kib-pull}}266827).
* Fix {{esql}} query rules grouping alerts incorrectly when `STATS ... BY` uses inline column renames or unnamed expressions [#277293]({{kib-pull}}277293).
* Fix {{esql}} query rules silently rewriting saved queries during execution [#275231]({{kib-pull}}275231).
* Fix {{esql}} query rule recovery actions missing source field values from the active alert [#274686]({{kib-pull}}274686).
* Fix the **Stack alerts** page running two searches on load when filter controls are present [#271441]({{kib-pull}}271441).
* Fix rules with large action parameter payloads failing to save or upgrade [#269467]({{kib-pull}}269467).
* Fix rule query tests running the wrong query when the active tab is **Base** or **Recovery** [#275853]({{kib-pull}}275853).
* Fix alert and rule mute, unmute, snooze, and unsnooze actions requiring connector execution privileges [#273392]({{kib-pull}}273392).
* Fix delayed alerts graduating to active without expected fields such as `kibana.alert.reason` [#266012]({{kib-pull}}266012).
* Fix rule updates leaving a stale API key on the saved rule when the key should be cleared [#263887]({{kib-pull}}263887).
* Fix **{{rules-ui}}** appearing in global search when you have alerts access but not rules access [#278895]({{kib-pull}}278895).
* Fix alerts-as-data index template updates failing when system-managed template metadata is present [#262534]({{kib-pull}}262534).
* Fix the alerts-as-data setup overriding an index's total fields limit that was already set to a higher value [#277402]({{kib-pull}}277402).
* Fix the public **Find rules** and **Get rule** APIs so documented response fields are returned as specified in the OpenAPI spec [#247279]({{kib-pull}}247279).
* Fix the message that confirms removing a custom field from the case configuration. It now says that existing cases keep their values, because removing the field doesn't delete case data [#280506]({{kib-pull}}280506).

**Connectivity**:
* Fix the email connector to reject malformed email addresses before attempting SMTP delivery [#268496]({{kib-pull}}268496).
* Fix the email connector to validate recipients before opening an SMTP connection when no valid **To**, **Cc**, or **Bcc** addresses remain [#256899]({{kib-pull}}256899).
* Fix the **Google Drive** connector failing to find and read files owned by a shared drive [#274303]({{kib-pull}}274303).
* Fix custom TLS verification settings not applying when connectors send HTTPS requests through an HTTP proxy [#269898]({{kib-pull}}269898).
* Fix OAuth client-credentials connectors rejecting valid token responses with HTTP 201 [#276321]({{kib-pull}}276321).
* Fix **Cancel authorization** leaving OAuth connector authorization in a pending state that could still complete after you cancel [#270224]({{kib-pull}}270224).
* Fix the **Figma** and **Notion** connectors returning authorization errors after you authorize them [#262757]({{kib-pull}}262757).

**Dashboards and Visualizations**:
* Fix filtering by selected values in {{esql}} **Lens** charts [#277826]({{kib-pull}}277826).
* Fix filters and drilldowns on {{esql}} **Lens** charts when a column was renamed in the query [#268424]({{kib-pull}}268424).
* Fix the **Lens** {{esql}} query-results accordion freezing the browser tab when results contain a single column [#276423]({{kib-pull}}276423).
* Fix missing-value color mapping in {{esql}} **Lens** XY charts when a split field contains null values [#262217]({{kib-pull}}262217).
* Fix field-variable suggestions when editing {{esql}} controls in **Dashboard** and **Discover** [#273844]({{kib-pull}}273844).
* Fix the {{esql}} control editor flyout closing incorrectly when editing existing **Values from query** controls [#267605]({{kib-pull}}267605).
* Fix case-sensitive wildcard search in {{esql}} control option lists [#266522]({{kib-pull}}266522).
* Fix the Dashboards API returning `400` instead of `500` for server-side transform failures [#272694]({{kib-pull}}272694).
* Fix dashboards with very large numbers of panels or filters failing to load [#271326]({{kib-pull}}271326).
* Fix entire dashboards failing to load when individual panels, filters, or queries are incorrect by dropping only the incorrect content [#270300]({{kib-pull}}270300).
* Fix Discover session dashboard panels failing to load after **Copy to spaces** when references were remapped [#272610]({{kib-pull}}272610).
* Fix **Links** panels causing Dashboards API validation failures [#270230]({{kib-pull}}270230).
* Fix dashboard control API validation failing when control titles are `null` [#268220]({{kib-pull}}268220).
* Fix **Lens** waffle chart legend value settings not round-tripping through the Visualizations API [#269774]({{kib-pull}}269774).
* Fix the Visualizations API returning incorrect legend sizing for **Lens** XY charts with top or bottom legends [#268729]({{kib-pull}}268729).
* Fix the Visualizations API rejecting `rank_by` with `operation: "count"` on terms buckets when no `field` is specified [#268620]({{kib-pull}}268620).
* Fix default colored badges missing color when data table columns are created through the Visualizations API [#268425]({{kib-pull}}268425).
* Fix the Visualizations API rejecting unsupported pipeline operations for **Lens** gauge `min`, `max`, and `goal` metrics [#268168]({{kib-pull}}268168).
* Fix **Lens** gauge color stops extending beyond configured ranges or losing palette continuity in the Visualizations API, and keep out-of-range values colored for named palettes with user-defined bounds [#272123]({{kib-pull}}272123) [#279918]({{kib-pull}}279918).
* Fix ad hoc data view resolution for **Lens** XY annotation layers created through the Visualizations API [#281079]({{kib-pull}}281079).
* Fix dashboard PDF exports using a stale time range after you change the time picker when the dashboard does not save the time range [#278262]({{kib-pull}}278262).
* Fix **Canvas** tables exceeding the 10,000-row limit from large `createTable` expressions [#276502]({{kib-pull}}276502).
* Fix **Canvas** autoplay not advancing past the first page [#272619]({{kib-pull}}272619).
* Fix **Canvas** autoplay skipping pages after slides are added or removed [#268398]({{kib-pull}}268398).
* Fix keyboard focus not returning to the panel action that opened a dashboard panel settings flyout when the flyout closes [#276475]({{kib-pull}}276475).
* Fix a startup crash on upgrade when a preserved `node.options` file is present [#276284]({{kib-pull}}276284).
* Fix extra horizontal padding in the **Lens** dimension editor, including the **Collapse by** row [#275993]({{kib-pull}}275993).
* Fix the filter popover showing a discard-changes prompt when closing the chip menu during dashboard **Save** [#275987]({{kib-pull}}275987).
* Fix the dashboard filter quick-actions popover remaining open over the panel edit flyout after you select **Edit filters** [#264620]({{kib-pull}}264620).
* Fix invisible field names in the **Lens** field picker in dark mode [#275785]({{kib-pull}}275785).
* Fix dashboards failing to load when **Defer loading panels below "the fold"** is enabled by leaving the setting visible but inactive in **Advanced Settings** [#275632]({{kib-pull}}275632).
* Fix **Save and return** for **Maps** visualizations opened from the **Visualize** library [#274002]({{kib-pull}}274002).
* Fix dashboard filters not being applied after you collapse a section that was expanded on initial load [#272751]({{kib-pull}}272751).
* Fix **Lens** legacy metric chart colors not updating with live data when using non-custom palettes [#275203]({{kib-pull}}275203).
* Fix **Lens** metric text color so values outside the color-by-value range stay readable against the background [#280816]({{kib-pull}}280816).
* Fix **Markdown** panels appearing in the **Add from library** flyout when a tag filter is applied [#269228]({{kib-pull}}269228).
* Fix the unavailable **Save** tooltip in the **Lens** edit flyout not receiving keyboard focus [#268003]({{kib-pull}}268003).
* Fix **Save to library** failing silently when a visualization title already exists [#266493]({{kib-pull}}266493).
* Fix **Lens** XY axis ticks ignoring the **Decimals** number-formatter setting [#265529]({{kib-pull}}265529).
* Fix missing tick values on percentage Y axes configured with fewer than two decimal places [#279489]({{kib-pull}}279489).
* Fix related dashboard panels staying blurred while you edit a pinned control [#263737]({{kib-pull}}263737).
* Fix dashboard state overrides persisting after a full page reload when navigating via a locator [#262695]({{kib-pull}}262695).
* Fix visualizations saved to the current dashboard from chat not appearing until you refresh the page [#262107]({{kib-pull}}262107).
* Fix the help-button tooltip on dashboard **Markdown** editors so it opens below the button and no longer covers the preview toggle [#261596]({{kib-pull}}261596).

**Data ingestion and {{fleet}}**:
* Fix `POST /internal/fleet/reset_preconfigured_agent_policies/{id}` returning `404` before the reset completes on deployments where space awareness is turned off and agent policies use legacy saved object types [#276742]({{kib-pull}}276742).
* Fix a cleared SSL/TLS private key secret repopulating with its previous value when you reopen a Fleet Server host on the {{fleet}} **Settings** page after saving [#275693]({{kib-pull}}275693).
* Fix integration policy updates redeploying agents even when `bumpRevision: false` is set [#275626]({{kib-pull}}275626).
* Fix preconfigured {{fleet}} proxies being rewritten on every setup, which needlessly bumped every dependent agent policy [#281059]({{kib-pull}}281059).
* Fix package installs and upgrades failing with an `ambiguous_conflict` error caused by orphaned duplicate saved objects in a space [#275552]({{kib-pull}}275552).
* Fix integration alerting assets (rule templates, alert rules, inactivity monitoring) not being created or updated correctly when a package is installed or reinstalled in a {{kib}} space other than the original installation space [#274894]({{kib-pull}}274894).
* Fix broken {{kib}} asset references in the integration **Assets** tab when an integration is reinstalled or upgraded from a different space than the original installation space [#271800]({{kib-pull}}271800).
* Fix the {{fleet}} UI blocking one-way TLS for {{ls}} outputs by requiring **Client SSL certificate** and **Client SSL certificate key** only when you configure mTLS [#275453]({{kib-pull}}275453).
* Fix the agentless enrollment flyout for content connector integrations to show a connector configuration link instead of waiting for incoming data that cannot arrive until the connector is set up [#274832]({{kib-pull}}274832).
* Fix integration rollback leaving agents assigned to stale version-specific policies [#274463]({{kib-pull}}274463).
* Fix the **Add Fleet Server** onboarding continuing to show after the Fleet Server agent moves to a version-specific policy [#281092]({{kib-pull}}281092).
* Fix the agent policy filter on the **Agents** list returning no agents for version-specific policies [#281195]({{kib-pull}}281195).
* Fix slow {{fleet}} setup on deployments with many configured outputs [#273848]({{kib-pull}}273848).
* Fix slow {{fleet}} setup on deployments with many agent policies [#272604]({{kib-pull}}272604).
* Fix bulk agent action requests timing out on large deployments [#273679]({{kib-pull}}273679).
* Fix agent policy deployment timeouts when deploying thousands of policies [#272932]({{kib-pull}}272932).
* Fix the agent upgrade action hanging indefinitely when `https://www.elastic.co/api/product_versions` is unreachable, and add `xpack.fleet.productVersionsApiTimeoutMs` with a default of 60 seconds [#272715]({{kib-pull}}272715).
* Fix slow agent policy list responses when agent counts are included [#272429]({{kib-pull}}272429).
* Fix saving a {{fleet}} output assigned to many agent policies timing out [#272428]({{kib-pull}}272428).
* Fix integration category filters sticking in place when scrolling the **Integrations** page on mobile [#273499]({{kib-pull}}273499).
* Fix variable leakage and duplication between policy templates in input packages that define multiple policy templates, including incorrect data stream selectors [#273364]({{kib-pull}}273364).
* Fix OpenTelemetry integrations that declare a `storage` extension in a data stream failing to start, including Akamai SIEM [#273330]({{kib-pull}}273330).
* Fix per-integration output overrides for OpenTelemetry integrations, and return a validation error when an unsupported output type is assigned instead of failing silently [#270487]({{kib-pull}}270487).
* Fix missing `.otel` suffix on explicitly named `otelcol` inputs in integration package policies [#269074]({{kib-pull}}269074).
* Fix incorrect agent index permissions for span events stored in logs data streams for OpenTelemetry trace policies, which prevented ingestion into dynamically routed log datasets [#263415]({{kib-pull}}263415).
* Fix OpenTelemetry integration metrics not defaulting to the `time_series` index mode [#281295]({{kib-pull}}281295).
* Fix a crash in the **Integrations** view when a package has no icon [#273191]({{kib-pull}}273191).
* Fix input packages being hidden from the signal type filter in the **Integrations** list by deriving signal types from policy templates when `data_streams` are absent [#272585]({{kib-pull}}272585).
* Fix the agent logging level dropdown on the **Settings** tab not updating after **Reset to policy** is applied, so the displayed level stays in sync with {{fleet}}-polled agent metadata [#271964]({{kib-pull}}271964).
* Fix adding and removing agent tags from the checkbox in the **Agents** list [#279874]({{kib-pull}}279874).
* Fix generated agent policy YAML becoming invalid when an integration policy value contains a double quote (`"`) [#279391]({{kib-pull}}279391).
* Fix multiline configuration values, such as CEL programs, being corrupted in generated agent policy YAML [#271922]({{kib-pull}}271922).
* Fix integration upgrades and reinstalls dropping storage-related package settings [#269080]({{kib-pull}}269080).
* Fix the agent enrollment **Confirm incoming data** step timing out for integrations that ingest backdated data by checking `event.ingested` instead of `@timestamp` [#268224]({{kib-pull}}268224).
* Fix {{fleet}} agent policy background tasks, such as unenrolling inactive agents, failing on deployments with many agent policies [#267285]({{kib-pull}}267285).
* Fix a blank **Assets** tab after installing an integration knowledge base for an input package [#266841]({{kib-pull}}266841).
* Fix multi-value secret variables showing as cleartext inputs in integration policy forms [#266823]({{kib-pull}}266823).
* Fix incorrect controls for installing and adding an integration on the integration detail page when viewing package versions other than the installed or latest version [#266513]({{kib-pull}}266513).
* Fix integrations disappearing when you change category or setup method filters on the **Integrations** page after loading the page with a filter set in the URL [#266384]({{kib-pull}}266384).
* Fix {{agent}} health failures when TLS certificate file paths in {{fleet}} settings contain whitespace [#266365]({{kib-pull}}266365).
* Fix YAML downloaded from the agent enrollment flyout truncating at `#` characters by URL-encoding the `data:` URI payload [#264083]({{kib-pull}}264083).
* Fix installed integration policy counts showing `0` after upgrading from 8.x [#263717]({{kib-pull}}263717).
* Fix the output selector remaining available for managed agent policies in the integration policy edit form [#263494]({{kib-pull}}263494).
* Fix the auto-install content packages task downgrading packages when the registry lists an older stable version than the installed preview version [#262509]({{kib-pull}}262509).
* Fix {{fleet-server}} diagnostic bundle downloads when `elasticsearch.compression: true` is set in `kibana.yml` [#262394]({{kib-pull}}262394).

**Data management**:
* Fix the **IP Location** processor in **Ingest pipelines** saving the wrong `database_file` and showing duplicate selections when a local database filename matches a managed database label [#265740]({{kib-pull}}265740).
* Fix an **Index Management** crash when you assign a rollover lifecycle policy to an index without aliases [#277815]({{kib-pull}}277815).
* Fix **Component templates** in **Index Management** requiring `manage_index_template` when `cluster:monitor` is sufficient [#263883]({{kib-pull}}263883).
* Fix **Index templates** in **Index Management** requiring `manage_index_template` when `cluster:monitor` is sufficient [#263650]({{kib-pull}}263650).
* Fix screen reader announcements when you toggle **Include stats** on the **Index Management** **Data streams** tab [#261911]({{kib-pull}}261911).
* Fix the **Transforms** details view to list all source indices when a transform uses multiple source indices [#261875]({{kib-pull}}261875).
* Fix managed {{data-sources}} being deletable from {{stack-manage-app}} and the data view detail page [#270608]({{kib-pull}}270608).
* Fix the time field remaining selected in the **Create data view** flyout after you switch to an index pattern without a time field [#262001]({{kib-pull}}262001).
* Fix follower index selections not clearing after you pause, resume, or unfollow an index in **Cross-Cluster Replication** [#273576]({{kib-pull}}273576).
* Fix the geo point degrees, minutes, seconds field format distorting coordinates very close to zero [#281336]({{kib-pull}}281336).

**Developer tools**:
* Fix **Dev Tools Console** variable substitution when a variable appears inside a larger string value in a request body [#266418]({{kib-pull}}266418).
* Fix **Dev Tools Console** requests that combine comments with triple-quote strings, which previously failed with `x_content_e_o_f_exception` [#277259]({{kib-pull}}277259).
* Fix a Windows-specific **Dev Tools Console** editor issue that could corrupt multi-line edited text after refresh [#277007]({{kib-pull}}277007).
* Fix the **Dev Tools Console** response copy action silently failing to copy output [#276365]({{kib-pull}}276365).
* Fix **Dev Tools Console** autocomplete matching the wrong API endpoint when a URL matches both a literal path and a parameterized one [#276239]({{kib-pull}}276239).
* Fix **Dev Tools Console** autocomplete not suggesting mapping options for nested objects and multi-fields [#278508]({{kib-pull}}278508).
* Fix **Dev Tools Console** {{esql}} source autocomplete repeatedly fetching the source list on every keystroke [#275535]({{kib-pull}}275535).
* Fix **Dev Tools Console** autocomplete in filter context to suggest query DSL instead of obsolete {{es}} 1.x filter DSL [#272907]({{kib-pull}}272907).
* Fix **Dev Tools Console** requests missing from the `elasticsearch.query` debug log and proxied requests failing when `elasticsearch.hosts` includes a URL path prefix [#271562]({{kib-pull}}271562).
* Fix **Dev Tools Console** HTTP method autocomplete so **GET** appears before **DELETE** on an empty request line [#270787]({{kib-pull}}270787).
* Fix **Dev Tools Console** accepting malformed HTTP methods such as `GETT` and `POSTS` as valid request lines [#270479]({{kib-pull}}270479).

**Discover**:
* Fix exponential histogram fields with unit metadata rendering incorrectly in the Discover table [#279776]({{kib-pull}}279776).
* Fix Discover blocking when canceling a long-running {{esql}} asynchronous query times out [#277242]({{kib-pull}}277242).
* Fix Discover {{esql}} document summary hiding fields when null values incorrectly count toward `discover:maxDocFieldsDisplayed` [#273610]({{kib-pull}}273610).
* Fix computed-field formatting, the time column, and document viewer types for cascaded {{esql}} documents in Discover [#268892]({{kib-pull}}268892).
* Fix drilldowns from grouped time series (`TS`) {{esql}} query results in Discover [#280580]({{kib-pull}}280580).
* Fix the expanded document changing after refresh in {{esql}} Discover [#268328]({{kib-pull}}268328).
* Fix stale **Inspect** requests when switching Discover layouts that drop charts or metric grids [#275901]({{kib-pull}}275901).
* Fix the **Extend** action icon not remaining visible in dark mode in **Background searches** [#272754]({{kib-pull}}272754).
* Fix false unsaved-changes state when a saved Discover tab has an empty `sort` array [#269018]({{kib-pull}}269018).
* Fix Discover **Patterns** and **Field statistics** tabs crashing on KQL parse errors [#268150]({{kib-pull}}268150).
* Fix slow KQL parsing for long whitespace runs, and restore autocomplete after `NOT` [#266512]({{kib-pull}}266512).
* Fix **Save as** replacing an existing Discover panel when returning to a dashboard [#266406]({{kib-pull}}266406).
* Fix tab URL state leaking to other apps when you leave Discover during save-to-dashboard navigation [#262929]({{kib-pull}}262929).
* Fix control rendering regressions in Discover [#267886]({{kib-pull}}267886).
* Fix CSV reports from Discover and dashboard saved-search panels failing when {{esql}} queries use control variables [#277916]({{kib-pull}}277916).
* Fix Discover CSV exports to use the session absolute time range so exported data matches what you see on screen [#255005]({{kib-pull}}255005).

**{{product.observability}} solution**:
For the {{product.observability}} 9.5.0 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.5.0 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{es}} solution**:
* Fix missing translations on the {{es}} solution getting started page [#272397]({{kib-pull}}272397).
* Fix behavioral analytics collection names exceeding 1024 characters [#266225]({{kib-pull}}266225).
* Fix **Content Connectors** appearing in {{stack-manage-app}} without the required access [#271709]({{kib-pull}}271709).
* Fix **Content Connectors** detail tabs and post-creation navigation returning 404 when {{kib}} uses a base path or space prefix [#269571]({{kib-pull}}269571).
* Fix query rules API routes accepting oversized arrays [#265495]({{kib-pull}}265495).
* Fix the Search Applications document explorer rendering HTML markup from field snippets [#265319]({{kib-pull}}265319).

**{{esql}} editor**:
* Fix inline documentation rendering in the {{esql}} editor [#279135]({{kib-pull}}279135).
* Fix {{esql}} validation errors appearing after you cancel a query in the {{esql}} visualization editor [#277975]({{kib-pull}}277975).
* Fix {{esql}} editor crashes after you cancel a query and select a footer error [#270603]({{kib-pull}}270603).
* Fix save failures when a **text** field in the **Lookup Index** editor contains JSON-like strings such as `{}` [#276693]({{kib-pull}}276693).
* Fix object-field editing in the **Lookup Index** editor when you use dot notation in column names [#273303]({{kib-pull}}273303).
* Fix autocomplete positioning when the cursor is on a new line in the {{esql}} editor [#275981]({{kib-pull}}275981).
* Fix the `TO_TEXT` quick fix in the {{esql}} editor [#275694]({{kib-pull}}275694).
* Fix false validation errors for `ip` and `version` fields used with `IN` and string literals [#274943]({{kib-pull}}274943).
* Fix missing or truncated warning underlines in the {{esql}} editor [#274805]({{kib-pull}}274805).
* Fix broken KQL autocomplete suggestions in {{esql}} `WHERE` clauses [#273931]({{kib-pull}}273931).
* Fix **Shift+Enter** accepting autocomplete instead of inserting a new line in the {{esql}} editor, and add a **New line** suggestion [#272669]({{kib-pull}}272669).
* Fix false validation errors when `null` appears in `CASE()` result values [#269051]({{kib-pull}}269051).
* Fix multi-line field-conflict errors displaying incorrectly in the {{esql}} editor [#268840]({{kib-pull}}268840).
* Fix stale column metadata requests after you close the {{esql}} editor [#267237]({{kib-pull}}267237).
* Fix {{esql}} editor autocomplete suggesting the wrong columns after the `TS_INFO` and `METRICS_INFO` commands [#280524]({{kib-pull}}280524).
* Fix {{esql}} editor autocomplete suggesting the wrong columns after the `PROMQL` command [#280538]({{kib-pull}}280538).
* Fix **Command-Enter** and **Control-Enter** running a stale query in the {{esql}} editor [#266242]({{kib-pull}}266242).
* Fix server-side validation errors not appearing in {{esql}} control flyouts [#263020]({{kib-pull}}263020).

**{{kib}} platform**:
* Fix the reporting job flyout showing **Kibana version: 7.14.0** when API jobs omit a version [#275469]({{kib-pull}}275469).
* Fix user avatar and tooltip to show the effective run-as user, not the proxy user, on reverse-proxy `run_as` deployments [#271314]({{kib-pull}}271314).
* Fix missing modal and popover ARIA labels in **Console**, **Index Management**, and **Snapshot and Restore** [#269652]({{kib-pull}}269652).
* Fix date conversion in the Files share service [#265131]({{kib-pull}}265131).
* Fix Files blob downloads returning the wrong file kind [#274783]({{kib-pull}}274783).
* Fix API key flyout layout at narrow widths [#263858]({{kib-pull}}263858).
* Fix yellow health on single-node clusters for {{kib}}-managed indices by setting `auto_expand_replicas` [#263096]({{kib-pull}}263096).
* Fix the inability to clear a space color and restore the auto-generated default [#261826]({{kib-pull}}261826).
* Fix leading and trailing whitespace in space names on create and update [#261016]({{kib-pull}}261016).
* Fix **Index Management** component template selection so inactive rows are not keyboard-focusable and template badges have meaningful screen reader labels [#260719]({{kib-pull}}260719).
* Fix the JSON logger printing numbered scalar meta keys that inflated field mappings in monitoring clusters [#256233]({{kib-pull}}256233).
* Fix **Advanced Settings** search adding a browser history entry on every keystroke [#266278]({{kib-pull}}266278).
* Fix focus feedback and small-viewport layout in the technical-preview date range picker in Discover and Dashboards [#266185]({{kib-pull}}266185).
* Fix the `roundRelativeTime` advanced setting rounding only the start of a relative time range instead of both bounds [#280105]({{kib-pull}}280105).

**Machine learning and {{infer}}**:
* Fix **Model Management** disappearing from the menu when you have only the **{{infer-cap}} Endpoints** privilege [#271988]({{kib-pull}}271988).
* Fix the cursor jumping to the end of the field when you edit an inference endpoint ID [#280894]({{kib-pull}}280894).
* Fix legacy `.gp-llm-v2*` and `.rainbow-sprinkles*` {{infer}} endpoints appearing in {{kib}} UIs [#267452]({{kib-pull}}267452).
* Fix space-aware {{infer}} model lists so feature connector pickers match per-space **Feature settings** instead of the default space [#266517]({{kib-pull}}266517).
* Fix missing save confirmation toasts after saving default model or allow/disallow settings on **Feature settings** [#263768]({{kib-pull}}263768).
* Fix default AI connector changes on **Feature settings** not taking effect until a full page refresh [#262679]({{kib-pull}}262679).
* Fix {{infer}} plugin APIs accepting oversized arrays [#265518]({{kib-pull}}265518).
* Fix the **Model author** group-by option appearing on external {{infer}} endpoint lists [#264761]({{kib-pull}}264761).
* Fix an extra comma in the **External Inference** page description [#263769]({{kib-pull}}263769).
* Fix **Single Metric Viewer** dashboard PDF/PNG exports that captured too early or showed "No results found" [#278269]({{kib-pull}}278269).
* Fix chart markers in **Single Metric Viewer** that were hidden for sparse single-point data [#263632]({{kib-pull}}263632).
* Fix product documentation installation when `xpack.productDocBase.artifactRepositoryProxyUrl` was silently ignored [#274646]({{kib-pull}}274646).
* Fix **Elastic documentation** installation failures during {{infer}} scale-up, and clarify error messages in **GenAI Settings** [#270005]({{kib-pull}}270005).
* Fix ARM ELSER {{infer}} endpoint selection during **Elastic documentation**, OpenAPI spec, and **Security Labs** installation [#266234]({{kib-pull}}266234).
* Fix **Elastic documentation** installation failing when the selected artifact version is unavailable by falling back to an earlier version [#265116]({{kib-pull}}265116).
* Fix an error toast on the ML overview **Memory usage** section when you lack ML node permissions, and show **Manage jobs** shortcuts when you have a read-only role [#273898]({{kib-pull}}273898).
* Fix file upload creating a data view when you lack index-pattern save privileges [#268167]({{kib-pull}}268167).
* Fix missing anomaly actions on the single metric chart in **Anomaly Explorer** [#263925]({{kib-pull}}263925).
* Fix the {{anomaly-job}} wizard so JSON edits on any step update the wizard controls [#263117]({{kib-pull}}263117).
* Fix the anomaly detection, data frame analytics, and trained model saved object APIs denying access to users who hold only a subset of the required privileges [#276936]({{kib-pull}}276936).
* Fix the annotation and anomaly results APIs not enforcing job-level space access [#277197]({{kib-pull}}277197).
* Fix the checkbox for applying an annotation to a single series not resetting when you edit an existing annotation [#279875]({{kib-pull}}279875).
* Fix the prebuilt authentication anomaly detection jobs failing on non-Windows logs that lack the Windows `LogonType` field [#278500]({{kib-pull}}278500).

**Workflows**:
* Fix Elastic Workflows version history failing to record changes on newly provisioned clusters when {{es}} is temporarily unavailable [#278387]({{kib-pull}}278387).
* Fix workflow graph nodes and their detail flyouts displaying machine-readable step names [#277550]({{kib-pull}}277550).
* Fix workflow exports dropping comments, commented-out steps, or the workflow's enabled state [#277041]({{kib-pull}}277041).
* Fix workflow imports failing when IDs conflict with soft-deleted workflows or workflows in other spaces [#277042]({{kib-pull}}277042).
* Fix `foreach` steps failing when a large guarded step output leaves memory between the `if:` guard and loop entry [#278188]({{kib-pull}}278188).
* Fix `foreach` steps failing to restore earlier step output used by their source expressions [#270089]({{kib-pull}}270089).
* Fix blank items in `foreach` loops when source step output is no longer in memory [#273515]({{kib-pull}}273515).
* Fix scheduled trigger insertion in the workflow YAML editor so triggers land in the top-level `triggers` section with correct formatting [#277976]({{kib-pull}}277976).
* Fix invalid workflows showing **Untitled Workflow** instead of the YAML `name` [#277268]({{kib-pull}}277268).
* Fix **Edit** opening a read-only editor for managed workflows instead of showing **Managed workflows cannot be edited** [#276659]({{kib-pull}}276659).
* Fix recent execution timestamps showing **1 month ago** for runs only a few days old when the calendar month changes [#275877]({{kib-pull}}275877).
* Fix `while` loops failing when a condition references earlier step output larger than 10 KB [#275041]({{kib-pull}}275041).
* Fix HTTP workflow steps failing after connector request options were renamed [#270978]({{kib-pull}}270978).
* Fix workflow conditions crashing when a KQL field path traverses a non-object value [#273534]({{kib-pull}}273534).
* Fix the workflow executions list API returning `500` when execution documents in {{es}} are very large [#274177]({{kib-pull}}274177).
* Fix YAML reformatting when you turn **Enable** on or off in the workflow editor [#273930]({{kib-pull}}273930).
* Fix scheduled workflows continuing to run after deletion [#271610]({{kib-pull}}271610).
* Fix **Actions** menu row spacing and dividers in the workflow YAML editor [#271409]({{kib-pull}}271409).
* Fix the missing **Tags** column in the workflows list, and align trigger and step icons in **Triggers and Steps** [#270970]({{kib-pull}}270970).
* Fix Liquid `for` loop validation and autocompletion in the workflow YAML editor, including folded block scalars [#270596]({{kib-pull}}270596).
* Fix sort validation for `elasticsearch.search` workflow steps so body-style `sort` objects validate correctly [#269687]({{kib-pull}}269687).
* Fix workflow validation requiring `with` for steps that have no required parameters [#269047]({{kib-pull}}269047).
* Fix connector response size limit error messages, and honor step-level `max-step-size` for spec connector downloads [#268591]({{kib-pull}}268591).
* Fix swapped summary and description text for registered workflow steps such as `data.*` steps in autocomplete and Agent Builder tools [#267290]({{kib-pull}}267290).
* Fix slow workflow template rendering for workflows with large step outputs [#265027]({{kib-pull}}265027).
* Fix connector and step icons in the workflows list showing the generic plugs fallback [#263880]({{kib-pull}}263880).
* Fix the `max-step-size` setting of the `ai.agent` workflow step being ignored for streamed completions, which could fail large responses with a maximum content length error [#275842]({{kib-pull}}275842).

## 9.4.10 [kibana-9.4.10-release-notes]

### Fixes [kibana-9.4.10-fixes]

**Alerting and cases**:
* Fix the rules list failing to load when one or more rules can't be loaded correctly. The list now leaves those rules out and shows a warning [#300110]({{kib-pull}}300110).

**Data management**:
* Fix `400` errors when you create or fetch {{data-sources}} with `allowNoIndex: true` whose title targets a remote cluster that doesn't exist. The create request returned the error even though {{kib}} saved the data view [#299790]({{kib-pull}}299790).

**{{product.observability}} solution**:
For the {{product.observability}} 9.4.10 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.4.10 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix `bin/kibana-plugin install` finishing before the last file in the plugin archive is fully written, which could leave the installed plugin directory with that file missing or empty [#301845]({{kib-pull}}301845).

% !!DEFERRED!! Workflows. Not in the latest BC (9.4.10-513dc4d8, built from 72893353); the backport merged after the BC was cut. Re-verify against the next BC.
% * Fix workflows that you overwrite in bulk, for example when you import over existing workflows, continuing to run on their previous schedule when the new version has no scheduled trigger or is disabled [#302861]({{kib-pull}}302861).

## 9.4.9 [kibana-9.4.9-release-notes]

:::{important}
The 9.4.9 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.4.9-features-enhancements]

**Elastic Agent Builder**:
* Add options to include frozen tier data in Agent Builder tools. Frozen tier data stays excluded unless you opt in [#297481]({{kib-pull}}297481), [#299437]({{kib-pull}}299437).

**Data ingestion and {{fleet}}**:
* Sort agent policies alphabetically in the **Assign new policy to agent** modal [#296067]({{kib-pull}}296067).

**{{es}} solution**:
* Clarify in the Salesforce connector's document-level security tooltip that access applies per object type, not per record [#297728]({{kib-pull}}297728).

### Fixes [kibana-9.4.9-fixes]

**Elastic Agent Builder**:
* Fix bulk import not letting you select MCP tools that have no description [#300886]({{kib-pull}}300886).

**Alerting and cases**:
* Fix rules creating duplicate alerts, and leaving the original alerts active, when a rule run stops before it saves its state [#293521]({{kib-pull}}293521).
* Fix rules and background tasks silently stopping for several minutes when a concurrent update prevents their completed run from being recorded [#295415]({{kib-pull}}295415).
* Fix recurring tasks with rrule schedules running the same occurrence twice, or getting stuck after a timeout [#297486]({{kib-pull}}297486).

**Dashboards and Visualizations**:
* Fix the dashboard top menu and **Edit** button not appearing in embedded dashboards when `show-top-menu=true` is set [#299599]({{kib-pull}}299599).
* Fix Lens metric panels failing to render when filters return no results and dynamic coloring uses a maximum dimension [#297429]({{kib-pull}}297429).

**Data ingestion and {{fleet}}**:
* Fix an agent policy showing an outdated minimum {{agent}} version after you upgrade several integration policies at once [#294439]({{kib-pull}}294439).
* Fix integration policy edits not reaching {{agent}} for packages that declare their {{agent}} version requirement in the package manifest [#296354]({{kib-pull}}296354).
* Fix agents enrolled by an older {{fleet-server}} being left on a deleted version-specific agent policy [#295107]({{kib-pull}}295107).
* Fix managed integration policy upgrades redeploying the agent policy once per integration policy, which slowed upgrades and could stall them when the Elastic Package Registry is unreachable [#294411]({{kib-pull}}294411).
* Fix integrations that default to agentless deployment saving an agent-based policy when the integration also has a cloud connector option [#299039]({{kib-pull}}299039).
* Fix deleting an agent policy silently leaving its ID in shared integration policies. The delete now fails with an error that explains the cause [#300189]({{kib-pull}}300189).
* Fix {{fleet}} bulk agent action APIs not validating the `agents` input consistently. Invalid input now returns a `400` error instead of running the action [#299837]({{kib-pull}}299837).

**Data management**:
* Fix the runtime field editor ignoring **Save** when you edit a field's script while the preview is still updating [#294753]({{kib-pull}}294753).
* Fix the runtime field editor discarding the script when you change the field type to or from `composite` [#299025]({{kib-pull}}299025).
* Fix saved object labels showing "index patterns" instead of "data views" when you copy a dashboard that references data views in another space [#297621]({{kib-pull}}297621).

**Discover**:
* Fix Discover showing an invalid time range from the URL instead of falling back to the default time range [#290358]({{kib-pull}}290358).
* Fix field type icons staying stale in the field list when you recreate an index with a different mapping type for an existing field [#301198]({{kib-pull}}301198).
* Fix the histogram **Breakdown by** button showing a breakdown field that can't be used for the chart [#298832]({{kib-pull}}298832).
* Fix renaming a background search, or extending a search session's expiration, being reverted when the session status updates at the same time [#296401]({{kib-pull}}296401).
* Fix the **Url** field formatter adding an extra `/app` segment to relative URLs that start with a slash when {{kib}} runs behind a base path or in a custom space [#299116]({{kib-pull}}299116).

**{{es}} solution**:
* Fix content connector indexes created from {{kib}} failing to ingest documents with large numeric IDs by mapping the document `id` field as `keyword` [#297711]({{kib-pull}}297711).
* Fix the **Rule ID**, **Metadata field**, and **Values** tooltips on the query rules **Create rule** page not being announced by screen readers in Chrome with VoiceOver [#295021]({{kib-pull}}295021).

**{{product.observability}} solution**:
For the {{product.observability}} 9.4.9 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.4.9 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix tag filters in listing pages, such as the dashboards list, returning no results when a tag name contains an ampersand (`&`) [#297231]({{kib-pull}}297231).
* Fix the Analytics overview page showing the **Ingest your data** section when you can't add data or upload files [#297717]({{kib-pull}}297717).
* Fix paging through the API keys list showing the same API key on more than one page, or leaving a key out [#296117]({{kib-pull}}296117).
* Fix Permissions-Policy violation reports reaching the configured reporting endpoint only for the last directive. Reports for every directive now reach it [#299786]({{kib-pull}}299786).
* Fix {{kib}}'s OpenTelemetry process resource exposing command-line arguments. {{kib}} now records the number of arguments instead [#299043]({{kib-pull}}299043).

**Machine learning and {{infer}}**:
* Fix the data frame analytics audit messages API returning messages for jobs that don't exist in the current {{kib}} space [#297821]({{kib-pull}}297821).
* Fix the {{esql}} field statistics table being left empty when you change the query or time range while statistics are still loading [#298642]({{kib-pull}}298642).

## 9.4.8 [kibana-9.4.8-release-notes]

:::{important}
The 9.4.8 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/t/kibana-9-4-8-9-5-5-security-update-esa-2026-193/390866) for more details.
:::

### Fixes [kibana-9.4.8-fixes]

**Elastic Agent Builder**:
* Fix Agent Builder tools hanging or timing out on data streams that span the frozen tier. Tools now skip frozen tier indices [#292349]({{kib-pull}}292349).

**Alerting and cases**:
* Fix forced rule runs and schedule changes being silently dropped when you request them while the rule is finishing a run [#293492]({{kib-pull}}293492).
* Fix bulk alert tag updates also changing matching alerts in other {{kib}} spaces [#285874]({{kib-pull}}285874).
* Fix Jira Service Management and Opsgenie connector actions failing when the rendered alert message exceeds 130 characters. The connectors now truncate the message instead [#291698]({{kib-pull}}291698).

**Dashboards and Visualizations**:
* Increase the TinyMath expression length limit so longer visualization formulas don't fail [#290314]({{kib-pull}}290314).
* Fix **Go to URL** drilldowns leaving Mustache tokens such as `event.values.[0]` unreplaced in the drilldown name [#290363]({{kib-pull}}290363).

**Data ingestion and {{fleet}}**:
* Fix deleting a managed integration policy leaving the agent listed as active [#290181]({{kib-pull}}290181).
* Fix update and delete of legacy managed integration policies returning HTTP 404 or reporting success while the deployment kept running [#287011]({{kib-pull}}287011).
* Fix agents for Elastic managed integrations enrolled in other {{kib}} spaces appearing in the {{fleet}} **Agents** list [#293142]({{kib-pull}}293142).
* Fix version-specific agent policy assignment failing repeatedly for agent policies in non-default {{kib}} spaces [#293010]({{kib-pull}}293010).
* Fix the {{fleet}} output edit flyout freezing or showing no counts when thousands of agent policies use the output [#291972]({{kib-pull}}291972).
* Fix {{agent}} upgrade and agent policy requests hanging for up to two minutes and failing with a reset connection when {{kib}} can't retrieve the list of available {{agent}} versions [#292788]({{kib-pull}}292788).
* Fix integration upgrades failing when you add a custom analyzer or normalizer to a `@custom` component template after the write index is created. {{fleet}} now rolls over the data stream instead [#291813]({{kib-pull}}291813).
* Fix {{fleet}} installing only the first trained model when an integration package includes several [#290145]({{kib-pull}}290145).
* Fix `ambiguous_conflict` errors on dashboard assets when you install an integration in multiple {{kib}} spaces [#291648]({{kib-pull}}291648).
* Fix installed integration icons rendering as black shapes [#293176]({{kib-pull}}293176).
* Fix the **Edit pipeline** button in the ingest pipeline details flyout moving off-screen when a processor contains a long value [#291000]({{kib-pull}}291000).

**Data management**:
* Fix Index Management moving component templates listed in `ignore_missing_component_templates` to the end of `composed_of` when you edit or clone an index template [#290171]({{kib-pull}}290171).

**Developer tools**:
* Fix Console reporting {{es}} request timeouts as connection failures. Console now explains that the request might still be running and suggests checking its status before you retry [#289481]({{kib-pull}}289481).


**{{es}} solution**:
* Add an **Expand site group members** toggle to SharePoint Online connectors for compact document-level security [#288070]({{kib-pull}}288070).
* Add a **Sync all mail folders** option to the Outlook connector [#291396]({{kib-pull}}291396).
* Fix deleted content connectors remaining in the connectors list [#290859]({{kib-pull}}290859).

**{{product.observability}} solution**:
For the {{product.observability}} 9.4.8 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.4.8 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Hide the **Activate user** action on deactivated users when you have read-only access [#289801]({{kib-pull}}289801).
* Fix a failed audit log write after startup crashing {{kib}}. {{kib}} now reports a degraded state and turns the audit logger off instead [#287360]({{kib-pull}}287360).
* Fix {{kib}} shutting down when the product documentation installer downloads a corrupt or incomplete artifact [#291142]({{kib-pull}}291142).
* Fix PDF and PNG reports using too much memory and failing on memory-constrained instances when you generate them from a wide browser window [#289062]({{kib-pull}}289062).

**Machine learning and {{infer}}**:
* Fix streaming {{infer}} requests returning no content when `elasticsearch.compression` is enabled, which made Agent Builder report an empty response [#290381]({{kib-pull}}290381).
* Fix LLM feature settings listing every connector when you lack inference privileges, instead of only the allowed connectors [#290457]({{kib-pull}}290457).
* Fix LLM resolution failing when you lack the Actions privilege and an {{infer}} endpoint is configured in model settings [#290533]({{kib-pull}}290533).
* Fix the anomaly detection bucket span estimation API accepting an unlimited number of detectors, which could exhaust {{kib}} server resources [#291203]({{kib-pull}}291203).
* Fix the field statistics flyout in the anomaly detection job wizard closing on its own while the wizard validates the job [#292297]({{kib-pull}}292297).

## 9.4.7 [kibana-9.4.7-release-notes]

:::{important}
The 9.4.7 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/t/kibana-8-19-22-9-4-7-9-5-4-security-update-esa-2026-187/390860) for more details.
:::

### Fixes [kibana-9.4.7-fixes]

**Alerting and cases**:
* Fix alerting resource installation using unbounded concurrency, which could exhaust {{kib}} heap when many contexts and namespaces install at once [#287643]({{kib-pull}}287643).
* Fix the **Additional fields** editor on the {{sn-itsm}}, {{sn-sir}}, and Jira connectors rejecting Mustache context variables as invalid JSON [#286578]({{kib-pull}}286578).

**Dashboards and Visualizations**:
* Fix the **Update filter** button being unreachable when the filter editor is taller than the screen [#289163]({{kib-pull}}289163).
* Fix Options list filters stopping after you delete a collapsible dashboard section [#287923]({{kib-pull}}287923).
* Fix Canvas functions API creating data tables with more than 50 columns per row [#287935]({{kib-pull}}287935).
* Fix the Maps timeslider close button registering clicks only on the top quarter of the control [#287441]({{kib-pull}}287441).

**Data ingestion and {{fleet}}**:
* Fix {{fleet}} blocking a package policy save when every enrolled agent is incompatible with the package version, including agents that report a pre-release version. {{fleet}} shows a warning instead of blocking the save [#289596]({{kib-pull}}289596).
* Fix managed integrations appearing in the {{fleet}} **Agents** list when they use a version-specific policy [#289394]({{kib-pull}}289394).
* Fix package policy space assignments becoming stale after you move an agent policy to another {{kib}} space [#288966]({{kib-pull}}288966).
* Fix Elastic Defend metadata transforms accumulating as duplicates in {{es}} across stack upgrades [#288379]({{kib-pull}}288379) [#288902]({{kib-pull}}288902).
* Fix comment-only values in {{fleet}} agent policy advanced YAML settings leaving agents stuck on an outdated policy [#288430]({{kib-pull}}288430).
* Fix stale version-specific {{fleet}} policies remaining after their agent version dropped out of the bounded set, and refresh variants that still have enrolled agents [#287095]({{kib-pull}}287095).
* Fix the version-specific policy icon showing on agents that already meet the policy's version requirements [#287504]({{kib-pull}}287504).
* Fix managed integration orphan cleanup so it respects package-policy ownership and the force flag [#287571]({{kib-pull}}287571).
* Fix {{fleet}} package policies keeping stale secret references after you rotate credentials [#287642]({{kib-pull}}287642).
* Fix slow {{fleet}} outputs fetching on {{fleet}} setup and Integrations UI page load [#287113]({{kib-pull}}287113).

**Data management**:
* Fix classic streams leaving a stale {{es}} data stream mappings override after you remove all field overrides [#288788]({{kib-pull}}288788).

**Developer tools**:
* Fix Console treating request-like lines inside an unterminated triple-quoted string as standalone requests [#287547]({{kib-pull}}287547).
* Fix Console body autocomplete preferring a same-name global rule over an explicit field rule [#286703]({{kib-pull}}286703).

**{{es}} solution**:
* Add an **Expand role members** toggle to {{sn}} connectors for compact document-level security [#288071]({{kib-pull}}288071).

**{{product.observability}} solution**:
For the {{product.observability}} 9.4.7 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.4.7 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix unexpected logouts after an access token is refreshed during a search or dashboard refresh [#286038]({{kib-pull}}286038).
* Fix audit log records omitting the client IP address for requests made over HTTP/2 [#285344]({{kib-pull}}285344).

## 9.4.6 [kibana-9.4.6-release-notes]

::::{important} 
The 9.4.6 release contains fixes for potential security vulnerabilities. For details, go to [security announcements](https://discuss.elastic.co/c/announcements/security-announcements/31).
::::

### Features and enhancements [kibana-9.4.6-features-enhancements]

**Alerting**:
* Add `[Elastic Cloud Trial]` prefix to email subjects sent through the built-in {{ecloud}} email service on trial deployments [#276705]({{kib-pull}}276705).


**Workflows**:
* Add step-level `if` skip conditions to all workflow step types except the `if` step, which continues to use `condition` [#279210]({{kib-pull}}279210).


### Fixes [kibana-9.4.6-fixes]

**Agent Builder**:
* Fix Agent Builder entering an infinite retry loop and hitting a recursion error when the plain-text answering path receives an empty model response [#285823]({{kib-pull}}285823).
* Fix Anthropic {{infer}} endpoint stream parsing and Agent Builder silent retry loops on empty model responses [#281616]({{kib-pull}}281616).
* Fix Agent Builder queries failing with a security exception on {{es}} 9.4 when {{ccs}} index patterns are configured without the remote cluster client role [#281609]({{kib-pull}}281609).
* Fix Anthropic {{infer}} endpoint requests sending `temperature: 0` when no temperature was configured, causing unexpected model behavior in Agent Builder [#281179]({{kib-pull}}281179).

**Alerting**:
* Fix alert suppression creating duplicate alerts when stored alerts use nested `_source` fields instead of flat dot-notation keys [#282192]({{kib-pull}}282192).

**Dashboards and Visualizations**:
* Fix by-reference Lens panels being removed from dashboards when their saved object references are missing [#285476]({{kib-pull}}285476).

**Data ingestion and {{fleet}}**:
* Fix {{fleet}} secrets being stored inline instead of in the secrets index when package policies are created in bulk [#282213]({{kib-pull}}282213).
* Remove the proxy configuration option from Kafka outputs, which don't support it [#282313]({{kib-pull}}282313).

**Developer tools**:
* Fix duplicate Cut, Copy, and Paste entries appearing in the Console context menu [#286704]({{kib-pull}}286704).
* Fix Console autocomplete inserting boolean and numeric values as quoted strings instead of JSON primitives [#286699]({{kib-pull}}286699).
* Fix Console body autocomplete failing after closed triple-quoted string values [#286695]({{kib-pull}}286695).
* Fix Console autocomplete not triggering at request body positions, and correct template expansion and text corruption bugs when accepting suggestions [#284530]({{kib-pull}}284530).
* Fix Console incorrectly showing autocomplete suggestions inside non-query triple-quoted strings [#282424]({{kib-pull}}282424).

**Discover**:
* Fix numeric field formats adding a sign prefix to values that round to zero [#282919]({{kib-pull}}282919).
* Fix the percent field format displaying NaN when `fractional` is set to `false` [#282915]({{kib-pull}}282915).
* Fix server-side date field formatting not reflecting timezone or pattern changes until {{kib}} is restarted [#282501]({{kib-pull}}282501).
* Fix the Base64 Decode field format transform on the server side and for UTF-8 encoded data [#281366]({{kib-pull}}281366).

**{{product.observability}} solution**:
For the {{product.observability}} 9.4.6 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{elastic-sec}} solution**:
For the {{elastic-sec}} 9.4.6 release information, refer to [{{elastic-sec}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{kib}} platform**:
* Fix PKI authentication sessions being unexpectedly invalidated when in-flight HTTP/2 requests are canceled, logging users out on TLS-enabled deployments [#285153]({{kib-pull}}285153).
* Fix the **Roles** management page allowing navigation without warning when there are unsaved changes [#283525]({{kib-pull}}283525).
* Fix {{kib}} failing to start when the audit log file location is misconfigured, and instead report a degraded state [#282347]({{kib-pull}}282347).

**Machine learning and {{infer}}**:
* Fix the **Data Frame Analytics** results explorer not updating when switching to a different job of the same type [#284964]({{kib-pull}}284964).
* Restrict the trained model pipeline test endpoint to admin-level capabilities to prevent unauthorized data access [#282002]({{kib-pull}}282002).

**Reporting**:
* Fix CSV exports generated by internal users (such as {{fleet}} agent exports) failing with a `parsing_exception` error when `xpack.reporting.csv.scroll.strategy: scroll` is configured [#286119]({{kib-pull}}286119).

**Workflows**:
* Fix the workflow editor blocking the **Enabled** toggle with an error when a `foreach` loop collection type cannot be statically proved [#283360]({{kib-pull}}283360).

## 9.4.5 [kibana-9.4.5-release-notes]

### Fixes [kibana-9.4.5-fixes]

**Elastic Agent Builder**:
* Fix auto-created conversations overwriting an existing conversation that shares the same ID [#280189]({{kib-pull}}280189).

**Alerting and cases**:
* Fix attaching AIOps charts (change point, pattern analysis, log rate analysis) to a case failing with an "Attachment type is not registered" error [#281157]({{kib-pull}}281157).
* Fix CSV exports covering a different time window than what was shown in Discover for relative time ranges. For scheduled reports, the corrected behavior applies only to reports created or re-saved after upgrading; existing schedules keep their previous time-window behavior until they are recreated [#278305]({{kib-pull}}278305).
* Fix the alerts-as-data setup overriding an index's total fields limit that was already set to a higher value [#277402]({{kib-pull}}277402).

**Dashboards and Visualizations**:
* Fix duplicated Lens panels backed by a form-based ad hoc data view failing to load after you rename the data view or add a runtime field, caused by colliding ad hoc data view IDs [#281786]({{kib-pull}}281786).
* Fix ad hoc data view resolution for **Lens** XY annotation layers created through the Visualizations API [#281079]({{kib-pull}}281079).
* Fix the Visualizations API dropping the custom display name of inline (ad hoc) data views on round trip [#280546]({{kib-pull}}280546).
* Fix dashboard PDF exports using a stale time range after you change the time picker when the dashboard does not save the time range [#278262]({{kib-pull}}278262).

**Data ingestion and Fleet**:
* Fix Fleet output edits failing with a validation error when more than 10 hosts were configured, by raising the host limit from 10 to 100 for Elasticsearch, remote Elasticsearch, Logstash, and Kafka outputs [#282397]({{kib-pull}}282397).
* Fix the `expiration` parameter on `POST /enrollment_api_keys` being silently dropped, and add an **Expiration** field to the **Create enrollment token** form in Fleet [#281324]({{kib-pull}}281324).
* Fix OpenTelemetry integration metrics not defaulting to the `time_series` index mode [#281295]({{kib-pull}}281295).
* Fix the agent policy filter on the **Agents** list returning no agents for version-specific policies [#281195]({{kib-pull}}281195).
* Fix the **Add Fleet Server** onboarding continuing to show after the Fleet Server agent moves to a version-specific policy [#281092]({{kib-pull}}281092).
* Fix agents on version-specific policies reloading their configuration on almost every check-in, and agents staying on an outdated version-specific policy after you remove the integration or input that required it [#280250]({{kib-pull}}280250).
* Fix preconfigured Fleet proxies being rewritten on every setup, which needlessly bumped every dependent agent policy [#281059]({{kib-pull}}281059).

**Data management**:
* Fix **ILM Explain** in Index Management not returning results for hidden and system indices [#282137]({{kib-pull}}282137).
* Fix follower index selections not clearing after you pause, resume, or unfollow an index in **Cross-Cluster Replication** [#273576]({{kib-pull}}273576).

**Discover**:
* Fix the Short Dots field formatter dropping single-character path segments [#281930]({{kib-pull}}281930).
* Fix null date values in server-generated exports showing `-` instead of the `(null)` label used by the client [#281367]({{kib-pull}}281367).
* Fix the Date Nanos field formatter ignoring the configured date format for numeric values [#281343]({{kib-pull}}281343).
* Fix the geo point degrees, minutes, seconds field format distorting coordinates very close to zero [#281336]({{kib-pull}}281336).

**Elastic Observability solution**:
For the Elastic Observability 9.4.5 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.5 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Elasticsearch solution**:
* Fix connector **View logs** filter pills showing `(null)` instead of the connector or agent ID [#281155]({{kib-pull}}281155).
* Reject query rule, ruleset, and synonym set IDs that contain characters outside `[a-zA-Z0-9_-]` in the Query Rules and Synonyms APIs [#276710]({{kib-pull}}276710).

**Machine learning and inference**:
* Fix the trained model ID check for the infer, update, and stop deployment APIs allowing access to a different model than the one requested [#280511]({{kib-pull}}280511).
* Fix the checkbox for applying an annotation to a single series not resetting when you edit an existing annotation [#279875]({{kib-pull}}279875).
* Fix the annotation and anomaly results APIs not enforcing job-level space access [#277197]({{kib-pull}}277197).
* Fix the anomaly detection, data frame analytics, and trained model saved object APIs denying access to users who hold only a subset of the required privileges [#276936]({{kib-pull}}276936).

## 9.4.4 [kibana-9.4.4-release-notes]

::::{important} 
The 9.4.4 release contains fixes for potential security vulnerabilities. For details, go to [security announcements](https://discuss.elastic.co/c/announcements/security-announcements/31).
::::

### Features and enhancements [kibana-9.4.4-features-enhancements]

**Alerting**:
* Adds a `cases.pushCases` workflow step that pushes the given cases to their external connectors [#267539]({{kib-pull}}267539).

**Data ingestion and Fleet**:
* Adds an optional `dryRun` flag to {{fleet}} bulk agent API endpoints so callers can preview how many agents would be affected without writing changes [#276377]({{kib-pull}}276377).
* Supports overriding `data_stream.type` in the simplified package policy API for input-only packages, so collected data can be routed to a different index prefix with matching agent index permissions [#269895]({{kib-pull}}269895).

**Elastic Observability solution**:
For the Elastic Observability 9.4.4 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elasticsearch solution**:
* Adds a MongoDB connector `datetime_conversion` setting so syncs can clamp, convert, or error on dates outside the supported range instead of always aborting [#277685]({{kib-pull}}277685).

### Fixes [kibana-9.4.4-fixes]

**Alerting**:
* Improves the Cases file upload modal with human-readable size limits, clearer unsupported-type messaging, per-file size checks, and error state that clears when a new file is selected [#277567]({{kib-pull}}277567).
* Fixes OAuth client credentials token parsing so any `2xx` response is treated as success [#276321]({{kib-pull}}276321).
* Defaults a missing reporting job `version` parameter to the current {{kib}} version instead of showing a hardcoded `7.14.0` value [#275469]({{kib-pull}}275469).
* Fixes {{esql}} query rules dropping parentheses when appending a limit, which could change calculated results [#275231]({{kib-pull}}275231).
* Fixes **Save and return** for Lens visualizations embedded from the Cases editor so the comment updates correctly [#275117]({{kib-pull}}275117).
* Extracts observables automatically when alerts are attached to a case through the comments API [#274969]({{kib-pull}}274969).
* Preserves `context.sourceFields` from the active alert in {{es}} query rule recovery actions so recovery templates can still reference those field values [#274686]({{kib-pull}}274686).

**Connectivity**:
* Fixes the Google Drive connector so it can find and read files owned by a shared drive [#274303]({{kib-pull}}274303).

**Dashboards and Visualizations**:
* Limits the Canvas `createTable` expression `rowCount` to a maximum of `10000`, matching the default {{es}} `index.max_result_window` [#276502]({{kib-pull}}276502).
* Fixes startup crashes from occurring when upgrading {{kib}} if a previous version's `node.options` file was preserved, caused by server-side imports of the browser-only `@elastic/charts` library [#276284]({{kib-pull}}276284).
* Fixes horizontal padding in the Lens dimension editor [#275993]({{kib-pull}}275993).
* Fixes the filter popover so that closing the context menu when saving a dashboard doesn't discard changes [#275987]({{kib-pull}}275987).
* Fixes invisible field names in the Lens field picker when in dark mode [#275785]({{kib-pull}}275785).
* Fixes incorrect color rendering for non-custom palettes in Lens metric charts [#275203]({{kib-pull}}275203).
* Fixes color rendering in Lens gauge charts so a color band no longer extends past the configured range, and palette continuity is preserved on save [#272123]({{kib-pull}}272123).

**Data ingestion and Fleet**:
* Fixes resetting preconfigured agent policies aborting with a 404 on deployments where space awareness is disabled [#276742]({{kib-pull}}276742).
* Fixes integration policy updates always bumping associated agent policy revisions, even when `bumpRevision` is `false` [#275626]({{kib-pull}}275626).
* Deletes orphaned `multiple-isolated` saved objects before package import to prevent `ambiguous_conflict` errors that blocked integration install or upgrade [#275552]({{kib-pull}}275552).
* Fixes adding content connectors from Integrations so the enrollment flyout links to connector setup instead of waiting for incoming data [#274832]({{kib-pull}}274832).
* Fixes integration rollback for version-specific policies so variants are cleaned up, agents return to the parent policy, and auto-install no longer re-upgrades rolled back packages [#274463]({{kib-pull}}274463).
* Fixes OpenTelemetry profile integrations to use the `profiles` input type and stop {{fleet}} from managing their data streams [#274205]({{kib-pull}}274205).
* Improves {{fleet}} setup performance at scale by reconciling agent policy enrollment keys and revisions with bulk aggregations instead of per-policy {{es}} queries [#272604]({{kib-pull}}272604).

**Data management**:
* Fixes the **Add lifecycle policy** dialog crashing Index Management for indices without aliases [#277815]({{kib-pull}}277815).

**Developer tools**:
* Fixes Console autocomplete so nested object fields and multi-fields in index mapping bodies suggest mapping options again [#278508]({{kib-pull}}278508).
* Fixes Console requests that combine comments with triple-quote strings failing with `x_content_e_o_f_exception` [#277259]({{kib-pull}}277259).
* Fixes a Windows-specific code editor issue that could corrupt multi-line edited text after refresh [#277007]({{kib-pull}}277007).
* Fixes the Console **Copy** button silently failing to copy response output [#276365]({{kib-pull}}276365).
* Fixes Console autocomplete matching an incorrect API endpoint when a URL matches both a literal path and a parameterized path [#276239]({{kib-pull}}276239).
* Improves Console {{esql}} source autocomplete by reusing a fresh source list instead of refetching it on every keystroke [#275535]({{kib-pull}}275535).

**Discover**:
* Fixes an error when saving text field values that look like JSON objects in lookup index editing [#276693]({{kib-pull}}276693).
* Fixes a false validation error for `ip` and `version` fields used with the `IN` operator in {{esql}} [#274943]({{kib-pull}}274943).

**Elastic Observability solution**:
For the Elastic Observability 9.4.4 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.4 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes `kibana-frontend` page-load transaction names to use low-cardinality `/app/{appId}` labels instead of raw URLs [#275650]({{kib-pull}}275650).
* Fixes the {{kib}} JSON logger producing objects with a large number of numbered keys [#256233]({{kib-pull}}256233).

**Machine Learning**:
* Prevents removing all spaces from a {{ml}} job or trained model through the spaces update APIs [#276490]({{kib-pull}}276490).
* Restricts the clear audit messages API so users can only clear messages for jobs they can access, and only against valid notification indices [#276419]({{kib-pull}}276419).
* Fixes `xpack.productDocBase.artifactRepositoryProxyUrl` being silently ignored when installing product documentation through a proxy [#274646]({{kib-pull}}274646).
* Fixes unbounded string and array schema validation by adding `maxLength` and `maxSize` limits [#274342]({{kib-pull}}274342).
* Makes `winlog.event_data.LogonType` optional for the `security_auth` anomaly detection jobs so they can run on non-Windows authentication logs [#278500]({{kib-pull}}278500).
* Fixes a crash in {{esql}} query correction when an LLM generates a multi-line `WHERE` clause [#277153]({{kib-pull}}277153).

**Workflows**:
* Fixes scheduled trigger YAML insertion so nested input `type` fields are not mistaken for triggers [#277976]({{kib-pull}}277976).
* Fixes relative timestamps that showed **1 month ago** for executions only a few days old after a calendar month boundary [#275877]({{kib-pull}}275877).
* Fixes validation and autocomplete for Liquid `{% for %}` loops in workflow YAML [#270596]({{kib-pull}}270596).
* Fixes Workflows validation so `elasticsearch.search` steps accept object-form `sort` [#269687]({{kib-pull}}269687).


## 9.4.3 [kibana-9.4.3-release-notes]

### Features and enhancements [kibana-9.4.3-features-enhancements]

**Alerting**:
* Adds `xpack.alerting.alertsService.totalFieldsLimit` (default `2800`, range `2500`–`5000`) to control the {{es}} `index.mapping.total_fields.limit` on `.alerts-*` indices, index templates, and component templates. Raise this above the current alert mapping field count to prevent mapping-update failures on large clusters with many rule types or custom alert fields [#274024]({{kib-pull}}274024).

### Fixes [kibana-9.4.3-fixes]

**Elastic Agent Builder**:
* Fixes {{esql}} query escaping in the Dashboard skill's visualization config generation, ensuring patterns such as `GROK` retain the correct escape levels when queries are embedded as JSON [#272493]({{kib-pull}}272493).

**Alerting**:
* Fixes the **Stack Alerts** page triggering two search cycles on initial load when filter controls are present, which could cause a brief flash of unfiltered results [#271441]({{kib-pull}}271441).

**Dashboards and Visualizations**:
* Fixes dashboard filters not being applied after collapsing a section that was expanded on initial load [#272751]({{kib-pull}}272751).
* Fixes dashboards with panel or filter arrays that exceed schema size limits failing to load, by removing the array-size ceiling from internal read requests [#271326]({{kib-pull}}271326).
* Improves dashboard load resilience by validating each state key independently, dropping invalid panels, filters, or queries with warnings rather than failing the entire load [#270300]({{kib-pull}}270300).
* Increases the maximum number of combined panels, sections, and controls on a dashboard from 100 to 1,000 [#272931]({{kib-pull}}272931).
* Fixes **Save and return** not working for Maps visualizations opened from the **Visualize** library [#274002]({{kib-pull}}274002).
* Fixes a stale closure in the Canvas autoplay timer that could skip pages after slides are added or removed [#268398]({{kib-pull}}268398).
* Disables the experimental **Defer loading panels below "the fold"** dashboard setting (`labs:dashboard:deferBelowFold`) because enabling it can cause some dashboards to fail to load. The option remains in **Advanced Settings** but has no effect from this version. It might be enabled again in a future version [#275632]({{kib-pull}}275632).

**Connectivity**:
* Removes the **Content Connectors** page from the menu for users who didn't have the appropriate role privileges [#271709]({{kib-pull}}271709).

**Data ingestion and Fleet**:
* Improves `POST /api/fleet/setup` performance for deployments with many configured outputs by fetching only the required outputs instead of decrypting all saved outputs on each call [#273848]({{kib-pull}}273848).
* Optimizes the agent policies list endpoint (`withAgentCount=true`) to compute agent counts using a single aggregation instead of multiple queries per policy, greatly improving response time for large deployments [#272429]({{kib-pull}}272429).
* Prevents the agent version check from hanging indefinitely in air-gapped or firewall-restricted environments, and adds `xpack.fleet.productVersionsApiTimeoutMs` (default: 60 s) to control the request timeout [#272715]({{kib-pull}}272715).
* Fixes variable leakage and duplication across policy templates in input packages that define multiple policy templates [#273364]({{kib-pull}}273364).
* Includes input packages in the Integrations **Signal type** filter [#272585]({{kib-pull}}272585).
* Fixes security rule names not displaying in the integration **Assets** accordion [#272089]({{kib-pull}}272089).
* Fixes the agent logging level dropdown not updating after clicking **Reset to policy** on the agent **Settings** tab [#271964]({{kib-pull}}271964).
* Fixes broken asset references in the integration **Assets** tab when an integration is reinstalled or upgraded from a different {{kib}} space [#271800]({{kib-pull}}271800).
* Fixes per-integration output overrides for OpenTelemetry (OTel) integrations, and now raises a validation error when an unsupported output type is assigned instead of failing silently [#270487]({{kib-pull}}270487).

**Discover**:
* Fixes `null` and `undefined` field values in the {{esql}} document summary column incorrectly counting toward the `discover:maxDocFieldsDisplayed` limit, which caused fields with real values to be hidden [#273610]({{kib-pull}}273610).
* Fixes the **Extend** action icon in the Background searches panel being invisible in dark mode [#272754]({{kib-pull}}272754).
* Fixes Discover session panels in dashboards failing to load after **Copy to Spaces** or import when the target space already contains remapped sessions [#272610]({{kib-pull}}272610).

**{{esql}} editor**:
* Fixes a regression where KQL autocomplete suggestions stopped working in the {{esql}} editor [#273931]({{kib-pull}}273931).
* Fixes editing of object fields in the {{esql}} lookup index editor when using dot-notation column names [#273303]({{kib-pull}}273303).

**Elastic Observability solution**:
For the Elastic Observability 9.4.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Adds `notifications.connectors.default.email` as a Docker environment variable [#272761]({{kib-pull}}272761).
* Fixes user profile retrieval in reverse proxy `run_as` configurations, ensuring the nav bar displays the effective user's avatar and name rather than the proxy user's [#271314]({{kib-pull}}271314).
* Fixes product documentation installation timing out when the ML inference endpoint scales up from zero replicas (cold-start), and improves error messages when installation fails [#270005]({{kib-pull}}270005).

**Management**:
* Logs Dev Tools Console requests through the `elasticsearch.query` debug logger (method, path, and response status; request bodies are not included since Console streams them), and adds support for URL path prefixes in `elasticsearch.hosts` for Console proxy requests [#271562]({{kib-pull}}271562).

**Workflows**:
* Fixes workflow executions that become orphaned from Task Manager now being cancelled immediately rather than waiting indefinitely for an asynchronous cancel [#272672]({{kib-pull}}272672).

## 9.4.2 [kibana-9.4.2-release-notes]

:::{important}
The 9.4.2 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.4.2-features-enhancements]

**Search**:
* Improves the **Add inference endpoint** and **Edit inference endpoint** flyouts with clearer titles, a footer **Save** button, task type descriptions in the selector, always-visible endpoint ID and API reference fields, and inline validation for required fields [#262143]({{kib-pull}}262143).

### Fixes [kibana-9.4.2-fixes]

**Alerting and cases**:
* Fixes an issue that caused rules with large action parameter payloads to fail when saving or executing [#269467]({{kib-pull}}269467).
* Fixes case workflow templates resolving from the wrong owner [#268719]({{kib-pull}}268719).
* Fixes phrase search in the **All Cases** view [#266827]({{kib-pull}}266827).

**Connectivity**:
* Fixes the email connector to reject malformed email addresses (for example, local parts or domain labels with leading or trailing hyphens) that mail servers would reject, preventing unnecessary SMTP connection attempts [#268496]({{kib-pull}}268496).
* Fixes HTTP connector TLS options when connecting through proxies [#269898]({{kib-pull}}269898).
* Fixes client-side navigation in the content connectors UI to honor `server.basePath` and space URL prefixes, preventing 404s on connector detail tabs and after creation [#269571]({{kib-pull}}269571).

**Dashboards and Visualizations**:
* Fixes the links panel transform to remove an unsupported `enhancements` property [#270230]({{kib-pull}}270230).
* Fixes the Lens API so XY charts with legends at the top or bottom return the correct configuration [#268729]({{kib-pull}}268729).
* Fixes the Lens Visualization API rejecting `rank_by` with `operation: "count"` on terms buckets when no `field` is specified, so **Count** can rank by all documents without a field [#268620]({{kib-pull}}268620).
* Fixes the Visualization API to correctly show default datatable colored badges [#268425]({{kib-pull}}268425).
* Fixes gauge chart `min`, `max`, and `goal` configuration to reject unsupported reference-based metric operations (`moving_average`, `differences`, `cumulative_sum`, `counter_rate`) that require a date histogram [#268168]({{kib-pull}}268168).

**Data ingestion and Fleet**:
* Parses top-level `elasticsearch` fields in integration packages on upgrade or reinstall [#269080]({{kib-pull}}269080).
* Fixes the agent enrollment **Confirm incoming data** step timing out for integrations that ingest backdated data by checking `event.ingested` instead of `@timestamp` [#268224]({{kib-pull}}268224).

**Discover**:
* Preserves the expanded document selection after refresh when comparing documents in Discover [#268328]({{kib-pull}}268328).

**{{esql}} editor**:
* Allows `null` in `CASE()` expressions combined with other types [#269051]({{kib-pull}}269051).

**Elastic Observability solution**:
For the Elastic Observability 9.4.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Management**:
* Fixes missing modal and popover labels for screen readers across Stack Management UIs [#269652]({{kib-pull}}269652).

**Machine Learning**:
* Fixes File upload not disabling data view creation when the user lacks data view creation capabilities [#268167]({{kib-pull}}268167).

**Workflows**:
* Makes the `with` block optional in workflow YAML for connector steps that have no required parameters [#269047]({{kib-pull}}269047).

## 9.4.1 [kibana-9.4.1-release-notes]

### Fixes [kibana-9.4.1-fixes]

**Alerting**:
* Fixes empty rule type fields, such as `kibana.alert.reason`, on active alert documents when a delayed alert graduates to active during a flapping hold without an executor report. [#266012]({{kib-pull}}266012)

**Dashboards and Visualizations**:
* Fixes a critical validation failure that occurred when dashboard controls had `null` titles. Control titles are now converted to `undefined` during transforms, allowing validation to pass [#268220]({{kib-pull}}268220).
* Fixes a regression where the dashboard remained locked in an open-flyout state after closing the {{esql}} control edit flyout when editing an existing query-based control [#267605]({{kib-pull}}267605).

**Elastic Security solution**:
For the Elastic Security 9.4.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

## 9.4.0 [kibana-9.4.0-release-notes]

:::{important} - New recommended {{kib}} instance minimum size of 2 GB

We now recommend that your {{kib}} instances have at least 2 GB of memory, especially when using Platinum or Enterprise {{kib}} features, and for production workloads.

New {{ech}} deployments now default to 2 GB of RAM for each {{kib}} instance. 
:::

### Features and enhancements [kibana-9.4.0-features-enhancements]

**Alerting**:
* Makes `maximumCasesToOpen` a runtime property [#259255]({{kib-pull}}259255).
* Adds an auto-push case option to the case connector [#249251]({{kib-pull}}249251).
* Exposes the `maximumCasesToOpen` parameter in the case action connection [#247990]({{kib-pull}}247990).
* Adds additional workflow steps [#256922]({{kib-pull}}256922).
* Alert deletion is now generally available [#247465]({{kib-pull}}247465).

**Elastic Agent Builder**:
* Updates Test tool flyout to support datetime picker [#249549]({{kib-pull}}249549).
* Simplifies the {{esql}} test tool parameter types [#249855]({{kib-pull}}249855).
* Exposes `configuration_overrides` in `agent_builder/converse` API [#249256]({{kib-pull}}249256).
* Adds support for array parameter types in {{esql}} tools [#250386]({{kib-pull}}250386).
* Migrates the flyout to a sidebar [#252918]({{kib-pull}}252918).
* Adds server-side support for user-created skills in Agent Builder [#252493]({{kib-pull}}252493).
* Adds agent and tools RBAC sub features [#254464]({{kib-pull}}254464).
* Agent Builder's default agent is no longer read-only and can now be customized per Kibana space [#256333]({{kib-pull}}256333).
* Adds user-created skills to Agent Builder [#252221]({{kib-pull}}252221).
* Allows Agent Builder to detect outdated attachments and lets users refresh them into the next message [#257658]({{kib-pull}}257658).
* Allows {{esql}} generation to search index patterns [#253492]({{kib-pull}}253492).
* Allows agents to run one or more workflows before each execution, enabling prompt modifications or conditional abort [#252452]({{kib-pull}}252452).
* Adds audit logging for agent and tool create, update, and delete actions [#252143]({{kib-pull}}252143).

**Connectivity**:
* Adds support for the `region` parameter to the Bedrock Connector [#252956]({{kib-pull}}252956).
* Adds a Jina Reader data source connector [#247527]({{kib-pull}}247527).
* Adds a Jira Cloud data source connector [#251345]({{kib-pull}}251345).
* Adds a SharePoint Online data source connector [#251544]({{kib-pull}}251544).
* Adds a ServiceNow data source connector [#252430]({{kib-pull}}252430).
* Adds a Microsoft Teams data source connector [#252465]({{kib-pull}}252465).
* Adds a Tavily data source connector [#252717]({{kib-pull}}252717).
* Adds a Google Calendar data source connector [#252740]({{kib-pull}}252740).
* Adds a Slack data source connector [#252972]({{kib-pull}}252972).
* Adds an Amazon S3 data source connector [#253753]({{kib-pull}}253753).
* Adds a Salesforce data source connector [#254303]({{kib-pull}}254303).
* Adds a Zendesk data source connector [#254739]({{kib-pull}}254739).
* Adds a Firecrawl data source connector [#255004]({{kib-pull}}255004).
* Adds a 1Password data source connector [#255076]({{kib-pull}}255076).
* Adds a PagerDuty data source connector [#255154]({{kib-pull}}255154).
* Adds a Zoom data source connector [#255174]({{kib-pull}}255174).
* Adds a Figma data source connector [#255322]({{kib-pull}}255322).
* Adds a Gmail data source connector [#255565]({{kib-pull}}255565).
* Adds an AWS Lambda data source connector [#256150]({{kib-pull}}256150).
* Adds a Confluence Cloud data source connector [#256508]({{kib-pull}}256508).
* Adds a Google Cloud Storage data source connector [#257374]({{kib-pull}}257374).
* Adds a SharePoint Server data source connector [#258014]({{kib-pull}}258014).
* Adds a GitHub data source connector [#258169]({{kib-pull}}258169).
* Adds an Azure Blob Storage data source connector [#259439]({{kib-pull}}259439).
* Adds a GCP Cloud Functions data source connector [#261277]({{kib-pull}}261277).
* Adds an AbuseIPDB data source connector [#245421]({{kib-pull}}245421).
* Adds an AlienVault OTX data source connector [#245421]({{kib-pull}}245421).
* Adds a GreyNoise data source connector [#245421]({{kib-pull}}245421).
* Adds a Shodan data source connector [#245421]({{kib-pull}}245421).
* Adds a URLVoid data source connector [#245421]({{kib-pull}}245421).
* Adds a VirusTotal data source connector [#245421]({{kib-pull}}245421).

**Dashboards and Visualizations**:
% main features
* A new Dashboard skill is now available in Agent Builder. This skill allows you to create and update dashboards through natural language [chat](docs-content://explore-analyze/ai-features/agent-builder/chat.md), using the chat UI in {{product.kibana}}, the [Chat API](docs-content://explore-analyze/ai-features/agent-builder/kibana-api.md), or the [MCP server](docs-content://explore-analyze/ai-features/agent-builder/mcp-server.md). Describe what you want to visualize and the agent builds a dashboard with [{{esql}}](docs-content://explore-analyze/query-filter/languages/esql-kibana.md)-powered visualizations. [#261530]({{kib-pull}}261530).
* New API endpoints are now available in technical preview to manage your dashboards and visualization library. The Dashboards API gives you full read and write access to dashboards, including their panels, controls, sections, and display options. The Visualizations API lets you create and manage visualizations as standalone saved objects in the {{product.kibana}} Visualizations library. [#256302]({{kib-pull}}256302).
* Adds the ability to show and export Dashboard API JSON in a flyout [#255382]({{kib-pull}}255382).

% controls
* Controls are now available as a panel type, allowing them to be freely placed anywhere in your dashboards [#245588]({{kib-pull}}245588).
* Makes **Contains** the default search technique for options list controls [#250992]({{kib-pull}}250992).
* Allows IP fields to be searched using CIDR notation in controls [#250875]({{kib-pull}}250875).

% sections
* Extends the selectable area for dragging, collapsing and expanding sections to their entire header [#258502]({{kib-pull}}258502).
* Allows dragging of opened collapsible sections [#257191]({{kib-pull}}257191).
* Enforces panel limits on dashboards: up to 100 top-level items (panels, unpinned controls, and sections combined), up to 100 panels per section, and up to 100 pinned controls [#256102]({{kib-pull}}256102).

% dashboard usability
* Makes the filter pills section collapsible [#255887]({{kib-pull}}255887).
* Adds a grid size gauge while resizing panels [#255363]({{kib-pull}}255363).
* Adds a borderless option to panel settings [#255021]({{kib-pull}}255021).
* Adds library support for markdown panels [#248779]({{kib-pull}}248779).
* Allows panels to be dragged while they're in focus for editing [#251327]({{kib-pull}}251327).
* Redesigns the panel titles [#251720]({{kib-pull}}251720).
* Refreshes the Dashboards app menu [#246153]({{kib-pull}}246153).

% discover sessions in dashboards
* Adds a **Discover session** panel option to dashboards [#256293]({{kib-pull}}256293).
* Editing an unlinked Discover session panel in a dashboard now saves changes back to that panel [#250438]({{kib-pull}}250438).
* Filtering a field value in a Discover {{esql}} session embedded in a dashboard now creates a DSL filter, consistent with how filtering works elsewhere [#249357]({{kib-pull}}249357).
* Adds a tab selector to Discover session panels in Dashboards, with improved warning messages when a tab or data view can't be retrieved [#252311]({{kib-pull}}252311).

% esql + viz
* Adds {{esql}} support to Vega visualizations [#247186]({{kib-pull}}247186).
* Enables {{esql}} multi-terms charts in Lens [#244743]({{kib-pull}}244743).
* Allows filtering from legend actions when possible for {{esql}} visualizations [#248789]({{kib-pull}}248789).
* Suggests line charts for timeseries {{esql}} queries (TS / PromQL) in Lens [#252661]({{kib-pull}}252661).
* Retrieves variable types from the {{esql}} query response [#254436]({{kib-pull}}254436).
* Enables dashboard and URL drilldown for {{esql}} charts [#253223]({{kib-pull}}253223).

% chart options and improvements
* Defaults the visualization type to line chart when the x-axis contains a timestamp, instead of a bar chart [#253930]({{kib-pull}}253930).
* Adds a new optimized color palette for line charts [#253437]({{kib-pull}}253437).
* Adds a **Badge** color option for table values in Lens, allowing cell values to be displayed as colored badges instead of text or background coloring [#257408]({{kib-pull}}257408).
* Adds a new list legend layout for horizontal legends (top and bottom), offering a more space-efficient alternative to the grid layout. This is now the default for XY charts [#257092]({{kib-pull}}257092).
* Adds sort order options for heatmap visualization axes [#244696]({{kib-pull}}244696).
* Adds a middle position option for the primary metric styling settings of metric charts [#260902]({{kib-pull}}260902).
* Improves tick labels for time-based X axes in {{esql}} heatmap visualizations [#259218]({{kib-pull}}259218).
* Improves datatable visualization performance for large datasets in Lens [#256234]({{kib-pull}}256234).
* Enables fixed-width number formatting in Lens visualizations for cleaner alignment [#251576]({{kib-pull}}251576).
* Introduces a Severity color palette in Lens color mapping [#250198]({{kib-pull}}250198).
* Improves the badge colors for metric trend indicators in Lens [#256255]({{kib-pull}}256255).
* Legend actions in Lens XY and Partition charts now only appear on hover [#255616]({{kib-pull}}255616).
* Removes the font-weight configuration option from Lens Metric chart titles, defaulting to medium weight [#254941]({{kib-pull}}254941).
* Updates axis title and label colors in Lens and dashboard charts to be less visually prominent [#254587]({{kib-pull}}254587).
* Displays row numbers by default in Lens data tables [#247834]({{kib-pull}}247834).

**Data ingestion and Fleet**:
* Allows remote {{es}} outputs and service tokens in Serverless [#262101]({{kib-pull}}262101).
* Renames Cloud Connector to Federated Identity in the UX [#261353]({{kib-pull}}261353).
* Adds support for monitoring OpenTelemetry (OTel) collectors in {{fleet}} in technical preview. You can now add OTel collector agents using the **Add** > **Collector (OpAMP)** button in the Fleet UI [#260654]({{kib-pull}}260654).
* Introduces support for version-specific policies in {{fleet}} when integrations specify agent version requirements, ensuring agents receive only configurations compatible with their version [#258796]({{kib-pull}}258796).
* Shows UI warnings for integrations with upcoming deprecations [#257937]({{kib-pull}}257937).
* Resolves and merges templates listed in `template_paths` [#257730]({{kib-pull}}257730).
* Adds permission verifier background tasks [#257516]({{kib-pull}}257516).
* Installs package dependencies automatically [#256700]({{kib-pull}}256700).
* Requests user review when auto-upgrading packages with deprecations [#255273]({{kib-pull}}255273).
* Adds an out-of-the-box alerting rule template to freshly installed integrations for monitoring idle data streams [#254730]({{kib-pull}}254730).
* Displays warnings for deprecated integration features [#253923]({{kib-pull}}253923).
* Shows warnings in the UI when an integration is deprecated [#251860]({{kib-pull}}251860).
* Allows {{fleet}} to install integration-managed SLO templates for creating new SLOs [#250369]({{kib-pull}}250369).
* Migrates input configurations when the `migrate_from` field is specified in the package manifest [#242934]({{kib-pull}}242934).
* Updates the maximum supported package specification version to 3.6 [#261362]({{kib-pull}}261362).
* Adds a new **Alerting** tab to the integrations UI for viewing and managing alerting-related assets [#253948]({{kib-pull}}253948).
* Allows integration rollback when only some integration policies are upgraded [#253646]({{kib-pull}}253646).
* Ensures the time series index mode is not enabled for input packages with non-metrics data streams [#251205]({{kib-pull}}251205).
* Adds authentication fields to {{agent}} binary download sources managed by {{fleet}} for connecting to self-hosted artifact registries [#250557]({{kib-pull}}250557).
* Improves memory usage during {{fleet}} setup by deferring package reinstalls to async tasks [#248235]({{kib-pull}}248235).

**Discover**:
% esql mode
* Redesigns the {{esql}} editor footer in Discover: removes the row limit and timestamp indicators, and adds query run statistics [#244284]({{kib-pull}}244284).
* Adds a fields browser to the {{esql}} editor in Discover [#252749]({{kib-pull}}252749).
* Adds a layout toggle to show or hide the data table in Discover, with the state persisted in the URL [#259083]({{kib-pull}}259083).
* Adds a grouped view in Discover for {{esql}} queries that use `STATS ... BY` with a single grouping field. A new toolbar selector lets you pivot by that field or switch back to the standard table view. [#220119]({{kib-pull}}220119).
* Converts DSL filters to {{esql}} when possible when switching to {{esql}} mode [#259260]({{kib-pull}}259260).
* Persists the query mode ({{esql}} or classic) to local storage so that the next sessions open with the last mode used [#250388]({{kib-pull}}250388).
* Shows Streams field descriptions in the {{esql}} editor and field sidebar [#260582]({{kib-pull}}260582).

% metrics
* Filters from the top-level {{esql}} WHERE clause now propagate into per-metric charts in the Discover metrics grid [#249103]({{kib-pull}}249103).
* Adds support for visualizing `tdigest` and `exponential_histogram` histogram metrics in the Discover metrics grid [#249269]({{kib-pull}}249269).
* Hides the data table by default when the metrics-specific Discover experience is triggered [#260607]({{kib-pull}}260607).

% tabs and sessions
* Adds the ability to restore recently closed tab groups [#253365]({{kib-pull}}253365).
* Hovering over an entry in the recently closed tabs menu now shows a preview of what the tab contained [#246973]({{kib-pull}}246973).
* Moves the inspector menu item to the tab menu [#258767]({{kib-pull}}258767).
* The chart interval is now saved with Discover sessions and restored when reopening them [#246426]({{kib-pull}}246426).
* Adds notifications for background search completion [#249857]({{kib-pull}}249857).
* Adds a **Save Discover table to dashboard** option [#259626]({{kib-pull}}259626).

% general
* Adds default table columns for indexes and views with a small number of fields [#255292]({{kib-pull}}255292).

% doc viewer
* The doc viewer flyout now stays open when switching between Discover tabs and remembers which tab (such as **Table** or **JSON**) was active in each [#246612]({{kib-pull}}246612).

**{{esql}} editor**:
% new commands and language features
* Adds PromQL support in {{kib}} through {{esql}} [#249854]({{kib-pull}}249854).
* Adds support for the `USER_AGENT` command [#261314]({{kib-pull}}261314).
* Adds support for the `MMR` command [#257208]({{kib-pull}}257208).
* Adds autocomplete and validation support for the `approximate` setting in the {{esql}} editor [#248946]({{kib-pull}}248946).
* Adds support for KQL syntax to the quick search option [#247224]({{kib-pull}}247224).
* Adds autocomplete to the KQL function [#249510]({{kib-pull}}249510).
* Adds support for unmapped fields [#248606]({{kib-pull}}248606).
* Adds support for timezone handling [#247917]({{kib-pull}}247917).

% GA commands
* Makes the `FORK` command generally available [#261904]({{kib-pull}}261904).
* Makes the `RERANK` command generally available [#252242]({{kib-pull}}252242).

% editor UI and experience
* Redesigns the {{esql}} editor interface [#251223]({{kib-pull}}251223).
* Adds a data source browser to the {{esql}} editor [#251897]({{kib-pull}}251897).
* Adds support for {{esql}} views to the editor [#261907]({{kib-pull}}261907).
* Adds {{esql}} query statistics to the editor [#251029]({{kib-pull}}251029).
* Improves {{esql}} editor autocomplete for full-text search functions: `MATCH_PHRASE`'s second argument now only suggests literal values, and FTS functions are excluded from `EVAL` suggestions except inside `SCORE()` [#247003]({{kib-pull}}247003).
* Improves line commenting in the {{esql}} editor to match standard IDE conventions [#254851]({{kib-pull}}254851).
* Improves query pretty printing [#257440]({{kib-pull}}257440).
* Adds an {{esql}} indentation shortcut to the editor [#247234]({{kib-pull}}247234).
* Simplifies the **Run** and **Cancel** button states in the {{esql}} editor [#254121]({{kib-pull}}254121).
* Highlights multiple word occurrences in search results [#258764]({{kib-pull}}258764).


**Elastic Observability solution**:
For the Elastic Observability 9.4.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* In container deployments, automatically sets the Node.js heap size to 60% of available memory, up to a maximum of 4096 MB, when no heap size is explicitly configured [#246073]({{kib-pull}}246073).
* Adds a feedback button to {{kib}}'s header [#225074]({{kib-pull}}225074).
* Remembers the pagination state when navigating back from an edit on the **Users** page, instead of always returning to page 1 and resetting the search [#261152]({{kib-pull}}261152).
* Distinguishes between session idle timeouts and session lifespan timeouts [#252779]({{kib-pull}}252779).
* Improves Index Management index list load performance on large clusters with many indices [#246276]({{kib-pull}}246276).
* Adds a **Query Activity** page under Stack Management for viewing and canceling long-running queries [#253216]({{kib-pull}}253216).

**Machine Learning**:
* Updates Security ML jobs to use entity analytics fields for host and user fields [#255339]({{kib-pull}}255339).
* Adds a link to manage anomaly detection jobs in the Machine Learning left navigation [#260605]({{kib-pull}}260605).
* Anomaly detection now automatically closes the job when stopping a datafeed [#259603]({{kib-pull}}259603).
* Adds aria labels to anomaly detection job wizard combo boxes [#258509]({{kib-pull}}258509).
* Updates the `v3_rare_process_by_host_windows` bucket span to two hours [#255855]({{kib-pull}}255855).
* Changes the rare process by host Windows job bucket span from 15m to 4h [#255385]({{kib-pull}}255385).
* Adds a new single APM Correlations endpoint for latency and failed transactions [#254607]({{kib-pull}}254607).
* Adds Gemini 2.5 Flash Lite, Claude 4.5 Haiku, and Claude 4.6 Sonnet preconfigured connectors [#253109]({{kib-pull}}253109).
* Adds a dynamic default connector in GenAI settings [#252861]({{kib-pull}}252861).
* Adds a zoom in button to the date picker [#252252]({{kib-pull}}252252).
* Adds Anthropic Claude Opus 4.6 preconfigured connector [#252177]({{kib-pull}}252177).
* Uses the `location` field to correctly set provider config in AI/Inference Connector creation [#250838]({{kib-pull}}250838).
* Adds the proxy URL setting for product documentation artifact [#250771]({{kib-pull}}250771).
* Adds new preconfigured connectors [#249379]({{kib-pull}}249379).
* Moves the results view buttons closer to the job selection controls in Anomaly Detection [#249261]({{kib-pull}}249261).
* Adds missing {{esql}} commands and functions documentation for inference tasks [#249089]({{kib-pull}}249089).
* Enhances model memory estimation for supplied configurations in anomaly detection [#248479]({{kib-pull}}248479).
* Adds the `timeout` parameter to InferenceChatModel [#248326]({{kib-pull}}248326).
* Adds time window buttons to the date picker [#248142]({{kib-pull}}248142).
* Adds a button to synchronize saved objects in trained models [#247691]({{kib-pull}}247691).
* Refreshes the Overview page [#247573]({{kib-pull}}247573).
* Marks 429 errors as user errors in Inference/AI Connector [#246640]({{kib-pull}}246640).
* Opens matching pattern docs in a new Discover tab [#245695]({{kib-pull}}245695).

**Search**:
* Adds warnings to the **Feature Settings** page for models that are invalid [#262262]({{kib-pull}}262262).
* Deprecates search indices in favor of index management [#260210]({{kib-pull}}260210).
* Adds a **Models** page for inference management [#259374]({{kib-pull}}259374).
* Adds a **Model Settings** UI for inference endpoint assignments [#258871]({{kib-pull}}258871).
* Sets Jina v5 as the default inference endpoint for `semantic_text` fields when it's available [#257464]({{kib-pull}}257464).
* Adds an AI assistant-led onboarding option to the Elasticsearch getting started page [#255192]({{kib-pull}}255192).
* Automatically creates AI connectors for Elastic Inference Service chat completion endpoints when they are added [#254826]({{kib-pull}}254826).
* Adds sorting capabilities to the Inference Endpoints table, allowing users to sort by Endpoint, Service, Type, or Model using a dropdown or by clicking column headers [#252189]({{kib-pull}}252189).
* Adds a summary stats bar to the Inference Endpoints page displaying counts for Services, Models, Types, and Endpoints [#251558]({{kib-pull}}251558).
* Adds a copy-to-clipboard button for inference endpoint names in the Inference Endpoints management page [#251494]({{kib-pull}}251494).
* Improves the External Inference page by hiding the Elasticsearch service provider from the **Add Inference Endpoint** flyout, since Elasticsearch endpoints are managed internally [#261851]({{kib-pull}}261851).
* Adds a model detail flyout with endpoint management [#260307]({{kib-pull}}260307).
* Reduces search latency by switching to long-polling when HTTP/2 multiplexing is available, eliminating unnecessary wait times [#256564]({{kib-pull}}256564).
* Improves the Inference Endpoints management page by adding a view to group by service [#254296]({{kib-pull}}254296).
* Improves the Inference Endpoints management page by adding a view to group by models, making this the default view [#252984]({{kib-pull}}252984).
* Consolidates Type, Preconfigured, and Tech Preview badges under the endpoint name and removes the dedicated Type column in the inference endpoints table [#252621]({{kib-pull}}252621).
* Improves AI connector setup by auto-populating the model field with recommended defaults [#250506]({{kib-pull}}250506).
* Improves the inference endpoints page by adding a Model column and enabling search by model name [#249779]({{kib-pull}}249779).
* Adds descriptions to the `semantic_text` field inference endpoint select [#249265]({{kib-pull}}249265).
* Fixes layout instability in the inference endpoint selector when endpoint names are long [#247417]({{kib-pull}}247417).
* Displays the API key tab if the user has permission, and hides it for users without API key management permissions [#246979]({{kib-pull}}246979).
* Updates the Search homepage design [#246777]({{kib-pull}}246777).

**Workflows**:
* Adds import and export features for workflows [#257976]({{kib-pull}}257976).
* Adds the `workflows.executionFailed` trigger so you can run workflows when another workflow fails. Use it to send notifications (for example, Slack), run cleanup, or trigger retries [#257633]({{kib-pull}}257633).
* Adds a server-side workflow validation endpoint [#254502]({{kib-pull}}254502).
* Makes the manual run API public [#253010]({{kib-pull}}253010).
* Whitelists Streams APIs as Kibana workflow steps [#252068]({{kib-pull}}252068).
* Adds the `entries` Liquid filter for iterating over object keys [#259249]({{kib-pull}}259249).
* Adds cases workflow steps [#253119]({{kib-pull}}253119),[#256922]({{kib-pull}}256922).

### Fixes [kibana-9.4.0-fixes]

**Alerting**:
* Fixes an issue where Stack alerts sent recovery notifications but remained `active` in {{kib}} instead of transitioning to `recovered` [#261012]({{kib-pull}}261012).
* Fixes stale `uiamApiKey` leaking through object spread in rule updates [#263887]({{kib-pull}}263887).
* Fixes OpenAPI alerting rule params schemas missing accepted keys for burn-rate windows and Elasticsearch query `sourceFields` [#263634]({{kib-pull}}263634).
* Fixes an index template update failing due to system-managed fields [#262534]({{kib-pull}}262534).
* Adds the `application/x-zip-compressed` MIME type as an accepted value for cases file attachment [#262414]({{kib-pull}}262414).
* Fixes alert recovery targeting the wrong document when multiple lifecycles exist for the same instance ID [#261012]({{kib-pull}}261012).
* Fixes `cloneRule` leaking source rule API keys to cloned rules [#260549]({{kib-pull}}260549).
* Fixes `incremental_id` drift issues [#258789]({{kib-pull}}258789).
* Fixes Webhook Connector `accessTokenUrl` validation [#258290]({{kib-pull}}258290).
* Fixes additional fields not being included [#257625]({{kib-pull}}257625).
* Fixes a discrepancy between tracked alerts and alerts in task state [#257235]({{kib-pull}}257235).
* Fixes a problem generating a report with multi-page Canvas workpads [#255022]({{kib-pull}}255022).
* Fixes a blank page appearing at the end of PDF exports when using the **Print format** option with an even number of dashboard visualizations [#254957]({{kib-pull}}254957).
* Fixes an error not being caught from `scheduleUnusedUrlsCleanupTask()` [#254574]({{kib-pull}}254574).
* Fixes a bug with PagerDuty where setting the **Custom details** field causes rules to fail [#253683]({{kib-pull}}253683).
* Improves error handling within the content stream code for multiple reporting attempts [#252982]({{kib-pull}}252982).
* Fixes rule execution failing due to null execution UUIDs [#252618]({{kib-pull}}252618).
* Improves handling of `204` responses [#251090]({{kib-pull}}251090).
* Fixes timestamp override for {{esql}} CSV scheduled reports with relative time ranges [#248169]({{kib-pull}}248169).
* Fixes **Failed to check if maintenance windows are active** error [#261048]({{kib-pull}}261048).
* Updates `total_event` in the Elasticsearch document when attaching an event [#247996]({{kib-pull}}247996).
* Encodes the search term in the cases page [#247992]({{kib-pull}}247992).
* Adds max character validation to the email connector params and config [#246453]({{kib-pull}}246453).
* Fixes the wrong time zone being applied when a CSV report has a local date comparison [#244405]({{kib-pull}}244405).

**Connectivity**:
* Fixes `defaultModel` not being injected for the **Other** OpenAI provider on run and test sub-actions [#260747]({{kib-pull}}260747).
* Fixes MCP connectors ignoring the proxy and SSL configuration from the actions plugin [#255813]({{kib-pull}}255813).
* Adds the datasource name to the namespace to allow creating multiple sources of the same type [#249123]({{kib-pull}}249123).

**Dashboards and Visualizations**:
* Fixes an issue that could prevent a dashboard from showing its latest saved state [#262695]({{kib-pull}}262695).
* Prevents a false positive warning about unsaved changes when sharing a dashboard while in View Mode [#261051]({{kib-pull}}261051).
* Fixes regressions for space-relative links and same-window target [#260782]({{kib-pull}}260782).
* Improves {{esql}} suggestions logic in Lens [#258475]({{kib-pull}}258475).
* Adjusts scroll behavior when dropping a panel to a new position [#258445]({{kib-pull}}258445).
* Fixes screen reader announcements when entering full screen mode on a dashboard [#258230]({{kib-pull}}258230).
* Fixes an issue with logic for detecting unsaved changes for dashboards in non-default spaces [#257762]({{kib-pull}}257762).
* Fixes an issue where visualizations stayed focused after closing the variables editor flyout [#257263]({{kib-pull}}257263).
* Fixes **Add from library** adding incorrect embeddable state [#257261]({{kib-pull}}257261).
* Fixes dashboard panels getting stuck in infinite loading state after an error instead of showing error messages [#257188]({{kib-pull}}257188).
* Fixes an issue where editing a library visualization would correctly save changes but visually show its previous saved state in dashboards referencing that visualization until the page was refreshed [#256984]({{kib-pull}}256984).
* Stops adding a default title when creating {{esql}} charts in Lens [#256475]({{kib-pull}}256475).
* Fixes the pinned state for variable ({{esql}}) and range slider controls [#256035]({{kib-pull}}256035).
* Fixes `timeFilter`'s `quick` mode in Maps stored state, that could prevent maps from loading [#255178]({{kib-pull}}255178).
* Fixes an issue where saving a dashboard included access control features when a user profile, which is required for access control, was not available [#255065]({{kib-pull}}255065).
* Fixes an issue occurring when saving a map containing filters [#253537]({{kib-pull}}253537).
* Fixes configuration panel scrolling in the Lens editor when the content exceeds available height [#253247]({{kib-pull}}253247).
* Changes dashboard background color to white [#253068]({{kib-pull}}253068).
* Changes the default height of link panels to 2 rows [#252707]({{kib-pull}}252707).
* Fixes the library annotation group not syncing across panels after an update in Lens [#252640]({{kib-pull}}252640).
* Fixes KQL character escaping when a query is generated from the Top values column (breakdown) in Lens [#250925]({{kib-pull}}250925).
* Fixes an issue where PDF/PNG reports are cut off at the end when a dashboard has a markdown panel [#249644]({{kib-pull}}249644).
* Limits variable suggestions to variables within scope [#248365]({{kib-pull}}248365).
* Re-fetches control options when the timerange changes [#248068]({{kib-pull}}248068).
* Fixes link color contrast in Lens data tables [#247721]({{kib-pull}}247721).
* Removes `| LIMIT 10` from the {{esql}} panel in dashboards when creating a visualization in Lens [#247427]({{kib-pull}}247427).
* Fixes compound filters showing unsaved changes on dashboard load [#247309]({{kib-pull}}247309).
* Increases default top values from 3 or 5 to 9 categories in Lens [#247015]({{kib-pull}}247015).
* Fixes the handling of a quote as a dead key [#246773]({{kib-pull}}246773).
* Fixes an issue where embeddables cannot load when no references are provided [#257779]({{kib-pull}}257779).
* Fixes `runtime_mappings` being ignored or overridden in Vega visualization data requests [#253560]({{kib-pull}}253560).
* Changes the Gauge chart default color palette to the status palette [#246734]({{kib-pull}}246734).

**Data ingestion and Fleet**:
* Fixes package policy count filters: uses `NOT latest_revision:false` instead of `latest_revision:true` [#263717]({{kib-pull}}263717).
* Disables the output selector for managed policies in the package policy edit form [#263494]({{kib-pull}}263494).
* Fixes permissions for spanevents stored in logs data streams [#263415]({{kib-pull}}263415).
* Handles compressed responses from {{es}} [#262394]({{kib-pull}}262394).
* Fixes the table sorting announcement for accessibility [#262226]({{kib-pull}}262226).
* Fixes the learn more focus for accessibility [#261902]({{kib-pull}}261902).
* Fixes **Define as JSON** announcement for accessibility [#261896]({{kib-pull}}261896).
* Fixes the pipelines table row index announcement for accessibility [#261369]({{kib-pull}}261369).
* Includes `input_output` in inference processor [#260517]({{kib-pull}}260517).
* Fixes the selected log level when there is a policy override [#259425]({{kib-pull}}259425).
* Avoids icon announcement duplication for accessibility [#259185]({{kib-pull}}259185).
* Fixes processors accessibility announcements [#259096]({{kib-pull}}259096).
* Adds version-specific policies telemetry [#259031]({{kib-pull}}259031).
* Fixes space-awareness for Fleet bulk agent actions (unenroll, upgrade, reassign to policy) [#258582]({{kib-pull}}258582).
* Fixes an auto upgrade bug when upgrading agents in other policies interfered with the calculation [#258387]({{kib-pull}}258387).
* Validates generated OpenAPI output [#258267]({{kib-pull}}258267).
* Fixes package policy creation failing with a `data_stream.type` validation error for input-only integrations that use dynamic signal types, such as OpenTelemetry collector packages [#258143]({{kib-pull}}258143).
* Improves error handling in debug API [#258115]({{kib-pull}}258115).
* Fixes the unenroll task and adds an FTR test [#255726]({{kib-pull}}255726).
* Fixes the incorrect installation of assets [#254923]({{kib-pull}}254923).
* Filters out unenrolled agents in the cleanup policy revisions task [#254899]({{kib-pull}}254899).
* Fixes an issue where an agent rolled back after an upgrade could not be upgraded again in the Fleet UI [#253850]({{kib-pull}}253850).
* Fixes a TypeError when an integration has no SVG icons [#251308]({{kib-pull}}251308).
* Adds back support for generating a CSV report of Fleet agent data in serverless environments [#247185]({{kib-pull}}247185).

**Discover**:
* Fixes the date picker showing empty when switching from KQL to {{esql}} [#261175]({{kib-pull}}261175).
* Fixes a tab URL state leak when leaving Discover [#262929]({{kib-pull}}262929).
* Resets the time field when the updated index pattern does not have it [#262001]({{kib-pull}}262001).
* Resets the default profile state when transitioning between tab modes [#255226]({{kib-pull}}255226).
* Makes matches cells expandable for long field filter matches [#255093]({{kib-pull}}255093).
* Fixes URL, Badge, Color, and other field formatters incorrectly rendering fields with missing or null values [#251892]({{kib-pull}}251892).
* Fixes filtering out null values from the Discover histogram legend in {{esql}} mode [#249302]({{kib-pull}}249302).
* Fixes **Search entire time range** for date nanos [#248495]({{kib-pull}}248495).
* Prevents doc viewer flyout tabs from unnecessarily re-mounting on query refresh [#248203]({{kib-pull}}248203).
* Fixes dropdown menus staying open when switching tabs [#247836]({{kib-pull}}247836).
* Makes static-lookup formatter work with aggregated boolean fields [#249311]({{kib-pull}}249311).
* Adds a check to ensure {{esql}} is valid before matching the Metrics profile [#248917]({{kib-pull}}248917).
* Prevents losing draft queries when switching tabs [#247968]({{kib-pull}}247968).
* Fixes an issue where quickly opened tabs could not complete loading [#246941]({{kib-pull}}246941).
* Fixes the default app state handling when detecting unsaved changes [#246664]({{kib-pull}}246664).

**{{esql}} editor**:
* Fixes {{esql}} multi-value filtering with `STATS` [#260998]({{kib-pull}}260998).
* Fixes `STATS` generated columns with inline `WHERE` [#260196]({{kib-pull}}260196).
* When no local indices are available, the {{esql}} query suggestion now correctly considers remote indices [#257340]({{kib-pull}}257340).
* Fixes {{esql}} variable controls not displaying server-side errors in the editor [#263020]({{kib-pull}}263020).
* Fixes autocomplete fetches piling up without cancellation when typing rapidly in the {{esql}} editor [#255664]({{kib-pull}}255664).
* Fixes incorrect validation of the `TS` (time series) command [#253635]({{kib-pull}}253635).
* Fixes some `GROK` patterns not being recognized, which caused columns to appear as unknown [#246871]({{kib-pull}}246871).
* Aborts in-flight long-running queries for {{esql}} controls [#254487]({{kib-pull}}254487).
* Fixes incorrect KQL bar results for some indices [#254119]({{kib-pull}}254119).

**Elastic Observability solution**:
For the Elastic Observability 9.4.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.4.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Sets `auto_expand_replicas` to fix yellow health on single-node Elasticsearch clusters [#263096]({{kib-pull}}263096).
* Allows space color to be cleared, falling back to default [#261826]({{kib-pull}}261826).
* Fixes the data stream and indices duplication for accessibility [#261786]({{kib-pull}}261786).
* Fixes an incorrect announcement for accessibility [#261603]({{kib-pull}}261603).
* Announces policy button with distinguishable names for accessibility [#261313]({{kib-pull}}261313).
* Prevents duplicate **Leave without saving?** modal on solution view cancel [#260958]({{kib-pull}}260958).
* Fixes inactive component template row focus and badge accessibility labels [#260719]({{kib-pull}}260719).
* Fetches the last available version [#259798]({{kib-pull}}259798).
* Fixes the Stack Monitoring shard legend not showing node placement [#257854]({{kib-pull}}257854).
* Fixes Stack Monitoring Elasticsearch nodes CPU usage sorting [#257852]({{kib-pull}}257852).
* Fixes an issue where the Kibana JSON logger could print a JSON object with a large number of numbered keys [#256233]({{kib-pull}}256233).
* Resolves an issue with the spaces list displaying **No spaces match** text on load [#255654]({{kib-pull}}255654).
* Adds `waitFor` for the privilege button [#255094]({{kib-pull}}255094).
* Fixes the embeddable console auto-closing on chrome/overlay clicks [#253382]({{kib-pull}}253382).
* Fixes a problem loading the doc count in index management when viewing larger page sizes with long index names [#252422]({{kib-pull}}252422).
* Fixes share feature rounding [#251073]({{kib-pull}}251073).
* Handles paging through more than 10,000 API keys [#250826]({{kib-pull}}250826).
* Fixes Stack Monitoring Recent Log Entries timestamps to respect Kibana's time zone setting (`dateFormat:tz`) [#249016]({{kib-pull}}249016).
* Fixes an issue with share modal where all time ranges were being shared as absolute [#248804]({{kib-pull}}248804).
* Fixes `createAuditEvents` always returning failure as outcome [#247152]({{kib-pull}}247152).
* Fixes the monitoring breadcrumbs for the solution view [#249751]({{kib-pull}}249751).

**Machine Learning**:
* Ensures the single metric chart shows anomaly actions correctly in Anomaly Explorer [#263925]({{kib-pull}}263925).
* Formats `time_of_day` / `time_of_week` values in anomaly detection alerting rule notifications and results preview [#261034]({{kib-pull}}261034).
* Fixes the anomaly swim lane embeddable refresh in Anomaly Detection [#259962]({{kib-pull}}259962).
* Fixes a jobs list console error in Data frame analytics [#258591]({{kib-pull}}258591).
* Disables start and update deployment actions for Rerank models in trained models [#257400]({{kib-pull}}257400).
* Fixes the field statistics saved search not updating when the dashboard changes filter [#257241]({{kib-pull}}257241).
* Fixes the update of the job rules flyout in Anomaly Detection Single Metric Viewer [#257196]({{kib-pull}}257196).
* Fixes screen reader announcements for flyouts [#256409]({{kib-pull}}256409).
* Improves Smart Grouping performance and re-enables it in Log rate analysis [#253704]({{kib-pull}}253704).
* Fixes headings in Log rate and pattern analysis and Change point detection for accessibility [#253266]({{kib-pull}}253266).
* Fixes the today and this week filters for Log Rate and Pattern Analysis embeddables [#252925]({{kib-pull}}252925).
* Fixes the file size limit check in file upload [#251515]({{kib-pull}}251515).
* Fixes occasional file preview corruption in file upload [#250532]({{kib-pull}}250532).
* Fixes word break in Anomaly Detection page titles [#250058]({{kib-pull}}250058).
* Passes abort signal to Elasticsearch in file upload [#249623]({{kib-pull}}249623).
* Updates the Packetbeat DNS tunneling datafeed to include runtime mappings [#249317]({{kib-pull}}249317).
* Fixes counter metric fields being missing in the Anomaly detection dropdown [#248187]({{kib-pull}}248187).
* Fixes broken Data Visualizer and AIOps navigation breadcrumbs and sidebar in solutions [#248167]({{kib-pull}}248167).
* Disables {{esql}} field stats for TS command [#247641]({{kib-pull}}247641).
* Fixes the display of the map view for small screen sizes in Data Visualizer [#247615]({{kib-pull}}247615).
* Fixes an anomaly chart empty query bug [#246841]({{kib-pull}}246841).
* Fixes deanonymization offset drift and adds regression coverage [#256112]({{kib-pull}}256112).
* Improves anonymization error messages when the NER model is not available [#247696]({{kib-pull}}247696).
* Adds a refusal field to assistant conversations [#243423]({{kib-pull}}243423).

**Management**:
* Fixes the code box stale announcement for accessibility [#261921]({{kib-pull}}261921).
* Announces data streams stats toggle change for accessibility [#261911]({{kib-pull}}261911).
* Shows all `source_index` entries when `source_index` is an array [#261875]({{kib-pull}}261875).
* Avoids search template announcement duplication for accessibility [#261585]({{kib-pull}}261585).
* Fixes the data streams table row index announcement for accessibility [#261366]({{kib-pull}}261366).
* Avoids duplications on icon announcement in **Edit policy** for accessibility [#261324]({{kib-pull}}261324).
* Fixes policy list actions tooltip screen reader duplication for accessibility [#261322]({{kib-pull}}261322).
* Fixes copy buttons announcement duplications for accessibility [#261311]({{kib-pull}}261311).
* Fixes the gray color announcement in the Transform list for accessibility [#261307]({{kib-pull}}261307).
* Announces an invalid field for accessibility [#260673]({{kib-pull}}260673).
* Introduces polling for the summary extension [#260447]({{kib-pull}}260447).
* Returns **Create Transform** focus to button [#258095]({{kib-pull}}258095).
* Enhances screen reader notifications for bulk actions in Index Management tables [#257089]({{kib-pull}}257089).
* Fixes the incorrect announcement options [#256948]({{kib-pull}}256948).
* Improves the name announcement in the index mode modal [#256392]({{kib-pull}}256392).
* Displays ILM name and link when `prefer_ilm` is set. Index management's data view list now shows the current configuration in the **Retention** column [#254609]({{kib-pull}}254609).
* Fixes a bug when adding to an index template [#249168]({{kib-pull}}249168).
* Fixes an indented body highlighting regression in **Dev Tools Console** [#257539]({{kib-pull}}257539).
* Fixes Console autocomplete to insert `{}`/`[]` snippets instead of quoted braces when selecting suggestions in request bodies [#256286]({{kib-pull}}256286).
* Fixes syntax highlighting for strings with unicode characters in **Dev Tools Console** [#255649]({{kib-pull}}255649).
* Fixes an issue in **Dev Tools Console** where closing nested braces broke syntax highlighting for subsequent elements [#255426]({{kib-pull}}255426).
* Fixes autocomplete not working in embedded console [#253306]({{kib-pull}}253306).
* Prevents cloned managed ILM policies from being marked as managed [#248586]({{kib-pull}}248586).

**Search**:
* Fixes the save confirmation message not appearing after saving changes on the **Feature Settings** page [#263768]({{kib-pull}}263768).
* Fixes the query rules UI rejecting case variants as duplicate values [#259506]({{kib-pull}}259506).
* Fixes the query ruleset save deleting filtered-out rules [#259503]({{kib-pull}}259503).
* Fixes the **Convert to lookup index** action being permanently disabled on the index list view in stateful deployments [#259449]({{kib-pull}}259449).
* Removes the `exact_fuzzy` option from the Query Rules UI [#258278]({{kib-pull}}258278).
* Prevents **Add field** from overwriting existing mappings [#256728]({{kib-pull}}256728).
* Fixes {{esql}} tool crash with optional null parameters [#256588]({{kib-pull}}256588).
* Fixes incompatible inference endpoints being selectable in the semantic text field [#256586]({{kib-pull}}256586).
* Fixes Search Playground routes to limit the maximum size of arrays [#255881]({{kib-pull}}255881).
* Fixes the focus behavior when there are errors in the connector flyout form [#255770]({{kib-pull}}255770).
* Fixes the homepage throwing errors when the license level is below Enterprise [#251484]({{kib-pull}}251484).
* Reduces background polling on the Index Details page to avoid unnecessary API requests [#251446]({{kib-pull}}251446).
* Fixes links being visible on Search homepage when user doesn't have access [#251437]({{kib-pull}}251437).
* Fixes AI Connector form fields incorrectly resetting to default values when users clear them using backspace [#251095]({{kib-pull}}251095).
* Fixes the agents count not updating on the homepage [#248657]({{kib-pull}}248657).
* Fixes an issue when running Elasticsearch with a Basic license, where users could encounter errors when updating index mappings. Mapping updates now work as expected while advanced semantic text features continue to require the appropriate license [#248462]({{kib-pull}}248462).
* Fixes OpenAI connector header add flow so the newly added header Key input receives focus for accessibility [#248204]({{kib-pull}}248204).
* Disables **API keys** button on Elasticsearch homepage when logged in user has insufficient permissions [#248072]({{kib-pull}}248072).
* Fixes **Show API key** button aria-label not updating to **Hide API key** when toggled for accessibility [#247982]({{kib-pull}}247982).
* Fixes the token count display showing "NaN" in Search Playground [#246589]({{kib-pull}}246589).

**Elastic Agent Builder**:
* Fixes an EIS OpenAI GPT-OSS 120B reasoning error [#248943]({{kib-pull}}248943).
* Fixes the server-side search in the user prompts API [#250882]({{kib-pull}}250882).
* Fixes Agent Builder index search support for special text fields `match_only_text` and `pattern_text` [#252082]({{kib-pull}}252082).
* Propagates connector API errors [#252372]({{kib-pull}}252372).
* Fixes a UI bug with the workflow tool type [#252563]({{kib-pull}}252563).
* Fixes workflow tools: choice parameters accepted invalid inputs [#259282]({{kib-pull}}259282).
* Adds RBAC checks to new Agentic pages [#261895]({{kib-pull}}261895).
* Fixes a bug with resetting of agent id [#263044]({{kib-pull}}263044).
* Upgrades hono and @hono/node-server dependency [#263794]({{kib-pull}}263794).
* Renders an inline attachment loading skeleton during streaming [#264408]({{kib-pull}}264408).
* Fixes an issue where index search tools would skip non-searchable fields, causing incomplete search results [#257993]({{kib-pull}}257993).
* Adds attachment origin to Converse API — accepts optional `origin` on attachments for by-reference flows, and rejects attachments with neither `data` nor `origin` [#259043]({{kib-pull}}259043).
* Fixes a bug in the `platform.core.search` tool and `index_search` tool type where nested fields were ignored when searching for matching documents [#255914]({{kib-pull}}255914).
* Fixes {{esql}} test tool failing when the numerical value is zero [#251901]({{kib-pull}}251901).
* Fixes a bug where Agent Builder Index Search tools would fail on aliases that contained `semantic_text` fields [#247877]({{kib-pull}}247877).

**Workflows**:
* Fixes connector step icons falling back to plugs in workflow list [#263880]({{kib-pull}}263880).
* Adds input text sanitization [#259262]({{kib-pull}}259262).
* Validates HTTP connector URL against `allowedHosts` at execution time [#258080]({{kib-pull}}258080).
* Uses correct URL in `viewInAppUrl` and fixes `??` bug in redirect [#257910]({{kib-pull}}257910).
* Fixes false validation errors for item/index in `data.map` steps [#257703]({{kib-pull}}257703).
* Fixes an accessibility issue in the table with zoom [#257097]({{kib-pull}}257097).
* Adds support for native YAML arrays for foreach step [#256298]({{kib-pull}}256298).
* Fixes false Liquid validation errors from YAML comments [#256237]({{kib-pull}}256237).
* Adds a generate API key server-side implementation [#256083]({{kib-pull}}256083).
* Fixes liquidjs validation for variables used before assignment [#255337]({{kib-pull}}255337).
* Fixes glitchy **Attributes** rendering [#255173]({{kib-pull}}255173).
* Propagates inference errors [#254815]({{kib-pull}}254815).
* Adds server-side validation for workflow inputs before execution [#254546]({{kib-pull}}254546).
* Fixes execution tree clipping when the foreach step has many iterations [#253576]({{kib-pull}}253576).
* Fixes the scrollbars color in Safari when the macOS appearance setting is the opposite of the selected Kibana Color Mode [#253484]({{kib-pull}}253484).
* Fixes false validation errors for template-local variables in Liquid templates [#253405]({{kib-pull}}253405).
* Adds datemath support to KQL evaluator [#252840]({{kib-pull}}252840).
* Fixes the create new tool page when switching types [#252811]({{kib-pull}}252811).
* Prevents table sorting when toggling the workflow enable state [#252724]({{kib-pull}}252724).
* Strips system-managed date fields from ingest pipelines before PUT [#252579]({{kib-pull}}252579).

## 9.3.8 [kibana-9.3.8-release-notes]

::::{important} 
The 9.3.8 release contains fixes for potential security vulnerabilities. For details, go to [security announcements](https://discuss.elastic.co/c/announcements/security-announcements/31).
::::

### Features and enhancements [kibana-9.3.8-features-enhancements]

**Data ingestion and Fleet**:
* Adds an optional `dryRun` flag to {{fleet}} bulk agent API endpoints so callers can preview how many agents would be affected without writing changes [#276377]({{kib-pull}}276377).

**Elastic Observability solution**:
For the Elastic Observability 9.3.8 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).


### Fixes [kibana-9.3.8-fixes]

**Alerting**:
* Prevents the Task Manager invalidate task from invalidating an API key that is still shared by other live tasks, which caused those tasks to fail with a security exception [#275157]({{kib-pull}}275157).
* Defaults a missing reporting job `version` parameter to the current {{kib}} version instead of showing a hardcoded `7.14.0` value [#275469]({{kib-pull}}275469).
* Fixes **Save and return** for Lens visualizations embedded from the Cases editor so the comment updates correctly [#275117]({{kib-pull}}275117).
* Preserves `context.sourceFields` from the active alert in {{es}} query rule recovery actions so recovery templates can still reference those field values [#274686]({{kib-pull}}274686).

**Dashboards and Visualizations**:
* Limits the Canvas `createTable` expression `rowCount` to a maximum of `10000`, matching the default {{es}} `index.max_result_window` [#276502]({{kib-pull}}276502).

**Data ingestion and Fleet**:
* Fixes `escape_string` values that contain double quotes from corrupting surrounding agent policy YAML [#279391]({{kib-pull}}279391).
* Fixes resetting preconfigured agent policies aborting with a 404 on deployments where space awareness is disabled [#276742]({{kib-pull}}276742).
* Deletes orphaned `multiple-isolated` saved objects before package import to prevent `ambiguous_conflict` errors that blocked integration install or upgrade [#275552]({{kib-pull}}275552).

**Developer tools**:
* Fixes Console autocomplete so nested object fields and multi-fields in index mapping bodies suggest mapping options again [#278508]({{kib-pull}}278508).
* Fixes Console requests that combine comments with triple-quote strings failing with `x_content_e_o_f_exception` [#277259]({{kib-pull}}277259).
* Fixes a Windows-specific code editor issue that could corrupt multi-line edited text after refresh [#277007]({{kib-pull}}277007).
* Fixes the Console **Copy** button silently failing to copy response output [#276365]({{kib-pull}}276365).
* Fixes Console autocomplete matching an incorrect API endpoint when a URL matches both a literal path and a parameterized path [#276239]({{kib-pull}}276239).
* Improves Console {{esql}} source autocomplete by reusing a fresh source list instead of refetching it on every keystroke [#275535]({{kib-pull}}275535).

**Elastic Observability solution**:
For the Elastic Observability 9.3.8 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.8 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Prevents removing all spaces from a {{ml}} job or trained model through the spaces update APIs [#276490]({{kib-pull}}276490).
* Restricts the clear audit messages API so users can only clear messages for jobs they can access, and only against valid notification indices [#276419]({{kib-pull}}276419).
* Fixes a crash in {{esql}} query correction when an LLM generates a multi-line `WHERE` clause [#277153]({{kib-pull}}277153).

## 9.3.7 [kibana-9.3.7-release-notes]

### Fixes [kibana-9.3.7-fixes]

**Alerting and cases**:
* Fixes case pushes only stamping a subset of attachments, which caused the alert count comment to be duplicated in the external system on every push [#274451]({{kib-pull}}274451).

**Connectivity**:
* Fixes HTTP connector TLS options when connecting through proxies [#269898]({{kib-pull}}269898).

**Dashboards and Visualizations**:
* Fixes **Canvas** autoplay not advancing past the first page [#272619]({{kib-pull}}272619).

**Data ingestion and Fleet**:
* Fixes the agentless enrollment flyout for content connector integrations to show a connector configuration link instead of waiting for incoming data that cannot arrive until the connector is set up [#274832]({{kib-pull}}274832).
* Improves `POST /api/fleet/setup` performance for deployments with a large number of configured outputs by no longer decrypting every output on each call [#273848]({{kib-pull}}273848).
* Fixes integration category filters sticking in place when scrolling the **Integrations** page on mobile [#273499]({{kib-pull}}273499).
* Fixes a crash in the **Integrations** view when a package has no icon [#273191]({{kib-pull}}273191).

**Discover**:
* Fixes the {{esql}} document summary column counting `null` values against the displayed field limit, which could hide fields with real values behind an "and X more fields" label [#273610]({{kib-pull}}273610).

**Elastic Observability solution**:
For the Elastic Observability 9.3.7 release information, refer to [Elastic Observability release notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.7 release information, refer to [Elastic Security release notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes an issue where the Kibana JSON logger could produce JSON objects with a large number of numbered keys [#256233]({{kib-pull}}256233).
* Fixes the Files plugin blob download to return the requested file type [#274783]({{kib-pull}}274783).

**Management**:
* Fixes **Dev Tools Console** autocomplete in query filter context to suggest query DSL instead of the obsolete Elasticsearch 1.x filter DSL [#272907]({{kib-pull}}272907).

## 9.3.6 [kibana-9.3.6-release-notes]

### Fixes [kibana-9.3.6-fixes]

**Alerting**:
* Fixes the **Stack Alerts** page fetching alerts twice on initial load by deferring table rendering until filter controls have finished initializing [#271441]({{kib-pull}}271441).

**Connectivity**:
* Removes the **Content Connectors** page from the menu for users who didn't have the appropriate role privileges [#271709]({{kib-pull}}271709).

**Dashboards and Visualizations**:
* Fixes a stale closure in the Canvas autoplay timer that could advance to the wrong slide when slides were added or removed while autoplay was running [#268398]({{kib-pull}}268398).

**Data ingestion and Fleet**:
* Optimizes `GET /api/fleet/agent_policies` (with `withAgentCount=true`) to compute agent counts in a single bucketed aggregation instead of multiple queries per policy, significantly reducing response time for deployments with many agent policies [#272429]({{kib-pull}}272429).
* Fixes integration package reinstalls and upgrades performed from a space different from the original installation space incorrectly bucketing {{kib}} asset references, causing the **Assets** tab to display raw UUIDs instead of asset titles [#271800]({{kib-pull}}271800).
* Fixes variable leakage and duplication between policy templates in input packages that define multiple policy templates [#273364]({{kib-pull}}273364).
* Fixes security rule names not displaying in the integration **Assets** accordion when the rule object has no `title` field [#272089]({{kib-pull}}272089).
* Fixes the agent logging level dropdown on the **Settings** tab not updating after **Reset to policy** is applied, so the displayed level now stays in sync with Fleet-polled agent metadata [#271964]({{kib-pull}}271964).

**Discover**:
* Fixes the **Extend** action icon in the **Background searches** row actions menu being invisible in dark mode by rendering it as an inline SVG that inherits the surrounding icon color [#272754]({{kib-pull}}272754).
* Fixes slow KQL parsing caused by long runs of whitespace by improving keyword-adjacent whitespace handling in the KQL grammar [#266512]({{kib-pull}}266512).

**Elastic Observability solution**:
For the Elastic Observability 9.3.6 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.6 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Adds `notifications.connectors.default.email` to the list of supported Docker environment variables [#272761]({{kib-pull}}272761).

## 9.3.5 [kibana-9.3.5-release-notes]

:::{important}
The 9.3.5 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Fixes [kibana-9.3.5-fixes]

**Alerting and cases**:
* Fixes {{stack}} rule upgrades failing when rule action `params` values exceed Elasticsearch field size limits by adding `ignore_above: 4096` to the `actions.params` mapping [#269467]({{kib-pull}}269467).
* Fixes alert index template updates failing when auto-increasing `total_fields.limit` because system-managed read-only fields were included in the update request [#262534]({{kib-pull}}262534).
* Fixes phrase search in the **All Cases** view so quoted queries match exact phrases and unquoted queries match individual terms [#266827]({{kib-pull}}266827).

**Connectivity**:
* Fixes the email connector to reject malformed email addresses (for example, addresses with leading or trailing hyphens in the local part or domain labels) that mail servers would reject, preventing unnecessary SMTP connection attempts. Existing connectors saved with invalid addresses will fail validation after upgrade and must be updated [#268496]({{kib-pull}}268496).

**Dashboards and Visualizations**:
* Fixes a regression where the dashboard remained locked in an open-flyout state after closing the control edit flyout when editing an existing query-based variable control [#267605]({{kib-pull}}267605).

**Data ingestion and Fleet**:
* Fixes agent policy background tasks failing with a `parse_exception` by sorting agent policies on `updated_at` instead of the non-existent `created_at` field [#267285]({{kib-pull}}267285).
* Fixes a race condition during async integration knowledge base installation that could clear `installed_es` asset references for input packages and leave the **Assets** tab blank [#266841]({{kib-pull}}266841).
* Uses password fields instead of cleartext inputs for multi-value secret variables in integration policy forms [#266823]({{kib-pull}}266823).

**Discover**:
* Fixes an issue in Discover's {{esql}} mode so the expanded document flyout correctly stays on the same result after a refresh when `METADATA _index, _id` is available, and shows the original document without pagination when that result is no longer in the refreshed set [#268328]({{kib-pull}}268328).
* Ensures CSV exports from Discover use the absolute time range for the current session so exported data matches what you see on screen [#255005]({{kib-pull}}255005).

**Elastic Observability solution**:
For the Elastic Observability 9.3.5 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.5 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes date conversion in the file sharing service [#265131]({{kib-pull}}265131).

**Machine Learning**:
* Fixes Anomaly Detection chart markers in the Single Metric Viewer so sparse data points with a single value in the chart time range remain visible without hovering [#263632]({{kib-pull}}263632).

**Management**:
* Fixes the **IP Location** processor in **Ingest pipelines** saving the wrong `database_file` and showing duplicate selections when a local database filename matches a managed database label [#265740]({{kib-pull}}265740).
* Adds accessible names to modals and popovers across Stack Management pages to improve screen reader support [#269652]({{kib-pull}}269652).
* Fixes client-side navigation in the content connectors UI to honor `server.basePath` and {{kib}} space prefixes, resolving 404 errors on connector detail tabs and the post-creation **Manage connector** action [#269571]({{kib-pull}}269571).
* Prevents each keystroke in the **Advanced Settings** search bar from adding a browser history entry, so the back button navigates away from the page in one step [#266278]({{kib-pull}}266278).

**Search**:
* Fixes query rules API routes to limit the maximum size of arrays accepted in request data [#265495]({{kib-pull}}265495).
* Fixes the Search Applications document explorer rendering HTML markup from field `.snippet` values [#265319]({{kib-pull}}265319).

## 9.3.4 [kibana-9.3.4-release-notes]

### Features and enhancements [kibana-9.3.4-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.3.4 release information, refer to [Elastic Observability Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.4 release information, refer to [Elastic Security Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Remembers the pagination state when navigating back from an edit on the **Users** page, instead of always returning to page 1 and resetting the search [#261152]({{kib-pull}}261152).

### Fixes [kibana-9.3.4-fixes]

**Alerting**:
* Fixes an issue where Stack alerts sent recovery notifications but remained `active` in {{kib}} instead of transitioning to `recovered` [#261012]({{kib-pull}}261012).
* Adds the `application/x-zip-compressed` MIME type as an accepted value for case file attachments [#262414]({{kib-pull}}262414).
* Fixes the "Failed to check if maintenance windows are active" error [#261048]({{kib-pull}}261048).

**Data ingestion and Fleet**:
* Fixes YAML file downloads being truncated at the first `#` character by properly URL-encoding the content [#264083]({{kib-pull}}264083).
* Fixes package policy count filters to correctly identify non-latest revisions [#263717]({{kib-pull}}263717).
* Only auto-installs content packages that are newer than the installed version [#262509]({{kib-pull}}262509).
* Fixes Fleet Server diagnostic bundles failing to download when `elasticsearch.compression` is enabled [#262394]({{kib-pull}}262394).
* Fixes missing sort-state announcements for screen readers in the **Ingest pipelines** list [#262226]({{kib-pull}}262226).
* Fixes focus management for the **Learn more** link [#261902]({{kib-pull}}261902).
* Fixes screen reader announcements for the **Define as JSON** toggle [#261896]({{kib-pull}}261896).
* Fixes screen readers announcing duplicate row indices in the **Ingest pipelines** list [#261369]({{kib-pull}}261369).
* Fixes the inference processor form to accept the `input_output` configuration shape [#260517]({{kib-pull}}260517).
* Fixes screen readers announcing icon labels twice in the **Ingest pipelines** list [#259185]({{kib-pull}}259185).
* Fixes screen readers incorrectly combining button announcements on the **Create Pipeline** page [#261603]({{kib-pull}}261603).

**Data management**:
* Fixes stale screen reader announcements in code boxes [#261921]({{kib-pull}}261921).
* Fixes the transforms detail summary to show all `source_index` entries when `source_index` is an array [#261875]({{kib-pull}}261875).
* Fixes screen readers announcing search template options twice [#261585]({{kib-pull}}261585).
* Fixes screen readers announcing duplicate row indices on the data streams table [#261366]({{kib-pull}}261366).
* Fixes screen readers announcing icon labels twice in the **Edit policy** flyout [#261324]({{kib-pull}}261324).
* Fixes screen readers announcing policy actions tooltip text twice in the index lifecycle policies list [#261322]({{kib-pull}}261322).
* Fixes screen readers announcing copy button labels twice [#261311]({{kib-pull}}261311).
* Fixes screen readers announcing grey color badge text twice in the transforms list [#261307]({{kib-pull}}261307).
* Fixes screen readers not announcing invalid field validation errors [#260673]({{kib-pull}}260673).

**Discover**:
* Resets the time field when the updated index pattern does not include it [#262001]({{kib-pull}}262001).
* Fixes {{esql}} multi-value filtering with `STATS` [#260998]({{kib-pull}}260998).

**Kibana platform**:
* Adjusts the **API Key** flyout width [#263858]({{kib-pull}}263858).
* Allows space colors to be cleared, falling back to the default [#261826]({{kib-pull}}261826).
* Fixes screen readers announcing data stream and index options twice in the **Create policy** and **Restore snapshot** selectable lists [#261786]({{kib-pull}}261786).
* Fixes policy buttons to have distinguishable names for screen readers [#261313]({{kib-pull}}261313).

**Machine Learning**:
* Fixes the single metric chart in Anomaly Explorer not showing anomaly actions correctly [#263925]({{kib-pull}}263925).
* Updates the `hono` and `@hono/node-server` dependencies [#263794]({{kib-pull}}263794).
* Fixes execution tree clipping when `foreach` has many iterations [#253576]({{kib-pull}}253576).

## 9.3.3 [kibana-9.3.3-release-notes]

% ::::{NOTE}
% ::::

### Fixes [kibana-9.3.3-fixes]

**Alerting**:
* Fixes Webhook Connector `accessTokenUrl` validation [#258290]({{kib-pull}}258290).

**Dashboards and Visualizations**:
* Adjusts scrolling when you drag and drop a dashboard panel to avoid jumping [#258445]({{kib-pull}}258445).
* Fixes Canvas library embeddables failing to load when `savedObjectId` is present without saved object references [#257779]({{kib-pull}}257779).
* Fixes a race condition in the dashboard backup service and removes unnecessary error toasts [#257762]({{kib-pull}}257762).
* Fixes **Add from library** in Canvas creating incorrect embeddable state [#257261]({{kib-pull}}257261).
* Fixes Lens panels appearing to revert after inline edits until you refresh the page, even though changes are saved [#256984]({{kib-pull}}256984).

**Data ingestion and Fleet**:
* Improves screen reader announcements and focus when moving processors in the ingest pipeline editor [#259096]({{kib-pull}}259096).
* Fixes Fleet bulk agent actions (unenroll, upgrade, reassign to policy) not respecting the current space when selection uses a kuery filter [#258582]({{kib-pull}}258582).
* Fixes automatic agent upgrades stopping early with “target percentage already reached” because agents upgrading in other policies are also counted [#258387]({{kib-pull}}258387).

**Data management**:
* Restores keyboard focus to the **Create a transform** button on the **Transforms** page [#258095]({{kib-pull}}258095).
* Enhances screen reader notifications for bulk actions in Index Management tables, providing live announcements when the bulk actions menu becomes visible or hidden [#257089]({{kib-pull}}257089).

**Elastic Observability solution**:
For the Elastic Observability 9.3.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Elasticsearch solution**:
* Fixes the query rules UI rejecting case variants as duplicate values [#259506]({{kib-pull}}259506).
* Fixes only passing filtered rules to the API and deleting rules not matching the filter in the Query Rule Set editor [#259503]({{kib-pull}}259503).
* Prevents creating incompatible inference endpoints when adding a `semantic_text` field in the Index Management mappings editor [#256586]({{kib-pull}}256586).

**Machine Learning**:
* Fixes the anomaly swim lane dashboard panel not refreshing [#259962]({{kib-pull}}259962).
* Fixes a console error when opening the data frame analytics jobs list [#258591]({{kib-pull}}258591).
* Adds aria labels to job wizard combo boxes [#258509]({{kib-pull}}258509).

## 9.3.2 [kibana-9.3.2-release-notes]

:::{important}
The 9.3.2 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.3.2-features-enhancements]

**Elastic Security solution**:
For the Elastic Security 9.3.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Connectivity**:
* Adds Gemini 2.5 Flash Lite, Claude 4.5 Haiku, and Claude 4.6 Sonnet models to preconfigured connectors [#253109]({{kib-pull}}253109).

### Fixes [kibana-9.3.2-fixes]

**Elastic Agent Builder**:
* Fixes a bug in the `platform.core.search` tool and `index_search` tool type where nested fields were ignored when searching for matching documents [#255914]({{kib-pull}}255914).
* Fixes MCP connectors ignoring the proxy and SSL configuration from the actions plugin (`xpack.actions` configuration property) [#255813]({{kib-pull}}255813).

**Alerting**:
* Fixes a problem generating a report with multi-page Canvas workpads [#255022]({{kib-pull}}255022).
* Fixes a blank page appearing at the end of PDF exports when using the **Print format** option with an even number of dashboard visualizations [#254957]({{kib-pull}}254957).
* Improves handling of `204` responses [#251090]({{kib-pull}}251090).

**Dashboards and Visualizations**:
* Fixes an issue where embedded panels in Canvas workpads could lose their saved object references, causing panels to fail to load [#252191]({{kib-pull}}252191).
* Fixes the **Add from library** action adding incorrect embeddable state [#257261]({{kib-pull}}257261).
* Fixes Lens transforms [#257224]({{kib-pull}}257224).
* Fixes an issue where dashboard panels could get stuck in an infinite loading state after an error instead of showing error messages [#257188]({{kib-pull}}257188).
* Fixes Maps failing to load when the stored time filter contained a `quick` mode value [#255178]({{kib-pull}}255178).

**Data ingestion and Fleet**:
* Fixes the unenroll task and adds an FTR test [#255726]({{kib-pull}}255726).
* Fixes the incorrect installation of assets [#254923]({{kib-pull}}254923).

**Discover**:
* Fixes glitchy rendering in the **Attributes** tab [#255173]({{kib-pull}}255173).

**Elastic Observability solution**:
For the Elastic Observability 9.3.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the spaces list displaying **No spaces match** text on load [#255654]({{kib-pull}}255654).
* Fixes the embeddable console auto-closing on chrome or overlay clicks [#253382]({{kib-pull}}253382).
* Fixes an issue where the Kibana JSON logger could produce JSON objects with a large number of numbered keys [#256233]({{kib-pull}}256233).

**Kibana security**:
* Adds `waitFor` for the privilege button [#255094]({{kib-pull}}255094).
* Fixes an issue where saving a dashboard included access control features when a user profile was not available [#255065]({{kib-pull}}255065).

**Machine Learning**:
* Fixes screen reader announcements for flyouts [#256409]({{kib-pull}}256409).

**Management**:
* Improves name announcement in the index mode modal [#256392]({{kib-pull}}256392).
* Fixes an issue in **Dev Tools Console** where syntax highlighting broke when queries contained accented or non-ASCII characters [#255649]({{kib-pull}}255649).
* Fixes an issue in **Dev Tools Console** where closing nested braces broke syntax highlighting for subsequent elements [#255426]({{kib-pull}}255426).

**Search**:
* Changes the **Run in Console** button type [#256455]({{kib-pull}}256455).
* Fixes Search Playground routes to limit the maximum size of arrays [#255881]({{kib-pull}}255881).
* Fixes focus behavior when there are errors in the connector flyout form [#255770]({{kib-pull}}255770).
* Adds server-side API key generation [#256083]({{kib-pull}}256083).

## 9.3.1 [kibana-9.3.1-release-notes]

:::{important}
The 9.3.1 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.3.1-features-enhancements]

**Data ingestion and Fleet**:
* Allows integration rollback even if all package policies are not on an upgraded version [#253646]({{kib-pull}}253646).

**Elastic Security solution**:
For the Elastic Security 9.3.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Adds a dynamic default connector to GenAI settings [#252861]({{kib-pull}}252861).
* Adds missing ES|QL commands and functions documentation for inference tasks [#249089]({{kib-pull}}249089).

### Fixes [kibana-9.3.1-fixes]

**Alerting and cases**:
* Fixes a bug with PagerDuty where setting the **Custom details** field causes rules to fail [#253683]({{kib-pull}}253683).
* Adds external reference IDs to the attached documents check when a case is selected [#253107]({{kib-pull}}253107).
* Fixes rule execution failing due to null execution UUIDs [#252618]({{kib-pull}}252618).
* Improves handling of 204 responses [#251090]({{kib-pull}}251090).

**Connectivity**:
* Fixes AI Connector form fields incorrectly resetting to default values when cleared with backspace [#251095]({{kib-pull}}251095).
* Updates connector description terminology to reference "pre-configured AI connectors" [#250649]({{kib-pull}}250649).

**Dashboards and Visualizations**:
* Fixes layer editor scrolling in the full Lens editor [#253247]({{kib-pull}}253247).
* Fixes `runtime_mappings` being ignored or overridden in Vega specs when defined in `data[].url.body` [#253560]({{kib-pull}}253560).

**Data ingestion and Fleet**:
* Fixes an issue where an agent rolled back after an upgrade could not be upgraded again in Fleet UI [#253850]({{kib-pull}}253850).

**Discover**:
* Fixes the handling of missing values [#251892]({{kib-pull}}251892).

**Elastic Observability solution**:
For the Elastic Observability 9.3.1 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Strips system-managed date fields from ingest pipelines before PUT requests [#252579]({{kib-pull}}252579).
* Fixes Stack Monitoring breadcrumb when in solution view [#249751]({{kib-pull}}249751).

**Machine Learning**:
* Fixes "today" and "this week" filters for Log Rate and Pattern Analysis embeddables [#252925]({{kib-pull}}252925).
* Fixes word break in Anomaly Detection page titles [#250058]({{kib-pull}}250058).

**Management**:
* Fixes autocomplete not working in embedded console [#253306]({{kib-pull}}253306).
* Fixes an issue loading the doc count in index management when viewing larger page sizes with long index names [#252422]({{kib-pull}}252422).
* Fixes a validation error for AI pipeline suggestions with empty grok patterns [#251113]({{kib-pull}}251113).

**Search**:
* Fixes the homepage throwing errors when the license level is below Enterprise [#251484]({{kib-pull}}251484).
* Reduces background polling on the Index Details page to avoid unnecessary API requests [#251446]({{kib-pull}}251446).
* Fixes links being visible on Search homepage when the user doesn't have access [#251437]({{kib-pull}}251437).

**Workflows**:
* Adds datemath support to the KQL evaluator [#252840]({{kib-pull}}252840).

## 9.3.0 [kibana-9.3.0-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.3.0-features-enhancements]

**Elastic Agent Builder**:

* [Elastic Agent Builder](docs-content://explore-analyze/ai-features/elastic-agent-builder.md) is now generally available. It is enabled by default in Elasticsearch solution environments, and you can opt in to **Agent Builder** and its **AI Agent** chat experience in Observability and Security solution environments. Learn how to [get started](docs-content://explore-analyze/ai-features/agent-builder/get-started.md).

**Alerting**:

* Supports searching for report schedules by title and creator [#243841]({{kib-pull}}243841).
* Provides fields for specifying cc and bcc recipients, the subject line, and the message for scheduled report email notifications [#242922]({{kib-pull}}242922).
* Enables incremental human-readable case IDs [#238555]({{kib-pull}}238555).
* Adds option to delete report schedules [#238197]({{kib-pull}}238197).
* Alert cleanup is now generally available [#247465]({{kib-pull}}247465).
* Adds search to the new **Attachments** tab in cases [#246265]({{kib-pull}}246265).
* Adds support for searching rules by their actions' params using the API [#246123]({{kib-pull}}246123).
* Scheduled reports are now generally available [#245882]({{kib-pull}}245882).
* The Slack connector can now be configured to send messages to any channel using channel names [#245423]({{kib-pull}}245423).
* Improves search on the case management page [#245321]({{kib-pull}}245321).
* Adds option to enable disabled report schedules [#244202]({{kib-pull}}244202).
* Disable flapping per rule - schema only changes [#243855]({{kib-pull}}243855).
* Centralizes tabs for different attachement types under the new **Attachments** tab in cases [#243708]({{kib-pull}}243708).
* Adds a date time picker to the cases management page to help you find cases that were created during a specific time range [#243409]({{kib-pull}}243409).
* Adds option to edit report schedules [#241928]({{kib-pull}}241928).
* Improves UI for specifying additional fields for IBM Resilient action [#238869]({{kib-pull}}238869).
* Makes Agent ID the default observables type [#238533]({{kib-pull}}238533).
* Adds `kibana.alert.index_pattern` to all Stack alerts. This change doesn't affect detection alerts [#239450]({{kib-pull}}239450).

**Connectivity**:
* Elastic will regularly be adding new AI models from 9.3 onwards which will appear as pre-configured AI connectors in  {{kib}}. Refer to [the Elastic Inference Service page](docs-content://explore-analyze/elastic-inference/eis.md) for more details.
* Adds Groq to the list of available providers for the Inference/AI Connector and for Inference endpoint creation [#244962]({{kib-pull}}244962).
* Introduces a Brave Search connector [#245329]({{kib-pull}}245329).
* The webhook connector now supports the following HTTP request methods: POST(default), PUT, PATCH, GET, and DELETE [#238072]({{kib-pull}}238072).
* Adds new preconfigured connectors and updates existing ones [#242791]({{kib-pull}}242791).
* Adds a new temperature parameter to AI Connector and to OpenAI, Bedrock, and Gemini connectors [#239806]({{kib-pull}}239806).
* Adds support for headers in the OpenAI integration [#238710]({{kib-pull}}238710).

**Dashboards and Visualizations**:
* Dashboards now support ownership and "write_restricted" mode. You can now keep dashboards publicly editable or in a write-restricted state until they are ready to be published, giving you more control over who can edit your dashboards, regardless of broader space permissions [#224552]({{kib-pull}}224552).
* Adds support for chaining variable controls. You can now set up variable controls to depend on the values selected for another variable control [#242909]({{kib-pull}}242909).
* Adds basic filtering support for interactions with {{esql}} charts [#243439]({{kib-pull}}243439).
* Removes the **Supporting visualization** section heading from the Primary Metric editor. All configuration options remain fully accessible in the same location under **Appearance** [#245979]({{kib-pull}}245979).
* Reorganizes and renames color settings in the Primary Metric dimension editor. For numeric metrics, the "Color by value" and "Color mapping"/"Color" settings are now located under the "Background chart" field. The settings have been renamed as follows: "Color by value" is now "Color mode", and "Color mapping" is now "Dynamic color mapping" [#243608]({{kib-pull}}243608).
* In **dashboard visualization in-line editing** and **Lens workspace**, the 'Appearance', 'Titles and text', 'Axis', and 'Legend' settings have been moved from a popover into a dedicated flyout panel [#240804]({{kib-pull}}240804).
* Moves the Lens visualization toolbar from the workspace section to the configuration panel [#239879]({{kib-pull}}239879)
* Moves the **Save as** and **Reset** options under the top nav **Save** button when the dashboard is in edit mode [#237211]({{kib-pull}}237211).
* The Lens configuration panel has been redesigned to display layers as tabs instead of vertically stacked panels. Layer actions (clone, remove, save) are now accessible through a menu in each tab, improving the editing experience when working with multiple data layers, annotations, and reference lines [#235372]({{kib-pull}}235372).

**Data ingestion and Fleet**:
* Enables integration knowledge generation by default and adds a UI setting that allows you to opt out of the integration knowledge indexing [#245080]({{kib-pull}}245080).
* Enables rolling back integrations to the previously installed version [#240761]({{kib-pull}}240761).
* Adds capability for rolling back a recent upgrade of a Fleet-managed Elastic Agent using Fleet UI or API [#247398]({{kib-pull}}247398), [#249416]({{kib-pull}}249416).
* Adds functionality for removing root privilege from Fleet-managed agents if applicable [#237790]({{kib-pull}}237790).
* Adds **Advanced Internal YAML Settings** field to the agent policy settings UI [#245819]({{kib-pull}}245819).
* Redesigns the Actions menu in Fleet, placing commonly used actions at the top level and organizing other actions into nested menus by use case [#245174]({{kib-pull}}245174).
* Auto-migrates component templates to use `type@lifecycle` ILM policies during Fleet setup [#243333]({{kib-pull}}243333).
* Adds a cleanup task that removes excess policy revisions from the `.fleet-policies` index [#242612]({{kib-pull}}242612).
* Uses `type@lifecycle` ILM policies for new package installations [#241992]({{kib-pull}}241992).
* Adds the `xpack.fleet.experimentalFeatures` config setting [#238840]({{kib-pull}}238840).
* Adds a **Show agentless resources** toggle on the Fleet > Settings page for debugging and diagnostics [#237528]({{kib-pull}}237528).
* Adds Fleet Server host authentication settings for Elastic Agent > Fleet Server SSL support [#236959]({{kib-pull}}236959).
* Persists the state of filters in the agent list table while navigating within a session [#228875]({{kib-pull}}228875).

**Discover**:
* Discover now shows partial results after a search gets canceled [#242346]({{kib-pull}}242346).
* Background search is now enabled by default in all environments [#242105]({{kib-pull}}242105).
* Adds a “Copy as Markdown” option for selected results [#245545]({{kib-pull}}245545).
* Optimizes performance by avoiding redundant requests when breakdown or chart interval changes [#245523]({{kib-pull}}245523).
* Shows multi-fields in the document viewer by default in {{esql}} mode [#245890]({{kib-pull}}245890).
* Adds support for filtering multivalue fields by interacting with the results table in {{esql}} mode [#245554]({{kib-pull}}245554).
* Improves the lookup index editor interface available in {{esql}} mode [#244480]({{kib-pull}}244480).
* Improves the file upload section of the lookup index editor interface [#244550]({{kib-pull}}244550).
* Saving an {{esql}} query's visualization to a dashboard now brings any related controls along with it [#237070]({{kib-pull}}237070).
* Updates the icon in the document viewer to add or remove a field in the main documents table [#246024]({{kib-pull}}246024).


**{{esql}} editor**:
* Adds a **Quick search** functionality that helps you turn free-text inputs into {{esql}} WHERE clauses [#242123]({{kib-pull}}242123).
* Adds support for multi-value variables using MV_CONTAINS functions [#239266]({{kib-pull}}239266).
* Adds inline suggestions to {{esql}} queries  [#235162]({{kib-pull}}235162).
* Allows selecting field data type in the lookup index editor interface of the {{esql}} editor [#241637]({{kib-pull}}241637).
* Adds support for expressions in functions [#236343]({{kib-pull}}236343).
* Improves computed suggestions for expressions [#246421]({{kib-pull}}246421).
* Renders string-only suggestions for Like and RLike operators [#244903]({{kib-pull}}244903).
* Improves validation and autocomplete suggestions for the CASE function [#244280]({{kib-pull}}244280).
* Adds context-aware suggestion ordering with categorization [#243312]({{kib-pull}}243312).
* Suggests adding curly braces after the `WITH` keyword for RERANK and COMPLETION commands [#243047]({{kib-pull}}243047).
* Adds support for new exponential_histogram {{es}} field type [#242748]({{kib-pull}}242748).
* Wraps the fork subcommands inside a`parens` node [#242369]({{kib-pull}}242369).
* Improves the quality of context-based suggestions [#241081]({{kib-pull}}241081).
* Adds autocomplete suggestions for expressions in LOOKUP JOIN commands [#240735]({{kib-pull}}240735).
* Applies the breakdown field before applying time bucketing in STATS BY commands to preserve consistent sorting across buckets in {{esql}} queries [#239685]({{kib-pull}}239685).


**Elastic Observability solution**:
For the Elastic Observability 9.3.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.3.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Adds buttons to the time picker component to quickly shift the selected time range backward and forward, and adds timezone information to the time picker popover [#243020]({{kib-pull}}243020).
* Adds cross-tab syncing for recently used time ranges [#242467]({{kib-pull}}242467).
* The `defaultRoute` advanced setting now controls the target of the Elastic logo link for spaces using a solution view [#241571]({{kib-pull}}241571).
* The name of the deployment now appears in the navigation breadcrumb on {{ech}} [#238078]({{kib-pull}}238078).
* Enforces the `object_src 'none'` directive in Kibana's Content Security Policy and introduces a new `csp.object_src` configuration option to control its behavior
* Containers now set the default Node.js heap to 75% of available memory up to a maximum of 4096 Mb.  Previously, this was set to 50% [#246073]({{kib-pull}}246073).
* Linux now supports the `populate_file_data` advanced option which enables `entropy` and `header_bytes` fields in file events [#246197]({{kib-pull}}246197).
* Adds the ability to cancel file uploads [#241297]({{kib-pull}}241297).

**Kibana security**:
* The **API keys** management page now defaults to showing personal API keys only [#245261]({{kib-pull}}245261).
* Adds a warning when deleting API keys currently used by alerting rules [#243353]({{kib-pull}}243353).
* Adds the ability to specify the origin(s) of authentication providers that appear to users logging in to {{kib}} [#239993]({{kib-pull}}239993).
* Enhances the error message to include detailed information about why a role is considered as malformed [#239098]({{kib-pull}}239098).
* Removes the `AI Assistants Settings` privilege [#239144]({{kib-pull}}239144).

**Machine Learning**:
* Adds an optional `timeout` parameter to the Inference chat model [#248326]({{kib-pull}}248326).
* Adds Security {{ml}} modules for GCP Audit and Azure Activity Logs [#236849]({{kib-pull}}236849).
* Removes median line length anomaly detection categorization check [#243827]({{kib-pull}}243827).
* Adds custom header support to inference endpoints creation UI [#242187]({{kib-pull}}242187).
* Improves the layout for custom inference endpoint UI [#241779]({{kib-pull}}241779).
* Adds an action to create an anomaly detection alerting rule [#241274]({{kib-pull}}241274).
* Makes the {{ml}} update space APIs public [#241109]({{kib-pull}}241109).
* Improves display of long fields values in top values list [#241006]({{kib-pull}}241006).
* Adds the ability to narrow down the list of anomalies that the Anomaly detection rule looks for [#240100]({{kib-pull}}240100).
* Adds feedback button to the Anomaly Explorer and Single Metric Viewer [#239883]({{kib-pull}}239883).

**Search**:
* When creating a new Elasticsearch solution project, you will now land on the **Elasticsearch home page** by default instead of the **Create index** page to get immediate access to relevant tutorials and educational content [#237612]({{kib-pull}}237612).
* Adds a new getting started page within the Elasticsearch solution which offers hands-on feature tutorials. This page defaults as the initial destination for users creating a new Elasticsearch solution project [#245311]({{kib-pull}}245311).
* Adds a clear confirmation when an element has been successfully copied using one of the available **Copy** buttons on the Elasticsearch solution home page [#246090]({{kib-pull}}246090).
* Adds callouts and guided tours to Kibana's Elasticsearch solution UI on {{ech}} and Serverless to provide better introductions to Elastic Inference Service endpoints. You can dismiss callouts and tours, which will not reappear after dismissal [#244626]({{kib-pull}}244626).
* Improves the Console UI to make key actions more intuitive. The **Play** button is now more prominent, a new **Copy to language** button provides quick access to export the selected command in your preferred coding language, and the context menu has been updated to allow you to set a default language preference [#242487]({{kib-pull}}242487).

**Workflows**:
* Elastic Workflows is now available in technical preview. Build YAML-based workflows to automate actions across {{es}},{{kib}}, external systems, and AI. Workflows support manual, scheduled, and alert-based triggers, conditional logic, and integrations with existing connectors and Agent Builder. You must turn on the feature to get started. Refer to [Set up workflows](docs-content://explore-analyze/workflows/setup.md) for more details.

### Fixes [kibana-9.3.0-fixes]

**Alerting**:
* Fixes `cases.total_event` not showing the number of events attached to a case [#247996]({{kib-pull}}247996).
* Encodes terms searched on cases management page [#247992]({{kib-pull}}247992).
* Adds max character validation to the email connector params and config [#246453]({{kib-pull}}246453).
* Fixes an issue that caused the Security alerts table to not update columns correctly when switching view mode [#245253]({{kib-pull}}245253).
* Adds `alert.consecutiveMatches` to action context [#244997]({{kib-pull}}244997).
* Fixes case submissions becoming stale [#244543]({{kib-pull}}244543).
* Allows spaces in file paths for case observables [#244350]({{kib-pull}}244350).
* Catches connector errors without interrupting the case creation flow [#244188]({{kib-pull}}244188).
* Improves error messages for IBM connector [#244012]({{kib-pull}}244012).
* Verifies the alert exists before muting [#242847]({{kib-pull}}242847).
* Fixes auto-extraction in event bulk actions [#242325]({{kib-pull}}242325).
* Fixes Alerts table pagination being stuck on rule details page [#242275]({{kib-pull}}242275).
* Use real dimensions when taking a screenshot of {kib} layout [#242127]({{kib-pull}}242127).
* Only takes tag changes into account when connector supports them [#241944]({{kib-pull}}241944).
* Improves cases management table loading to prevent flashing [#240155]({{kib-pull}}240155).
* Fixes missing announcements in case forms to improve accessiblity [#240132]({{kib-pull}}240132).
* Adds manual focus to buttons for case actions to improve accessiblity [#239504]({{kib-pull}}239504).
* Removes `autoFocus` to preserve proper focus when modal closed [#239366]({{kib-pull}}239366).
* Fixes observables not being added to cases when auto-extract is turned on [#239000]({{kib-pull}}239000).
* Updates `nodemailer` to to 7.0.9 [#238816]({{kib-pull}}238816).
* Adds Jira's `otherFields` JSON editor to case creation flow [#238435]({{kib-pull}}238435).
* Isolates the configuration parameters for the Tines connector to the server side [#236863]({{kib-pull}}236863).
* Enables auto-extraction by default and adds user actions for case observable actions [#236524]({{kib-pull}}236524).
* Separates sync alert and auto-extract updates in case activity [#236519]({{kib-pull}}236519).
* Fixes the alert history chart background color in dark mode [#246017]({{kib-pull}}246017).
* Fixes infinite loop issue in investigation guide editor [#240472]({{kib-pull}}240472).
* Fixes missing fields when using combined filters with the `ignoreFilterIfFieldNotInIndex` advanced setting enabled [#238945]({{kib-pull}}238945).


**Connectivity**:
* Ensures that the "maximum tokens" parameter is passed as expected by the service for the Anthropic connector [#241188]({{kib-pull}}241188).
* Removes the default fallback region for the Bedrock connector [#241157]({{kib-pull}}241157).
* Ensures all authentication fields show up correctly for the AI Connector [#240913]({{kib-pull}}240913).

**Dashboards and Visualizations**:
* Cleans filters as they’re updated from Unified Search, adds extra cleanup for compound filters by removing undefined properties, and fixes unsaved badges appearing when dashboards with compound filters are loaded [#247309]({{kib-pull}}247309).
* Uses `Number.MAX_VALUE` instead of `Infinity` for the default maximum height of a panel [#243572]({{kib-pull}}243572).
* Fixes an issue where saving a dashboard after switching a Dashboard Link to an External Link caused the save function to throw an error [#243134]({{kib-pull}}243134).
* Fixes the silence warnings by silencing error notifications in Discover and Dashboards and changing the built-in URL restore error to a `console.warn` [#242788]({{kib-pull}}242788).
* Fixes a regression with print mode in Dashboard [#242780]({{kib-pull}}242780).
* Fixes an issue with sync colors and sync tooltips being turned on by default for new dashboards. Now, those options are turned off by default for new dashboards [#242442]({{kib-pull}}242442).
* Fixes an error with deselecting a "(blank)" option from an options list [#242036]({{kib-pull}}242036).
* Fixes layout issues for Markdown embeddables in small dashboard panels using CSS container queries. When a markdown panel is shorter than 120px, the UI now adapts to a compact layout that maximizes usable space [#240806]({{kib-pull}}240806).
* Labels in the **Create index** flow now render with the default **Use vector tiles** scaling as soon as label styling is applied (or after save), without requiring a scaling toggle [#240728]({{kib-pull}}240728).
* Fixes an issue where users could not reset unsaved changes after enabling time restore and changing dashboard time range [#239992]({{kib-pull}}239992).
* Fixes search session restoration issue [#239822]({{kib-pull}}239822).
* Fixes an error in the Options list control when selecting a "(blank)" value [#239791]({{kib-pull}}239791).
* Fixes an issue in the `LensConfigBuilder` that treated all dataview references the same, causing the UI to throw an error attempting to find an ad-hoc dataview that does not exist as a `SavedObject` [#239431]({{kib-pull}}239431).
* Fixes an issue in the Lens Table that broke **click to filter** on table rows when any column is used as a formula [#239222]({{kib-pull}}239222).
* Fixes metric color assignment when the breakdown and maximum options are defined in Lens [#238901]({{kib-pull}}238901).
* Fixes an issue where ad-hoc data views were not providing suggestions in the global search bar [#238731]({{kib-pull}}238731).
* Fixes an error in the **Visualize Listing** page in which an error in the visualization could cause the entire page to error. This improves the error handling to make it easier to identify which visualization is causing the problem in order to address it [#238355]({{kib-pull}}238355).
* Fixes an issue where dashboards cannot be saved when a filter pill has a combined filter using OR or AND operations [#237477]({{kib-pull}}237477).
* Fixes an issue where panels in sections are not displayed when opening the dashboard from a shared link [#237382]({{kib-pull}}237382).
* Prevents a double fetch when panels would fetch data while controls were building filters and then fetch data again once controls filters are available [#237169]({{kib-pull}}237169).
* Fixes color contrast for links in Lens [#247721]({{kib-pull}}247721).


**Data ingestion and Fleet**:
* Uses long expiration for agent auto-upgrade actions and scheduled upgrades [#243443]({{kib-pull}}243443).
* Fixes auto-upgrade logic to retry upgrade action if agents are stuck in **Updating** state [#243326]({{kib-pull}}243326).
* Adds retry behavior for `/api/fleet/agents` when transient issues with {{es}} are encountered [#243105]({{kib-pull}}243105).
* Fixes Docker image in the Kubernetes manifest in the Add agent instructions [#242691]({{kib-pull}}242691).
* Fixes an issue where some package icons were not loaded correctly [#242406]({{kib-pull}}242406).
* Shows warnings on sync integrations UI when referencing other entities [#241623]({{kib-pull}}241623).
* Adds the proxy SSL options to download sources if a proxy is selected [#241115]({{kib-pull}}241115).
* Omits system properties when synchronizing ingest pipelines [#241096]({{kib-pull}}241096).
* Fixes `template_path` asset selection for some integration packages [#240750]({{kib-pull}}240750).
* Allows Fleet setup retries on start in all environments [#240342]({{kib-pull}}240342).
* Fixes an issue where the uniqueness of agent policy names was not consistently enforced across spaces when name or space changes occurred [#239631]({{kib-pull}}239631).
* Fixes `ignore_above` mapping for `flattened` fields [#238890]({{kib-pull}}238890).
* Fixes a "package not found" error when skipping cloud onboarding for a prerelease package [#238629]({{kib-pull}}238629).
* Fixes an issue where new package global variables were not included and stale variable references were not removed on integration policy upgrade [#238542]({{kib-pull}}238542).
* Fixes an error that occurred when deleting orphaned integration policies [#237875]({{kib-pull}}237875).
* Enables storing secrets in Fleet Server host config if Fleet Server is running at a minimum supported version [#237464]({{kib-pull}}237464).
* Fixes MSI commands for installing Elastic Agent and Fleet Server [#236994]({{kib-pull}}236994).

**Discover**:
* Fixes an issue with the "Search entire time range" option that could exclude some results if the time field was set to date nanos [#248495]({{kib-pull}}248495).
* Fixes an issue where document viewer tabs were unnecessarily re-mounting on every refresh, leading to degraded performance [#248203]({{kib-pull}}248203).
* Fixes an issue causing query drafts to be lost when switching between tabs without running the query first in {{esql}} mode [#247968]({{kib-pull}}247968).
* Fixes an issue with {{esql}} tabs not loading properly [#246941]({{kib-pull}}246941).
* Fixes an issue in Discover where default app state could trigger unsaved changes in saved Discover sessions, such as default columns applied through the `defaultColumns` advanced setting [#246664]({{kib-pull}}246664).
* Fixes an issue with Discover tabs that occurs when navigating to a different tab while the previous tab is still initializing [#245752]({{kib-pull}}245752).
* Fixes truncation for longer text in the Discover table [#241440]({{kib-pull}}241440).

**{{esql}} editor**:
* Displays the available options when editing an existing variable control [#239315]({{kib-pull}}239315).
* Fixes unrecognized GROK patterns [#246871]({{kib-pull}}246871).
* Fixes KEEP behavior in {{esql}} when a query initially returns no results [#239063]({{kib-pull}}239063).
* Adds FORK with KEEP/STATS in the transformational commands [#240011]({{kib-pull}}240011).
* Fixes the autocomplete of timeseries sources after a comma [#241402]({{kib-pull}}241402).

**Elastic Observability solution**:

For the Elastic Observability 9.3.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:

For the Elastic Security 9.3.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the serialization of `meta.error` in JSON layouts. If it is an `Error` instance, only `message`, `name`, and `stack` are included. Other fields are no longer returned in the logs [#244364]({{kib-pull}}244364).
* Fixes an issue in the component template creation flow where a new component template with `@custom` suffix in its name would lead to updating mappings of all unrelated data streams and cause a popup to appear asking to roll over conflicting ones [#237952]({{kib-pull}}237952).
* Fixes privilege requirements when reindexing indices through the upgrade assistant. Previously, the "superuser" role was required. Now, "cluster: manage" and "all" privileges for the relevant indices are sufficient [#237055]({{kib-pull}}237055).
* Fixes a case where the upgrade assistant would incorrectly warn about a node breaching the low watermark despite the max headroom setting [#243906]({{kib-pull}}243906).
* Fixes `createAuditEvents` always returning failure as outcome [#247152]({{kib-pull}}247152).
* Fixes "now" and mixed format date handling in the **Share** menu [#245539]({{kib-pull}}245539).
* Fixes favicon CSS specifity [#243351]({{kib-pull}}243351).
* Reduces re-renders on resize and items changes [#239888]({{kib-pull}}239888).
* Fixes an issue with the files management flyout crashing [#237588]({{kib-pull}}237588).
* Fixes infinite loading of roles on the **Edit space** page [#242954]({{kib-pull}}242954).
* Reflects the value selected for the `AI Assistants Visibility` GenAI setting when opening AI Assistant from the header [#239555]({{kib-pull}}239555).
* Fixes ECS-incompatible logs values [#245706]({{kib-pull}}245706).
* Fixes an issue where clients authorized to a partial list of saved object types would circumvent the Saved Objects Repository's allowed types and could list hidden saved object types [#244967]({{kib-pull}}244967).

**Kibana security**:
* Fixes an issue where fields were not case-sensitive in {{kib}}'s user interface for creating and updating roles, though fields are case-sensitive in {{es}} [#246069]({{kib-pull}}246069).
* Fixes an issue preventing IDP-initiated login with multiple OIDC providers [#243869]({{kib-pull}}243869).
* Introduces a separate error for empty login attempts with SAML and OIDC providers [#237611]({{kib-pull}}237611).

**Machine Learning**:
* Disables field statistics when using the {{esql}} `TS` command in Data Visualizer [#247641]({{kib-pull}}247641).
* Fixes display of Data Visualizer's map view for small screen sizes [#247615]({{kib-pull}}247615).
* Fixes anomaly chart empty query issue [#246841]({{kib-pull}}246841).
* Fixes creating new anomaly detection jobs from Discover sessions with no data view [#246410]({{kib-pull}}246410).
* Ensures Anomaly detection result chart tooltips are always shown correctly [#246077]({{kib-pull}}246077).
* Prevents clearing cell selections after hiding the alert's table popover in Anomaly explorer [#244183]({{kib-pull}}244183).
* Optimizes and enables text field analysis in contextual insights for log rate analysis [#244109]({{kib-pull}}244109).
* Ensures deleted text in the inference connector, AI connector, and inference endpoint creation forms is not sent as an empty string [#244059]({{kib-pull}}244059).
* Fixes wizard for data view with runtime fields for data frame analytics [#242557]({{kib-pull}}242557).
* Fixes import and improves validation for Anomaly detection and Data frame analytics jobs [#242263]({{kib-pull}}242263).
* Ensures max tokens parameter is passed as expected during Anthropic endpoint creation [#241212]({{kib-pull}}241212).
* Fixes index names causing incompatible cluster errors when product docs are installed for multiple inference IDs [#240506]({{kib-pull}}240506).
* Ensures inference endpoints UI list loads when provider is custom [#240189]({{kib-pull}}240189).
* Fixes layout of fields in {{ml}} overview and notifications pages [#239113]({{kib-pull}}239113).
* Adds unique accessible labels for **Show top field values** buttons [#237972]({{kib-pull}}237972).
* Fixes tool calling unavailable tools [#237174]({{kib-pull}}237174).
* Improves trained models list performance [#237072]({{kib-pull}}237072).
* Fixes partition field settings errors in the single metric viewer dashboard panel [#237046]({{kib-pull}}237046).
* Prevents URL-like strings from being displayed as links in alerts [#226849]({{kib-pull}}226849).
* Improves anonymization error messages when NER model is unavailable [#247696]({{kib-pull}}247696).
* Adds a table caption for empty top categories in the logs category table [#246041]({{kib-pull}}246041).
* Fixes broken Data Visualizer and AI Operations navigation breadcrumbs and sidebar in solutions [#248167]({{kib-pull}}248167).
* Fixes counter metric fields missing in anomaly detection dropdown [#153021]({{kib-pull}}153021).


**Search**:
* Fixes an issue when running Elasticsearch with a Basic license, where you could encounter errors when updating index mappings, even when adding non-ML field types. Mapping updates now work as expected, while advanced semantic text features continue to require the appropriate license [#248462]({{kib-pull}}248462).
* Disables 'API keys' button on the Elasticsearch home page when logged in with insufficient permissions [#248072]({{kib-pull}}248072).
* Fixes the token count display showing "NaN" in Search Playground by preserving message annotations across the AI SDK v5 stream [#246589]({{kib-pull}}246589).
* Fixes an issue with the API creation flyout size [#244072]({{kib-pull}}244072).
* Fixes a case of keyboard focus getting trapped in pages using document preview [#243791]({{kib-pull}}243791).
* Makes `elser-2-elastic` (ELSER in EIS) the default inference endpoint for adding semantic text fields. Refactors the `SelectInferenceId` component for clarity and stability, resolving a console warning and improving popover and flyout state handling [#242436]({{kib-pull}}242436).
* Fixes Agents & Playground icons in the solution side navigation to render correctly when using dark mode [#240475]({{kib-pull}}240475).
* Fixes visual issues in the data preview metadata popup when ID is too long. Adds a tooltip and copy button to improve user experience [#239768]({{kib-pull}}239768).
* Fixes an issue in RAG Playground where invalid fields displayed red styling but no error messages. Error text now appears to help you identify and correct form issues [#238284]({{kib-pull}}238284).
* Fixes an accessibility issue where resetting changes or removing all terms in the Synonyms panel was not announced by screen readers. VoiceOver users on Safari will now hear updates when terms are reset [#237877]({{kib-pull}}237877).
* The Index management mappings editor now syncs model deployment status correctly. This fixes a case where users couldn't save `semantic_text` fields during deployment without forcing [#237812]({{kib-pull}}237812).
* Fixes an issue where the retriever query copied from the "Search your data" JavaScript tutorial fails with a `parsing_exception` when passed through the query parameter in the Node.js Elasticsearch client. Retriever queries must be passed through the body parameter to ensure they are serialized correctly [#237654]({{kib-pull}}237654).
* Adds refusal field to AI Assistant conversations [#243423]({{kib-pull}}243423).
* Turns off custom suggestions on the embedded console [#241516]({{kib-pull}}241516).
* Fixes an issue where form fields were resetting automatically when editing ingest pipeline settings [#237509]({{kib-pull}}237509).

## 9.2.8 [kibana-9.2.8-release-notes]

% ::::{NOTE}
% ::::

### Fixes [kibana-9.2.8-fixes]

**Alerting**:
* Fixes Webhook Connector `accessTokenUrl` validation [#258290]({{kib-pull}}258290).

**Dashboards and Visualizations**:
* Adjusts scrolling when you drag and drop a dashboard panel to avoid jumping [#258445]({{kib-pull}}258445).
* Fixes Canvas library embeddables failing to load when `savedObjectId` was present without saved object references [#257779]({{kib-pull}}257779).
* Fixes a race condition in the dashboard backup service and removes unnecessary error toasts [#257762]({{kib-pull}}257762).
* Fixes **Add from library** in Canvas creating incorrect embeddable state [#257261]({{kib-pull}}257261).
* Fixes Lens panels appearing to revert after inline edits until you refresh the page, even though changes were saved [#256984]({{kib-pull}}256984).

**Data ingestion and Fleet**:
* Ensures the log level from the assigned policy is used when an agent configuration doesn't mention one [#259425]({{kib-pull}}259425).
* Improves screen reader announcements and focus when moving processors in the ingest pipeline editor [#259096]({{kib-pull}}259096).
* Fixes Fleet bulk agent actions (unenroll, upgrade, reassign to policy) not respecting the current space when selection uses a kuery filter [#258582]({{kib-pull}}258582).
* Fixes automatic agent upgrades stopping early with “target percentage already reached” because agents upgrading in other policies were also counted [#258387]({{kib-pull}}258387).

**Data management**:
* Restores keyboard focus to the **Create a transform** button on the **Transforms** page [#258095]({{kib-pull}}258095).

**Elastic Observability solution**:
For the Elastic Observability 9.2.8 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.8 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Elasticsearch solution**:
* Fixes the query rules UI rejecting case variants as duplicate values [#259506]({{kib-pull}}259506).
* Prevents only passing filtered rules to the API and deleting rules not matching the filter in the Query Rule Set editor [#259503]({{kib-pull}}259503).

**Machine Learning**:
* Fixes the anomaly swim lane dashboard panel not refreshing [#259962]({{kib-pull}}259962).

## 9.2.7 [kibana-9.2.7-release-notes]

:::{important}
The 9.2.7 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.2.7-features-enhancements]

**Elastic Security solution**:
For the Elastic Security 9.2.7 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

### Fixes [kibana-9.2.7-fixes]

**Alerting**:
* Fixes a blank page appearing at the end of PDF exports when using the **Print format** option with an even number of dashboard visualizations [#254957]({{kib-pull}}254957).
* Improves handling of `204` responses [#251090]({{kib-pull}}251090).

**Dashboards and Visualizations**:
* Fixes an issue where embedded panels in Canvas workpads could lose their saved object references, causing panels to fail to load [#252191]({{kib-pull}}252191).
* Fixes an issue where dashboard panels could get stuck in an infinite loading state after an error instead of showing error messages [#257188]({{kib-pull}}257188).

**Data ingestion and Fleet**:
* Fixes the unenroll task and adds an FTR test [#255726]({{kib-pull}}255726).
* Fixes the incorrect installation of assets [#254923]({{kib-pull}}254923).

**Elastic Observability solution**:
For the Elastic Observability 9.2.7 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.7 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the spaces list displaying **No spaces match** text on load [#255654]({{kib-pull}}255654).
* Fixes an issue where the Kibana JSON logger could produce JSON objects with a large number of numbered keys [#256233]({{kib-pull}}256233).

**Kibana security**:
* Adds `waitFor` for the privilege button [#255094]({{kib-pull}}255094).

**Management**:
* Improves name announcement in the index mode modal [#256392]({{kib-pull}}256392).
* Fixes an issue in **Dev Tools Console** where syntax highlighting broke when queries contained accented or non-ASCII characters [#255649]({{kib-pull}}255649).
* Fixes an issue in **Dev Tools Console** where closing nested braces broke syntax highlighting for subsequent elements [#255426]({{kib-pull}}255426).

**Search**:
* Fixes Search Playground routes to limit the maximum size of arrays [#255881]({{kib-pull}}255881).
* Adds server-side API key generation [#256083]({{kib-pull}}256083).
* Fixes glitchy rendering in the **Attributes** tab [#255173]({{kib-pull}}255173).
* Fixes EQL sequence document merging to treat dot and nested notation the same [#254830]({{kib-pull}}254830).

## 9.2.6 [kibana-9.2.6-release-notes]

:::{important}
The 9.2.6 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.2.6-features-enhancements]

**Elastic Security solution**:
For the Elastic Security 9.2.6 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.2.6-fixes]

**Alerting and cases**:
* Fixes rule execution failing due to null execution UUIDs [#252618]({{kib-pull}}252618).

**Dashboards and Visualizations**:
* Fixes `runtime_mappings` being ignored or overridden in Vega specs when defined in `data[].url.body` [#253560]({{kib-pull}}253560).

**Discover**:
* Fixes the handling of missing values [#251892]({{kib-pull}}251892).

**Elastic Observability solution**:
For the Elastic Observability 9.2.6 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.6 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Strips system-managed date fields from ingest pipelines before PUT requests [#252579]({{kib-pull}}252579).

**Search**:
* Reduces background polling on the Index Details page to avoid unnecessary API requests [#251446]({{kib-pull}}251446).

## 9.2.5 [kibana-9.2.5-release-notes]

### Fixes [kibana-9.2.5-fixes]

**Alerting**:
* Fixes timestamp override for {{esql}} CSV scheduled reports with relative time ranges [#248169]({{kib-pull}}248169).

**Dashboards and Visualizations**:
* Fixes an issue with dashboard PDF/PNG reports being cut off at the end when the dashboard has a markdown panel [#249644]({{kib-pull}}249644).

**Discover**:
* Fixes an issue with the "Search entire time range" option that could exclude some results if the time field was set to date nanos [#248495]({{kib-pull}}248495).
* Fixes an issue where document viewer tabs were unnecessarily re-mounting on every refresh, leading to degraded performance [#248203]({{kib-pull}}248203).
* Fixes an issue causing query drafts to be lost when switching between tabs without running the query first in {{esql}} mode [#247968]({{kib-pull}}247968).

**Elastic Observability solution**:
For the Elastic Observability 9.2.5 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.5 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes an issue with the Share menu where all time ranges were being shared as absolute [#248804]({{kib-pull}}248804).
* Fixes an issue with certain properties causing failures when adding a policy to an index template [#249168]({{kib-pull}}249168).
* Fixes an issue with duplicated managed ILM policies still appearing as managed [#248586]({{kib-pull}}248586).
* Fixes Stack Monitoring Recent Log Entries' timestamps to respect Kibana's time zone setting (`dateFormat:tz`) [#249016]({{kib-pull}}249016).
* Fixes the breadcrumb when navigating to the Stack Monitoring page while using a solution view [#249751]({{kib-pull}}249751).

**Machine Learning**:
* Fixes occasional file preview corruption during file uploads [#250532]({{kib-pull}}250532).
* Updates Packetbeat DNS tunneling datafeed to include runtime mappings [#249317]({{kib-pull}}249317).

## 9.2.4 [kibana-9.2.4-release-notes]

### Features and enhancements [kibana-9.2.4-features-enhancements]

**Elastic Security solution**:
For the Elastic Security 9.2.4 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

### Fixes [kibana-9.2.4-fixes]

**Alerting and cases**:
* Adds maximum character validation to the email connector params and configuration [#246453]({{kib-pull}}246453).
* Adds encoding to search terms in the **Cases** page to prevent decoding errors [#247992]({{kib-pull}}247992).
* Updates total events in {{es}} document when attaching an event to a case [#247996]({{kib-pull}}247996).

**Dashboards and Visualizations**:
* Fixes compound filters showing unsaved changes on dashboard load [#247309]({{kib-pull}}247309).

**Discover**:
* Fixes the default app state handling when detecting unsaved changes [#246664]({{kib-pull}}246664).
* Fixes an issue with {{esql}} tabs not loading properly [#246941]({{kib-pull}}246941).

**Elastic Observability solution**:
For the Elastic Observability 9.2.4 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.4 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes `createAuditEvents` always returning failure as the outcome [#247152]({{kib-pull}}247152).

**Kibana security**:
* Adds case sensitivity to the index privileges fields on the **Edit roles** page [#246069]({{kib-pull}}246069).

**Machine Learning**:
* Disables field statistics for ES|QL with TS command [#247641]({{kib-pull}}247641).
* Fixes the display of map view in Data Visualizer for small screen sizes [#247615]({{kib-pull}}247615).
* Fixes an issue with queries getting malformed in anomaly charts, which was preventing the charts from rendering [#246841]({{kib-pull}}246841).

**Platform**:
* Unifies the flow for clients partially and fully authorized to saved objects, and applies the intersection of allowed and authorized lists [#244967]({{kib-pull}}244967).

**Search**:
* Fixes an issue where users running {{es}} with basic licenses would encounter errors when updating index mappings. Now, the Machine Learning saved object check will only run if saving semantic text mapping [#248462]({{kib-pull}}248462).

## 9.2.3 [kibana-9.2.3-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.2.3-features-enhancements]

**Data ingestion and Fleet**:
* Adds the background task `FleetPolicyRevisionsCleanupTask` which removes excess policy revisions from the `.fleet-policies` index [#242612]({{kib-pull}}242612).

**Kibana platform**:
* The **API keys** management page now defaults to showing personal API keys only [#245261]({{kib-pull}}245261).
* Adds a warning when deleting API keys currently used by alerting rules [#243353]({{kib-pull}}243353).


### Fixes [kibana-9.2.3-fixes]

**Alerting**:
* Fixes an issue that caused the Security alerts table to not update columns correctly when switching view modes [#245253]({{kib-pull}}245253).
* Adds `consecutiveMatches` to action context [#244997]({{kib-pull}}244997).

**Discover**:
* Fixes an issue with Discover tabs that occurs when navigating to a different tab while the previous tab is still initializing [#245752]({{kib-pull}}245752).
* Fixes Discover's trace waterfall behavior with duplicate spans [#244984]({{kib-pull}}244984).

**Elastic Observability solution**:
For the Elastic Observability 9.2.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes "now" and mixed-format date handling in the **Share** menu [#245539]({{kib-pull}}245539).
* Fixes an issue with authentication when multiple OIDC providers are configured [#243869]({{kib-pull}}243869).
* Fixes an ECS incompatibility with the `kibana_started.elasticsearch.waitTime` value in logs [#245706]({{kib-pull}}245706).
* Fixes the serialization of `meta.error` in JSON layouts. If it is an `Error` instance, only `message`, `name`, and `stack` are included. Other fields are no longer returned in the logs [#244364]({{kib-pull}}244364).
* Fixes JVM metric conflicts with explicit cast [#244151]({{kib-pull}}244151).


## 9.2.2 [kibana-9.2.2-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.2.2-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.2.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.2.2-fixes]

**Alerting and cases**:
* Captures connector errors without interrupting the case creation flow. Issues with connectors can be resolved on the case details page [#244188]({{kib-pull}}244188).
* Improves error message for {{ibm-r}} connector failing to create an incident [#244012]({{kib-pull}}244012).
* Fixes auto-extraction of observables when alerts are added to a case using the bulk actions menu [#242325]({{kib-pull}}242325).
* Fixes pagination for the **Alerts** table, which was getting stuck on rule details pages [#242275]({{kib-pull}}242275).

**Dashboards and Visualizations**:
* Uses `max_value` instead of `infinity` for the default maximum height of a panel [#243572]({{kib-pull}}243572).
* Fixes issue with saving dashboards after changing the dashboard link to an external link [#243134]({{kib-pull}}243134).
* Fixes error that occurs when you deselect the **(blank)** option from the filter controls menu [#242036]({{kib-pull}}242036).

**Data ingestion and Fleet**:
* Uses long expiration for upgrading agents [#243443]({{kib-pull}}243443).
* Fixes retrying agents stuck in auto-upgrade logic [#243326]({{kib-pull}}243326).
* Adds retry behavior for `/api/fleet/agents` when transient issues with {{es}} are encountered [#243105]({{kib-pull}}243105).
* Fixes Docker image in the **Add agent** Kubernetes manifest [#242691]({{kib-pull}}242691).

**Discover**:
* Fixes truncation for longer text in the Discover table [#241440]({{kib-pull}}241440).

**Elastic Observability solution**:
For the Elastic Observability 9.2.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the production build favicon's CSS specificity [#243351]({{kib-pull}}243351).
* Fixes an issue on the **Index management** page where screen reader text was different from visible text [#243802]({{kib-pull}}243802).
* Fixes an issue with keyboard focus getting trapped on pages using document preview [#243791]({{kib-pull}}243791).

**Machine Learning**:
* Ensures deleted text in AI connector or Inference endpoint forms is not sent as empty strings [#244059]({{kib-pull}}244059).
* Fixes data views showing runtime fields twice [#242557]({{kib-pull}}242557).
* Fixes import and improves validation for Anomaly Detection and Data Frame Analytics jobs [#242263]({{kib-pull}}242263).

**Search**:
* Turns off custom suggestions on embedded console [#241516]({{kib-pull}}241516).

## 9.2.1 [kibana-9.2.1-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.2.1-features-enhancements]

**{{product.kibana}} platform**:
* The `defaultRoute` advanced setting now controls the target of the Elastic logo link for spaces using a solution view [#241571]({{kib-pull}}241571).
* Enforces the `object_src 'none'` directive in {{product.kibana}}'s Content Security Policy and introduces a new `csp.object_src` configuration option to control its behavior [#241029]({{kib-pull}}241029).

**Machine Learning**:
* Improves layout wrapping in the **Overview** and **Notifications** tabs on the {{product.machine-learning}} Overview page [#239113]({{kib-pull}}239113).


### Fixes [kibana-9.2.1-fixes]

**Alerting**:
* Fixes missing accessibility announcements in Cases [#240132]({{kib-pull}}240132).

**Dashboards and visualizations**:
* Fixes an issue where references were being lost in Links, Maps, and legacy Visualize panels when updating a dashboard [#241893]({{kib-pull}}241893).
* Fixes layout issues for markdown content in small panels [#240806]({{kib-pull}}240806).

**Data ingestion and Fleet**:
* Shows warnings in the integrations synchronization UI when referencing other entities [#241623]({{kib-pull}}241623).
* Adds proxy SSL options to download sources [#241115]({{kib-pull}}241115).
* Omits system properties when syncing ingest pipelines [#241096]({{kib-pull}}241096).
* Fixes Fleet policy name uniqueness not being consistently enforced across spaces when name or space changes occur [#239631]({{kib-pull}}239631).

**{{esql}} editor**:
* Fixes the autocomplete suggestion of time series sources in `TS` commands after a comma [#241402]({{kib-pull}}241402).

**{{product.observability}} solution**:
For the {{product.observability}} 9.2.1 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{product.security}} solution**:
For the {{product.security}} 9.2.1 release information, refer to [{{product.security}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**{{product.kibana}} platform**:
* Ensures all authentication fields show up correctly when setting up an AI connector [#240913]({{kib-pull}}240913).

**Search**:
* Fixes an issue with Agents and Playground icons not rendering correctly in the {{product.elasticsearch}} solution side navigation when using dark mode [#240475]({{kib-pull}}240475).

## 9.2.0 [kibana-9.2.0-release-notes]

### Features and enhancements [kibana-9.2.0-features-enhancements]

**Navigation and general interface**:
* Enhanced navigation menu for spaces that use a solution view. The new navigation experience provides more workspace for your data with an improved collapsed mode, hover menus, and responsiveness.
* New Data Management menu. For easier access to data-related management tasks, you can now find Fleet, Index Management, Integrations, and Ingest Pipelines in a dedicated menu next to the Stack Management menu that previously hosted these pages.
* {{kib}} is now available in German in Beta. To get started, set the locale in your {{kib}} settings as follows: `i18n.locale: de-DE`. If you find any issues, please raise them on [Github](https://github.com/elastic/kibana/issues) [#236903]({{kib-pull}}236903).
* Adds a table list view mode to the space selection screen for a more scalable design when a user has access to many spaces [#229046]({{kib-pull}}229046).

**Alerting**:
* Enables incremental human-readable case IDs [#238555]({{kib-pull}}238555).
* Create case analytics indexes per solution per space [#234125]({{kib-pull}}234125).
* Shows thumbnail image of attached case file [#226004]({{kib-pull}}226004).
* Adds a new Jira Service Management connector [#235408]({{kib-pull}}235408).
* Adds `xpack.actions.email.recipient_allowlist` alert action setting, which lets you specify a list of allowed email recipient patterns (`to`, `cc`, or `bcc`) that can be used with email connectors [#220058]({{kib-pull}}220058).
* Adds support for OAuth 2.0 authentication to the Webhook connector [#218442]({{kib-pull}}218442).
* Allows you to specify additional fields for the IBM Resilient connector [#236144]({{kib-pull}}236144).
* Maintenance windows are now generally available [#233870]({{kib-pull}}233870).
* Adds support for encrypted headers in the Webhook connector [#233695]({{kib-pull}}233695).
* Automatically copies source data into the alerts-as-data documents for other {{es}} query rule types [#230010]({{kib-pull}}230010).
* You can now add filters to maintenance windows based on alert fields from all solutions, without needing to select a category first [#227888]({{kib-pull}}227888).

**Dashboards and Visualizations**:
* Adds the ability to configure index settings when importing geospatial files in Maps [#232308]({{kib-pull}}232308).
* Adds a new inline Markdown editor to edit your text without leaving the dashboard. [#229191]({{kib-pull}}229191).
* Updates the toolbar popover for Metric charts, which is now called **Appearance**, with reorganized settings into clearer sections and new Primary position, Primary alignment, Secondary alignment, and Font weight settings [#233992]({{kib-pull}}233992).
* Improves ES|QL suggestions logic when an {{esql}} visualization query changes [#231767]({{kib-pull}}231767).
* Adds a new **Add** menu to the toolbar that lets you populate your dashboard with visualizations, panels, sections, and controls. This menu replaces and combines the various buttons that previously allowed you to perform these actions [#230324]({{kib-pull}}230324).
* Improves perceived performance of dashboard flyouts [#226052]({{kib-pull}}226052).
* Adds the ability to **Select all** to Options list controls [#221010]({{kib-pull}}221010).

**Data ingestion and Fleet**:
* Adds a toggle on the {{es}} output configuration page that grants agents permission to write to the `logs` and `logs.*` data streams [#233374]({{kib-pull}}233374).
* Completes OTel configuration pipelines with an exporter [#233090]({{kib-pull}}233090).
* Enables feature to auto-install content packages when data is ingested for datasets that match the datasets defined in the packages' `discovery` fields [#232668]({{kib-pull}}232668).
* Adds a new `MIGRATE` action type for migrating agents to a different cluster [#239556]({{kib-pull}}239556).
* Adds the `MIGRATE` action to the `SIGNED_ACTIONS` set [#228566]({{kib-pull}}228566).
* Adds a **Show agentless resources** toggle on the Fleet > Settings page to allow for troubleshooting and diagnostics [#237528]({{kib-pull}}237528).
* Updates the maximum supported version of package spec to 3.5 [#235942]({{kib-pull}}235942).
* Enables the installation of `alerting_rule_template` {{kib}} assets from packages; also enables a background task for reporting agent status changes in {{fleet}} [#235842]({{kib-pull}}235842).
* Adds a filter on the Integrations page to show only agentless integrations [#235686]({{kib-pull}}235686).
* Adds support for a new `url` variable type in {{fleet}} packages which provides better input validation of URLs in configurations [#231062]({{kib-pull}}231062).
* Adds support for a new `duration` variable type in {{fleet}} packages which provides better input validation of duration strings in configurations [#231027]({{kib-pull}}231027).
* Renders the accordion for sample events on the integration overview page as collapsed by default [#228799]({{kib-pull}}228799).
* Hides metrics data streams and packages on Logs Essentials projects [#227842]({{kib-pull}}227842).
* Adds a package rollback API [#226754]({{kib-pull}}226754).
* Adds support for the `keep` option in the Remove processor in ingest pipelines [#225638]({{kib-pull}}225638).
* Adds the **Add / remove tags** action on the agent details page [#225433]({{kib-pull}}225433).

**Discover**:
* You can now manage multiple data explorations simultaneously in Discover using tabs. Navigate between them seamlessly, duplicate them to build on previous queries, and save them into a single Discover session to retrieve your queries, filters, and configurations untouched at a later time [#235150]({{kib-pull}}235150).
* You can now send long-running queries to the background. When a query runs in the background, you can perform other queries and tasks, then open it later from a new Background searches flyout to view cached results. This feature is in technical preview and disabled by default in this release. Check [this page](docs-content://explore-analyze/discover/background-search.md) for instructions [#236818]({{kib-pull}}236818).
* Improves Discover’s {{esql}} LOOKUP JOIN experience with an index editor flyout supporting inline editing, and CSV import [#232686]({{kib-pull}}232686).
* You can now add variable controls to your {{esql}} queries in Discover just like for your {{esql}} visualizations in Dashboards [#229598]({{kib-pull}}229598).
* Adds related errors count and failure badge when exploring traces in Discover [#227413]({{kib-pull}}227413).
* Shows logs related to the current document when exploring traces in Discover [#232784]({{kib-pull}}232784).
* Adds a warning when navigating away from Discover with unsaved changes [#225252]({{kib-pull}}225252).
* Adds the ability to view the currently active profiles, such as the detected solution and data source contexts, which determine Discover's context-aware experiences [#222999]({{kib-pull}}222999).
* Appends the casting only when necessary in Discover's {{esql}} mode filtering [#234748]({{kib-pull}}234748).
* Removes the default limit of `10` added to the query base query when switching to {{esql}} mode in Discover [#234349]({{kib-pull}}234349).

**{{esql}} editor**:
* Extends the {{esql}} query history size to 50 KB, which represents between 200 to 300 queries instead of 20 [#232955]({{kib-pull}}232955).
* Adds support for lookup indices from remote clusters [#232907]({{kib-pull}}232907).
* The {{esql}} autocomplete feature has been extended so that fields from the selected lookup index are suggested when using the `LOOKUP JOIN` command. The same enhancement was applied to column suggestions when using the `ENRICH` command [#233221]({{kib-pull}}233221).
* Improves function validation [#230139]({{kib-pull}}230139).
* Adds support for expressions in the STATS command [#229513]({{kib-pull}}229513).
* Enhances GROK semantics extraction with Onigurama regex patterns [#229409]({{kib-pull}}229409).
* Adds a **Prettify** button that formats queries to make them more readable [#228159]({{kib-pull}}228159).
* Displays function license requirements in the in-product {{esql}} help reference [#229961]({{kib-pull}}229961).

**Elastic Observability solution**:
For the Elastic Observability 9.2.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Sets the default retention period for results from the logs anomaly detection configurations to 120 days [#231080]({{kib-pull}}231080).
* Redesigns the file upload UX and adds the ability to upload multiple files and existing indices [#232923]({{kib-pull}}232923).
* Adds a **GenAI Settings** page to **Stack Management** that lets you manage AI feature access for your deployment [#227289]({{kib-pull}}227289), [#233727]({{kib-pull}}233727).
* Introduces a new connector in technical preview, the AI Connector, which provides a single interface for connecting to a range of large language model providers [#235166]({{kib-pull}}235166), [#236951]({{kib-pull}}236951), [#228116]({{kib-pull}}228116).
* Inference endpoints UI: Adds tech preview for e5 preconfig endpoint [#234811]({{kib-pull}}234811).
* Inference endpoints UI: Adds tech preview for rerank preconfig endpoint [#235222]({{kib-pull}}235222).
* Improves the layout for custom URLs list in the data frame analytics form [#232575]({{kib-pull}}232575).
* AI Connector/Inference endpoints creation UI: Adds icon for AI21 labs and Llama Stack [#232098]({{kib-pull}}232098).
* Ensures ELSER and E5 product docs are appropriately updated when Kibana is upgraded [#231884]({{kib-pull}}231884).
* Improves layout for custom URLs when creating a {{ml}} job [#231751]({{kib-pull}}231751).
* Adds a check to validate whether your newly uploaded index is searchable [#231614]({{kib-pull}}231614).
* Displays document count chart for ES|QL categorize queries [#231459]({{kib-pull}}231459).
* UX enhancements for editing fields in the AI Connector flyout [#231037]({{kib-pull}}231037).

**Kibana platform and management**:
* Data views managed by Elastic are now clearly identified in the UI. You can no longer edit them and instead have to duplicate them to apply any changes while preserving the original data view [#223451]({{kib-pull}}223451).
* Adds an option to convert an index to a lookup index [#233998]({{kib-pull}}233998).
* The Console introduction tour is now disabled by default. You can manually start the tour at any time from the Help popover [#227978]({{kib-pull}}227978).
* Improves the rate-limiter UX [#227678]({{kib-pull}}227678).

**Elasticsearch solution**:
* [Agent Builder](docs-content://solutions/search/elastic-agent-builder.md) is now available in technical preview. Build custom agents and tools to explore your Elastic data using natural language, in real time or programmatically using MCP, A2A, or REST APIs. You must [enable the feature](docs-content://solutions/search/agent-builder/get-started.md#enable-agent-builder) to get started.
* Adds the ability to save Playgrounds within a space [#229511]({{kib-pull}}229511).
* Improves code examples in the Synonyms interface [#235944]({{kib-pull}}235944).


### Fixes [kibana-9.2.0-fixes]

**Alerting**:
* Fetches the tracked alerts without depending on the task state [#235253]({{kib-pull}}235253).
* Fixes an issue that prevented the query field from properly loading in the rule request if you used a saved query [#229964]({{kib-pull}}229964).

**Dashboards and Visualizations**:
* Null buckets and empty string values are now rendered in the UI as `(missing value)` and `(empty)` respectively. This is now aligned across charts and tables, including Discover and Lens charts [#233369]({{kib-pull}}233369).
* Skips automatic scroll when interacting with a panel that is already visible [#233226]({{kib-pull}}233226).
* Shows solid panel borders when a dashboard is in **View** mode [#232676]({{kib-pull}}232676).
* Fixes error handling when saving a Links panel to the library from a dashboard [#231168]({{kib-pull}}231168).
* Logs a warning instead of throwing an error if a filter and query state can not be read or written due to missing or malformed references [#230088]({{kib-pull}}230088).

**Data ingestion and Fleet**:
* Fixes "package not found" error when skipping cloud onboarding for a prerelease package [#238629]({{kib-pull}}238629).

**Discover**:
* Fixes an issue with the data view creation flyout that could glitch when accessed from a separate page [#228749]({{kib-pull}}228749).

**{{esql}} editor**:
* Fixes controls' trigger across various commands [#236121]({{kib-pull}}236121).
* Fixes lookup index route failures on read permissions [#233282]({{kib-pull}}233282).
* Fixes an issue on Firefox where the {{esql}} inline editor could prevent scrolling [#228849]({{kib-pull}}228849).

**Elastic Observability solution**:
For the Elastic Observability 9.2.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.2.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Adds unique accessible labels for the **Show top field values** buttons on the **Log Rate Analysis** page [#237972]({{kib-pull}}237972).
* Single Metric Viewer: fixes partition field settings errors in the dashboard panel [#237046]({{kib-pull}}237046).
* Escapes URL-like string from being displayed as links in email clients [#226849]({{kib-pull}}226849).

**Search**:
* Fixes an accessibility issue where resetting changes or removing all terms in the Synonyms panel was not announced by screen readers. VoiceOver users on Safari will now hear updates when terms are reset [#237877]({{kib-pull}}237877).
* Fixes an issue with a null property being read in Playground [#230729]({{kib-pull}}230729).

## 9.1.10 [kibana-9.1.10-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.10-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.1.10 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.10 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.1.10-fixes]

**Alerting and cases**:
* Adds maximum character validation to the email connector params and configuration [#246453]({{kib-pull}}246453).
* Adds encoding to search terms in the **Cases** page to prevent decoding errors [#247992]({{kib-pull}}247992).

**Dashboards and Visualizations**:
* Fixes compound filters showing unsaved changes on dashboard load [#247309]({{kib-pull}}247309).

**Elastic Observability solution**:
For the Elastic Observability 9.1.10 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.10 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes `createAuditEvents` always returning failure as the outcome [#247152]({{kib-pull}}247152).

**Kibana security**:
* Adds case sensitivity to the index privileges fields on the **Edit roles** page [#246069]({{kib-pull}}246069).

**Machine Learning**:
* Fixes the display of map view in Data Visualizer for small screen sizes [#247615]({{kib-pull}}247615).

**Platform**:
* Unifies the flow for clients partially and fully authorized to saved objects, and applies the intersection of allowed and authorized lists [#244967]({{kib-pull}}244967).

**Search**:
* Fixes an issue where users running {{es}} with basic licenses would encounter errors when updating index mappings. Now, the Machine Learning saved object check will only run if saving semantic text mapping [#248462]({{kib-pull}}248462).

## 9.1.9 [kibana-9.1.9-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.9-features-enhancements]

**Data ingestion and Fleet**:
* Adds the background task `FleetPolicyRevisionsCleanupTask` which removes excess policy revisions from the `.fleet-policies` index [#242612]({{kib-pull}}242612).

**Kibana platform**:
* The **API keys** management page now defaults to showing personal API keys only [#245261]({{kib-pull}}245261).
* Adds a warning when deleting API keys currently used by alerting rules [#243353]({{kib-pull}}243353).


### Fixes [kibana-9.1.9-fixes]

**Alerting**:
* Fixes an issue that caused the Security alerts table not to update columns correctly when switching view modes [#245253]({{kib-pull}}245253).
* Adds `consecutiveMatches` to action context [#244997]({{kib-pull}}244997).

**Elastic Observability solution**:
For the Elastic Observability 9.1.9 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.9 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes "now" and mixed-format date handling in the **Share** menu [#245539]({{kib-pull}}245539).
* Fixes an issue with authentication when multiple OIDC providers are configured [#243869]({{kib-pull}}243869).
* Fixes an ECS incompatibility with the `kibana_started.elasticsearch.waitTime` value in logs [#245706]({{kib-pull}}245706).
* Fixes the serialization of `meta.error` in JSON layouts: if the error is an `Error` instance, only `message`, `name`, and `stack` are included. Other fields are no longer returned in the logs [#244364]({{kib-pull}}244364).

**Machine Learning**:
* Hiding the alerts table popover no longer clears the cell selection in Anomaly Explorer [#244183]({{kib-pull}}244183).


## 9.1.8 [kibana-9.1.8-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.8-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.1.8 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.8 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.1.8-fixes]

**Alerting and cases**:
* Captures connector errors without interrupting the case creation flow. Issues with connectors can be resolved on the case details page  [#244188]({{kib-pull}}244188).
* Fixes pagination for the **Alerts** table, which was getting stuck on rule details pages [#242275]({{kib-pull}}242275).
* Fetches tracked alerts without depending on the task state [#235253]({{kib-pull}}235253).

**Dashboards and Visualizations**:
* Fixes error that occurs when you deselect the **(blank)** option from the filter controls menu [#242036]({{kib-pull}}242036).

**Data ingestion and Fleet**:
* Uses long expiration for upgrading agents [#243443]({{kib-pull}}243443).
* Fixes retrying agents stuck in auto-upgrade logic [#243326]({{kib-pull}}243326).
* Adds retry behavior for `/api/fleet/agents` when transient issues with {{es}} are encountered [#243105]({{kib-pull}}243105).
* Fixes Docker image in the **Add agent** Kubernetes manifest [#242691]({{kib-pull}}242691).
* Fixes {{fleet}} policy name uniqueness not being consistently enforced across spaces when name or space changes occur [#239631]({{kib-pull}}239631).
* Fixes `ignore_above` mapping for `flattened` fields [#238890]({{kib-pull}}238890).

**Elastic Observability solution**:
For the Elastic Observability 9.1.8 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.8 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the production build favicon's CSS specificity [#243351]({{kib-pull}}243351).
* Fixes an issue on the **Index management** page where screen reader text was different from visible text [#243802]({{kib-pull}}243802).
* Fixes an issue with keyboard focus getting trapped on pages using document preview [#243791]({{kib-pull}}243791).

**Machine Learning**:
* Ensures deleted text in AI connector or Inference endpoint forms is not sent as empty strings [#244059]({{kib-pull}}244059).
* Fixes import and improves validation for Anomaly Detection and Data Frame Analytics jobs [#242263]({{kib-pull}}242263).

## 9.1.7 [kibana-9.1.7-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.7-features-enhancements]

**Machine Learning**:
* Adds a feedback button to Anomaly Explorer and Single Metric Viewer [#239883]({{kib-pull}}239883).


### Fixes [kibana-9.1.7-fixes]

**Alerting**:
* In Cases, tables no longer flash when the page is loading [#240155]({{kib-pull}}240155).
* Fixes an infinite loop issue occurring when the Investigation guide of a rule's details is too long [#240472]({{kib-pull}}240472).

**Dashboards and visualizations**:
* Labels in Maps' **Create index** flow now render with the default **Use vector tiles** scaling as soon as label styling is applied (or after saving), without requiring a scaling toggle [#240728]({{kib-pull}}240728).
* Fixes an issue occurring when resetting a dashboard with unsaved changes after enabling `timeRestore` and setting a time range [#239992]({{kib-pull}}239992).

**Data ingestion and Fleet**:
* Shows warnings in the integrations synchronization UI when referencing other entities [#241623]({{kib-pull}}241623).
* Adds proxy SSL options to download sources [#241115]({{kib-pull}}241115).
* Fixes Fleet policy name uniqueness not being consistently enforced across spaces when name or space changes occur [#239631]({{kib-pull}}239631).

**{{product.kibana}} platform**:
* Ensures that the `max_tokens` parameter is correctly passed as expected when connecting to Anthropic [#241212]({{kib-pull}}241212) & [#241188]({{kib-pull}}241188).
* Removes the default fallback region for the Amazon Bedrock connector [#241157]({{kib-pull}}241157).

**{{product.observability}} solution**:
For the {{product.observability}} 9.1.7 release information, refer to [{{product.observability}} Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**{{product.security}} solution**:
For the {{product.security}} 9.1.7 release information, refer to [{{product.security}} Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Ensures that the inference endpoints list loads properly even when using a custom inference provider [#240189]({{kib-pull}}240189).

## 9.1.6 [kibana-9.1.6-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.6-features-enhancements]

**Data ingestion and Fleet**:
* Replaces the `?showAgentless` query param with a local storage setting called `fleet:showAgentlessResources`, which can be toggled from the {{fleet}} settings page. When enabled, agentless agents and policies are visible in the {{fleet}} UI [#237528]({{kib-pull}}237528).

**Elastic Security solution**:
For the Elastic Security 9.1.6 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana security**:
* Enhances error message by explaining why the role is considered malformed [#239098]({{kib-pull}}239098).


### Fixes [kibana-9.1.6-fixes]

**Dashboards and Visualizations**:
* Fixes an issue that prevented you from deleting unsaved dashboard changes after you had enabled the `timeRestore` setting and selected a time and date using the date picker [#239992]({{kib-pull}}239992).
* Fixes error that occured when you selected a blank value in the options list [#239791]({{kib-pull}}239791).
* Fixes an issue in Lens that incorrectly assigned unsaved, ad-hoc dataview references [#239431]({{kib-pull}}239431).
* Fixes metric color assignment when breakdown and a max dimension are defined in Lens [#238901]({{kib-pull}}238901).
* Ensures adhoc dataviews from {{esql}} charts aren't being filtered out in the KQL search bar [#238731]({{kib-pull}}238731).

**Data ingestion and Fleet**:
* Fixes an issue that occured during an integration policy upgrade that prevented the new package global variables from being included and stale variable references from being removed [#238542]({{kib-pull}}238542).

**Discover**:
* Ensures that the combined filters are considered when selecting the correct fields for the query while the `courier:ignoreFilterIfFieldNotInIndex` advanced setting is enabled [#238945]({{kib-pull}}238945).

**Elastic Observability solution**:
For the Elastic Observability 9.1.6 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.6 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Search**:
* Fixes visual issues with the document metadata popup that happened when the document ID was too long. Also adds a tooltip and copy button to improve the user experience [#239768]({{kib-pull}}239768).

## 9.1.5 [kibana-9.1.5-release-notes]

:::{important}
The 9.1.5 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::



### Features and enhancements [kibana-9.1.5-features-enhancements]

**Data ingestion and Fleet**:
* Renames Fleet Server SSL options for clarity in the **Add a Fleet Server** flyout [#236887]({{kib-pull}}236887).

**Elastic Security solution**:
For the Elastic Security 9.1.5 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

### Fixes [kibana-9.1.5-fixes]

**Alerting**:
* Rolls over the reporting data stream if its template version is newer than the version in the data stream's mappings [#234119]({{kib-pull}}234119).

**Dashboards and Visualizations**:
* Fixes an issue where the dashboard title would not get updated in the breadcrumb when edited from the list of dashboards [#236561]({{kib-pull}}236561).
* Updates dashboards to wait until controls are ready before rendering panels to prevent a double fetch of data [#237169]({{kib-pull}}237169).
* Fixes an issue with the Lens table's column sort order being different in the dashboard and the exported CSV [#236673]({{kib-pull}}236673).

**Data ingestion and Fleet**:
* Fixes text kerning issues in PDF/PNG exports of dashboards and visualizations [#235516]({{kib-pull}}235516).
* Fixes incorrect copying of SSL settings to the Fleet Hosts section of generated Agent policies [#236788]({{kib-pull}}236788).
* Validates the Logstash pipeline ID at the {{kib}} API level [#236347]({{kib-pull}}236347).
* Adds a unique count to improve accuracy of the number of transforms on the integrations overview page [#236177]({{kib-pull}}236177).
* Fixes malformed synthetics package policies [#236176]({{kib-pull}}236176).

**Discover**:
* Clears sort by `timestamp` when navigating from classic to ES|QL mode [#235338]({{kib-pull}}235338).
* Fixes sizing issues with the **Actions** column header [#235227]({{kib-pull}}235227).

**Kibana security**:
* Allows `xpack.spaces.defaultSolution` to be configured through environment variables for Docker deployments [#236570]({{kib-pull}}236570).

**Machine Learning**:
* Omits fields that should not be included in datafeed preview requests when testing custom URLs in anomaly detection jobs [#234709]({{kib-pull}}234709).
* Improves trained model performance by adding filters to the request to fetch all index settings [#237072]({{kib-pull}}237072).
* Hides the show forecast checkbox when selecting a new job in the Single Metric Viewer [#236724]({{kib-pull}}236724).
* Makes alerts visible in Anomaly Explorer to all Machine Learning-only users regardless of where they create rules [#236289]({{kib-pull}}236289).
* Fixes the **Job details** flyout on the **Analytics Map** page [#236131]({{kib-pull}}236131).
* Fixes rendering of the dashboard panel in PDF reporting for the Anomaly Swim Lane [#235475]({{kib-pull}}235475).
* Limits log rate analysis category requests to reduce `msearch` usage [#235611]({{kib-pull}}235611).

**Management**:
* Adds the `managed` field to the data views response schema to prevent the public API call from failing [#236237]({{kib-pull}}236237).
* Adds the `timeFieldName` field to the data views response schema to prevent the public API call from failing [#235975]({{kib-pull}}235975).
* Fixes privilege requirements when reindexing indices through Upgrade Assistant. Previously, the `superuser` role was required, but now the `cluster: manage` and `all` privileges are sufficient [#237055]({{kib-pull}}237055).

**Stack Management**:
* Adds the ability to do partial matches and searches in the **API keys** section [#221959]({{kib-pull}}221959).

**Search solution**:
* Adds search functionality to the **Query rules** details page [#232579]({{kib-pull}}232579).

## 9.1.4 [kibana-9.1.4-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.4-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.1.4 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Stack management**
* Adds IPv6 support to remote clusters address fields [#233415]({{kib-pull}}233415).


### Fixes [kibana-9.1.4-fixes]

**Dashboards and Visualizations**:
* Fixes an issue with the Save modal that allowed duplicate saves of dashboards, visualizations, and other objects when clicking the **Save** button multiple times [#233933]({{kib-pull}}233933).

**Elastic Security solution**:
For the Elastic Security 9.1.4 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* The **Run** button is now properly disabled in Elastic Managed LLM tests when the action's JSON body isn't valid [#231873]({{kib-pull}}231873).

## 9.1.3 [kibana-9.1.3-release-notes]

:::{important}
The 9.1.3 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Fixes [kibana-9.1.3-fixes]

**Alerting**:
* Fixes an issue that prevents reports from showing in the Reporting UI when they're created in a non-default {{kib}} space with a dash in its name [#230876]({{kib-pull}}230876).

**Dashboards and Visualizations**:
* Fixes an issue in Lens that caused color mapping changes to render as gray [#231563]({{kib-pull}}231563).
* Fixes broken references that occured when you returned to an unsaved dashboard with reference panels [#231517]({{kib-pull}}231517).

**Data ingestion and Fleet**:
* Fixes the `deployment_modes` evaluation for policy templates when creating a package policy. When deploying in agentless mode, this prevents the acceptance of inputs from policy templates that are not opted into the agentless mode at the template level [#231679]({{kib-pull}}231679).

**Discover**:
* Disables sorting for JSON-like fields in ES|QL mode [#231289]({{kib-pull}}231289).

**Elastic Observability solution**:
For the Elastic Observability 9.1.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes an issue where the schedule interval of the cleanup task for unused URLs wouldn't update if the `share.url_expiration.duration` changed [#231883]({{kib-pull}}231883).
* Updates the built-in `reporting_user` role to leverage a new  `reporting_user` reserved privilege [#231533]({{kib-pull}}231533).

## 9.1.2 [kibana-9.1.2-release-notes]


### Fixes [kibana-9.1.2-fixes]

**Alerting**:
* Fixes an issue that prevents reports from showing in the Reporting UI when they're created in a non-default {{kib}} space with a dash in its name [#230876]({{kib-pull}}230876).

**Data ingestion and Fleet**:
* Fixes validation for `text` and `password` inputs in the package policy editor [#229932]({{kib-pull}}229932).

**Elastic Observability solution**:
For the Elastic Observability 9.1.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes the breadcrumb to include a link to the home page when browsing pages from the **Elasticsearch** section of the navigation [#230270]({{kib-pull}}230270).

## 9.1.1 [kibana-9.1.1-release-notes]

% ::::{NOTE}
% ::::


### Features and enhancements [kibana-9.1.1-features-enhancements]

**Dashboards and Visualizations**:
* Improves usability of dashboards when zooming up to 400% [#228978]({{kib-pull}}228978).
* Adds list options to ES|QL controls in dashboards [#227334]({{kib-pull}}227334).

**Management**:
* Console now uses explicit host selection instead of retrying failed hosts, ensuring predictable behavior and preventing silent request failures. This change fixes an issue in Console where request bodies were lost during automatic host retries. [#229574]({{kib-pull}}229574).


### Fixes [kibana-9.1.1-fixes]

**Dashboards and Visualizations**:
* Fixes incorrect panel rendering when the **Defer loading panels below "the fold"** advanced setting is on [#229662]({{kib-pull}}229662).
* Fixes an issue in reports where a PNG or PDF export would offset and clip part of the visualization in *Lens* [#228603]({{kib-pull}}228603).
* Fixes {{esql}} loading button state for long running queries in *Lens* [#226565]({{kib-pull}}226565).
* Improves the layout and accessibility of the {{esql}} control editor [#228103]({{kib-pull}}228103).

**Data ingestion and Fleet**:
* Fixes an issue where the SSL configuration isn't properly added to agent policies with pre-configured output types [#230211]({{kib-pull}}230211).

**Discover**:
* Fixes an issue where HTML search highlighting markup is incorrectly carried over into filter values when using the **Filter for value** field action in the **Log overview** tab [#227652]({{kib-pull}}227652).


**Elastic Observability solution**:
For the Elastic Observability 9.1.1 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Fixes patterns field selector menu width [#228791]({{kib-pull}}228791).

**Kibana platform**:
* Fixes the breadcrumb to include a link to the home page when browsing pages from the **Elasticsearch** section of the navigation [#230270]({{kib-pull}}230270).


## 9.1.0 [kibana-9.1.0-release-notes]

If you're upgrading to version 9.1.0, you first need to upgrade to version [8.19](https://www.elastic.co/guide/en/kibana/8.19/release-notes-8.19.0.html) or [9.0](#kibana-900-release-notes).

### Features and enhancements [kibana-9.1.0-features-enhancements]

**Alerting**:
* Adds the ability to schedule reports on a recurring basis and view previously scheduled reports [#224849]({{kib-pull}}224849), [#221028]({{kib-pull}}221028).
* Adds the `xpack.actions.email.services.enabled` {{kib}} setting, which allows you to enable or disable email services for email connectors [#223363]({{kib-pull}}223363).
* Adds the `xpack.actions.webhook.ssl.pfx.enabled` {{kib}} setting, which allows you to disable Webhook connector PFX file support for SSL client authentication [#222507]({{kib-pull}}222507).
* Adds the `xpack.actions.email.services.ses.host` {{kib}} setting, which lets you specify the SMTP endpoint for an Amazon Simple Email Service (SES) service provider that can be used by email connectors. Also adds the `xpack.actions.email.services.ses.hostport` {{kib}} setting, which allows you to specify the port number for an Amazon SES service provider that can be used by email connectors [#221389]({{kib-pull}}221389). 
* Adds `rrule` notation support for task scheduling [#217728]({{kib-pull}}217728).
* Publishes new public APIs for the Maintenance Window [#216756]({{kib-pull}}216756).
* Allows you to delete Maintenance Windows [#211399]({{kib-pull}}211399).
* Adds an alert cleanup functionality that allows you to delete active or inactive (acknowledged, recovered, closed, or untracked) alerts with no status update for a period of time [#216613]({{kib-pull}}216613).
* Adds an embeddable panel for dashboards that allows you to show a simplified version of the Alerts table from {{observability}} or {{elastic-sec}} [#216076]({{kib-pull}}216076).
* Ensures the **Reporting** page only shows reports generated in the current space [#221375]({{kib-pull}}221375).
* Moves the rule settings to a flyout [#216162]({{kib-pull}}216162).
* Allows users to delete a snooze schedule from a rule using schedule ID [#213247]({{kib-pull}}213247).
* Allows users to create a snooze schedule for rules using the schedule API [#210584]({{kib-pull}}210584).
* Implements functionality to add observables, procedures, and custom fields to alerts for {{hive}} [#207255]({{kib-pull}}207255).
* Updates the `context.link` variable to use the new Discover URL formatting in all {{es}} query rule types [#216376]({{kib-pull}}216376).

**Dashboards and Visualizations**:
* Adds the **Create alert rule** action to ES|QL dashboard panels, usable from the panel context menu or by right-clicking a data point on the visualization. This rule allows you to generate an alert when the data on the chart crosses a certain threshold [#217719]({{kib-pull}}217719).
* Adds collapsible sections to dashboards that allow you to group panels into logical groups. Collapsible sections also help dashboards load faster by only loading their content when expanded [#220877]({{kib-pull}}220877).
* Adds the ability to mark a dashboard as favorite from within the dashboard in addition to the **Dashboards** page [#201596]({{kib-pull}}201596).
* Adds the ability to resize and move dashboard panels using a keyboard [#208286]({{kib-pull}}208286).
* Adds a highlight effect when adding a panel to a dashboard [#223614]({{kib-pull}}223614).
* Adds the ability to create {{esql}} controls from the dashboard **Controls** menu [#219495]({{kib-pull}}219495).
* Adds the ability to create {{esql}} controls by typing a question mark (`?`) when editing an {{esql}} visualization's query [#216839]({{kib-pull}}216839).
* Allows the creation of dynamic aggregations controls for {{esql}} visualizations [#210170]({{kib-pull}}210170).
* Improves handling of `?_tstart` and `?_tend` named parameters when the {{esql}} visualization's query includes controls [#225054]({{kib-pull}}225054).
* Adds CRUD API routes for Lens [#223296]({{kib-pull}}223296).
* The **Color Mapping** feature is now GA. Previous Lens palette definitions are deprecated and will continue to function normally with no visual change to existing visualizations. Toggling off legacy mode will replace the palette with an equivalent color mapping configuration [#220296]({{kib-pull}}220296).
* Adds **Compare to** badge for Metric charts in Lens [#214811]({{kib-pull}}214811).
* Updates time-based charts to use the multi-layer time axis by default, providing a better time window context and improved label positioning [#210579]({{kib-pull}}210579).
* Enables read-only editor mode to inspect a panel's configuration in Lens [#208554]({{kib-pull}}208554).
* Adds a **Point visibility** option to Area and Line charts in Lens [#222187]({{kib-pull}}222187).
* Adds a setting to control the data table density in Lens [#220252]({{kib-pull}}220252).
* Opens Lens in the same tab when you select **Open in Lens** on a visualization [#217528]({{kib-pull}}217528).
* Adds the ability to open links from Vega visualizations in a new tab by specifying the `"target": "_blank"` option for the `usermeta.embedOptions.loader` property of the Vega chart configuration [#216200]({{kib-pull}}216200).
* Adds globe projection improvements to Maps [#212437]({{kib-pull}}212437).
* When possible, keeps the chart configuration after editing an {{esql}} visualization's query [#210780]({{kib-pull}}210780).

**Data ingestion and Fleet**:
* Adds support for bulk agent migration using the **Bulk actions** menu in the agent list table [#224334]({{kib-pull}}224334).
* Enables the tabular integrations feature in {{fleet}} [#222842]({{kib-pull}}222842).
* Adds support for single agent migration using the **Actions** menu in {{fleet}}. Users can provide a remote cluster URL and enrollment token, as well as customize parameters for the migration [#222111]({{kib-pull}}222111).
* Adds an API endpoint to migrate a single agent to another cluster using a URL and enrollment token. Tamper-protected and {{fleet}}-managed agents are not supported and return a `403` response if attempted [#220601]({{kib-pull}}220601).
* Adds a new integration flyout component [#220229]({{kib-pull}}220229).
* Enables the sync integrations on remote clusters feature in Fleet [#220215]({{kib-pull}}220215).
* Enables the automatic agent upgrades feature in Fleet [#219932]({{kib-pull}}219932).
* Adds edit functionality for custom integration READMEs. Editing a README automatically increments the integration version and updates all associated policies [#215259]({{kib-pull}}215259).
* Adds SSL fields to agent binary source settings [#213211]({{kib-pull}}213211).
* Adds support for Cloud Connectors in CSPM [#212200]({{kib-pull}}212200).
* Exposes SSL options for {{es}} and remote {{es}} outputs in the UI [#208745]({{kib-pull}}208745).
* Adds SSL options to {{fleet}} Server host settings [#208091]({{kib-pull}}208091).
* Adds a new action to add tags from the **Agent details** page [#225433]({{kib-pull}}225433).
* Adds a tooltip to the **Last activity** column in the agent list UI [#224850]({{kib-pull}}224850).
* Adds support for agentless traffic filters [#222082]({{kib-pull}}222082).
* Makes the tag filter in {{fleet}} agents searchable and sorted [#219639]({{kib-pull}}219639).
* Adds a callout to highlight breaking changes during integration upgrades [#217257]({{kib-pull}}217257).
* Adds MSI installer command support for {{fleet}} Server and agents [#217217]({{kib-pull}}217217).
* Makes SSL optional for {{fleet}} Logstash outputs [#216216]({{kib-pull}}216216).
* Formats the **Last activity** value in the {{fleet}} agent details view as a datetime [#215531]({{kib-pull}}215531).
* Adds support for `searchAfter` and point-in-time (`pit`) parameters in the get agents list API [#213486]({{kib-pull}}213486).
* Registers a custom integrations search provider [#213013]({{kib-pull}}213013).
* Adds support for collapsible sections in integration overview pages [#223916]({{kib-pull}}223916).

**Discover**:
* Adds an **Attributes** tab to the document viewer when exploring OTel documents in the Observability solution view [#222391]({{kib-pull}}222391).
* Shows any available results when an ES|QL query times out as a result of the `search:timeout` advanced setting [#219027]({{kib-pull}}219027).
* Adds click actions for Stacktrace and Degraded Fields when exploring logs in Discover [#214413]({{kib-pull}}214413).
* Shows a **Load more** option instead of pagination when exploring Logs in Discover [#211176]({{kib-pull}}211176).
* Expands the {{esql}} editor to fit the query size automatically when loading Discover [#225509]({{kib-pull}}225509).
* Hides the **Selected only** toggle in pages that don't support filtering by value [#220624]({{kib-pull}}220624).
* Adds a **Copy value** button to field value cells in the Document viewer [#218817]({{kib-pull}}218817).
* Adds a warning and a tooltip for explaining the `_score` column in Discover [#211013]({{kib-pull}}211013).
* Adds support for `command`/`ctrl` + click to open new Discover sessions in a separate tab. This is useful, for example, when conducting multiple searches simultaneously [#210982]({{kib-pull}}210982).
* Improves the **Display options** menu layout [#210180]({{kib-pull}}210180).
* Updates styles for Color formatter to look like badges [#189391]({{kib-pull}}189391).

**{{esql}} editor**:
* The {{esql}} `LOOKUP_JOIN` command is now GA [#225117]({{kib-pull}}225117).
* The {{esql}} `COMPLETION` command is now available in technical preview [#224811]({{kib-pull}}224811).
* The {{esql}} `FORK` command is now available in technical preview [#224680]({{kib-pull}}224680).
* Adds suggestions for all operators when writing queries [#223503]({{kib-pull}}223503).
* Improves handling of long fields [#223222]({{kib-pull}}223222).
* Adds support for `date_nanos` fields in `BUCKET` functions [#213319]({{kib-pull}}213319).
* Shows list of keyboard shortcuts at the bottom of the editor [#221331]({{kib-pull}}221331).
* Adds suggestions for full text search when writing queries [#221239]({{kib-pull}}221239).
* Adds full text search suggestions to `STATS ... WHERE` queries [#220691]({{kib-pull}}220691).
* Adds autocomplete suggestions for `STATS...WHERE` [#216379]({{kib-pull}}216379).
* Enables suggestions for the `CHANGE_POINT` command [#218100]({{kib-pull}}218100).
* Adds validation and autocomplete support for the `CHANGE_POINT` command [#216043]({{kib-pull}}216043).
* Highlights code examples in the in-product documentation [#214915]({{kib-pull}}214915).
* Suggests triple quotes when using `KQL` and `QSTR` functions [#211457]({{kib-pull}}211457).

**Elastic Observability solution**:
For the Elastic Observability 9.1.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Adds an option to User Settings that allows displaying the Kibana interface in high contrast mode [#216242]({{kib-pull}}216242).
* Adds an unused URL saved objects cleanup task to reduce upgrade downtime [#220138]({{kib-pull}}220138).
* Adds a `defaultSolution` setting to spaces configuration so that you can start Kibana with its default space set to a specific solution view [#218360]({{kib-pull}}218360).
* Kibana logging's pattern layout, used by default for the console appender, will now use a new default pattern layout: `[%date][%level][%logger] %message %error`. This includes the error name and stack trace if these were included in the log entry. To opt out of this behavior, you can omit the `%error` placeholder from your log pattern configuration in `kibana.yml` [#219940]({{kib-pull}}219940). For example: 

```yml
logging:
  appenders:
    console:
      type: console
      layout:
        type: pattern
        pattern: "[%date][%level][%logger] %message"
```

**Machine Learning**:
* Moves job and trained model management features into Stack Management [#204290]({{kib-pull}}204290).
* Updates NL-2-ESQL docs [#224868]({{kib-pull}}224868).
* Hides the **Adaptive Allocations** toggle in Serverless [#224097]({{kib-pull}}224097).
* Adds rare scripts job to preconfigured Security:Windows anomaly detection jobs [#223041]({{kib-pull}}223041).
* Adds new subAction for converse and converseStream for Bedrock [#223033]({{kib-pull}}223033).
* Adds a recommended query for the `CATEGORIZE` function in {{esql}} [#222871]({{kib-pull}}222871).
* Adds the ability to disable the AIOps features in {{kib}} [#221286]({{kib-pull}}221286).
* Adds new severity colors and UX for filtering anomalies [#221081]({{kib-pull}}221081).
* Prevents the download of models already present in other spaces and shows a warning [#220238]({{kib-pull}}220238).
* Enhances `No Results` state for Change Point Detection [#219072]({{kib-pull}}219072).
* Fixes some OpenAI models not accepting temperature for Inference service [#218887]({{kib-pull}}218887).
* Adds Voyage AI and DeepSeek icons [#216651]({{kib-pull}}216651).
* Enhances the display for anomaly time function values in anomaly tables [#216142]({{kib-pull}}216142).
* Improves the UX for deploying trained models [#205699]({{kib-pull}}205699).

**Management**:
* Adds autocomplete suggestions for {{esql}} queries in Console [#219980]({{kib-pull}}219980).
* Adds a loader indicator when datasources are being loaded [#225005]({{kib-pull}}225005).


**Search solution**:
* Adds a section that enables adding, updating, and deleting query rules written on top of the Query Rules APIs to pin or exclude documents according to criteria you set. [#227226]({{kib-pull}}227226).
* Adds a **Home** page dedicated to the Elasticsearch solution to Classic and Elasticsearch solution views [#225162]({{kib-pull}}225162).
* Updates the navigation items available for the Elasticsearch solution view and the Elasticsearch section of the Classic view [#224755]({{kib-pull}}224755).

**Sharing**:
* Adds the ability to switch between relative and absolute time range when sharing objects [#218056]({{kib-pull}}218056).

### Fixes [kibana-9.1.0-fixes]

**Alerting**:
* Fixes a regression that caused the cases actions to disappear from the Alerts table **Bulk actions** menu [#215111]({{kib-pull}}215111).

**Dashboards and Visualizations**:
* Forwards the secondary prefix correctly when the state value is an empty string (`None` option) in Lens [#228183]({{kib-pull}}228183).
* Fixes an issue where a Lens Partition chart (i.e. `Pie`) prevented the user from selecting a legacy palette [#228051]({{kib-pull}}228051).
* Fixes an accessibility issue where dashboard controls should be grouped as a labelled list [#227633]({{kib-pull}}227633).
* Fixes incorrectly disabled range slider tooltip and moves the **Delete control** button to be more visible [#227295]({{kib-pull}}227295).
* Fixes secondary metric styles to prevent wrapping in Lens [#227234]({{kib-pull}}227234).
* Keeps the **Save** button enabled in case of save error [#227091]({{kib-pull}}227091).
* Hides the **Select All** checkbox from single select controls [#226311]({{kib-pull}}226311).
* Removes `kebab-case` warnings [#226114]({{kib-pull}}226114).
* Fixes an issue with dashboards not saving due to exceptionally high number of references in the request payload [#225908]({{kib-pull}}225908).
* Prevents dashboards from recommending adhoc data views [#225705]({{kib-pull}}225705).
* Prevents Lens Embeddable `defaultTitle` from being overwritten with a custom title after reload [#225664]({{kib-pull}}225664).
* Fixes panel title synchronization with the corresponding saved object when using `defaultTitle` [#225237]({{kib-pull}}225237).
* Fixes visual issues causing labels to be truncated [#225430]({{kib-pull}}225430).
* Refreshes **Values from a query** options for {{esql}} controls on dashboard reload [#225101]({{kib-pull}}225101).
* Fixes an issue with calculating the query for retrieving {{esql}} control values [#214905]({{kib-pull}}214905).
* Fixes an issue with the {{esql}} **Create control** suggestions not triggering if the query already contained a control [#214833]({{kib-pull}}214833).
* Fixes the visibility of the date picker when writing {{esql}} visualization queries [#214728]({{kib-pull}}214728).
* Fixes a performance issue with {{esql}} visualizations in case of errors in the query [#225067]({{kib-pull}}225067).
* Fixes dashboard control value changes causing multiple fetches [#224761]({{kib-pull}}224761).
* Fixes an issue in Lens where reordering the groups within a layer would incorrectly assign the color mapping to a group other than the first [#215426]({{kib-pull}}215426).
* Fixes invalid dashboard being displayed as 404 instead of showing a validation error [#211661]({{kib-pull}}211661).
* Fixes an issue where custom ranges and multi-field values were not correctly colored based on selected color mapping configurations [#207957]({{kib-pull}}207957).

**Data ingestion and Fleet**:
* Fixes CSV export in the agent list [#225050]({{kib-pull}}225050).
* Replaces registry call when deleting {{kib}} assets for custom packages [#224886]({{kib-pull}}224886).
* Ensures package policy names are unique when moving across spaces [#224804]({{kib-pull}}224804).
* Fixes bulk actions incorrectly selecting agents when a namespace filter is applied [#224036]({{kib-pull}}224036).
* Reverts "Added instructions for installing {{agent}} complete." [#223520]({{kib-pull}}223520).
* Fixes styled component theme lookup issue [#221979]({{kib-pull}}221979).
* Fixes SSL config being overridden by advanced YAML in full agent policy [#219902]({{kib-pull}}219902).
* Fixes required capability for the SIEM migrations topic [#219427]({{kib-pull}}219427).
* Makes output and {{fleet}} Server settings non-editable for agentless policies [#218905]({{kib-pull}}218905).
* Supports integrations with secrets that contain multiple values [#216918]({{kib-pull}}216918).
* Adds remote cluster instructions for syncing integrations [#211997]({{kib-pull}}211997).
* Updates install snippets to include all platforms [#210249]({{kib-pull}}210249).

**Discover**:
* Fixes an issue where an {{esql}} query was overwritten when edited while the previous request was still running [#224671]({{kib-pull}}224671).
* Fixes invalid input highlight in the **Data View** flyout [#226822]({{kib-pull}}226822).
* Fixes an issue causing Discover to freeze when dragging and dropping columns with animations disabled [#226592]({{kib-pull}}226592).
* Fixes row highlighting when reordering columns [#226584]({{kib-pull}}226584).
* Fixes error appearing when updating and then deleting a saved query [#226569]({{kib-pull}}226569).
* Fixes a cell value alignment issue for aggregate metric fields [#226562]({{kib-pull}}226562).
* Adds missing information icon to the document viewer table [#222299]({{kib-pull}}222299).
* Fixes an issue incorrectly showing the unmapped icon when a field changed from unmapped to mapped [#221308]({{kib-pull}}221308).
* Fixes the parsing of index patterns in Kibana's **Inspect** feature. Previously, certain index pattern strings were not being parsed and displayed correctly [#221084]({{kib-pull}}221084).
* Fixes an issue that causes redirects from the deprecated **Logs Stream** and **Logs Explorer** routes to Discover to lose some context such as the selected time range or KQL query [#215867]({{kib-pull}}215867).
* Excludes only {{es}} metadata fields from the Summary column instead of all fields starting with `_` [#213255]({{kib-pull}}213255).
* Fixes inability to clear the **Document ID** in data view field editor preview [#220891]({{kib-pull}}220891).
* Fixed multiple accessibility issues, including adding missing aria labels and column headers, improving keyboard navigation and interactions, and improving focus changes when interacting with Discover features [View list of fixes](https://github.com/elastic/kibana/issues?q=state:closed%20label:Project:Accessibility%20label:v9.1.0%20label:Team:DataDiscovery).

**{{esql}} editor**:
* Fixes wrong validation on expressions between aggregations [#227989]({{kib-pull}}227989).
* Hides lookup index hidden indices from autocomplete [#227819]({{kib-pull}}227819).
* Fixes several issues with `BUCKET` function signatures [#222553]({{kib-pull}}222553).
* Fixes validation issues with the `COALESCE` function [#222425]({{kib-pull}}222425).
* Fixes incorrect suggestions after a variable such as `?value` when using the `WHERE` command [#222312]({{kib-pull}}222312).
* Fixes an issue with suggestions after using triple quotes [#221200]({{kib-pull}}221200).
* Fixes a validation issue when using asterisks `*` in queries [#219832]({{kib-pull}}219832).
* Fixes an issue with incorrect source validation in case of unknown patterns [#218352]({{kib-pull}}218352).
* Fixes a display issue with the editor's menus on Safari [#218167]({{kib-pull}}218167).
* Fixes a display issue with descriptions in suggestion tooltips [#218067]({{kib-pull}}218067).
* Correctly enables the time picker when time parameters are used with cast [#215820]({{kib-pull}}215820).
* Fixes an issue preventing warnings to display correctly when they include escaped quotes [#213685]({{kib-pull}}213685).
* Fixes a validation issue when a named parameter is used as a function [#213355]({{kib-pull}}213355).
* Fixes an issue with suggestions for the `WHERE` command in case of a multiline query [#213240]({{kib-pull}}213240).

**Elastic Observability solution**:
For the Elastic Observability 9.1.0 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.1.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Removes listing limit warning [#217945]({{kib-pull}}217945).
* Adds a setting to customize the link color of the top banner [#214241]({{kib-pull}}214241).
* Updates the wording used in **Sort by** menu options [#206464]({{kib-pull}}206464).
* Passes the correct namespace to `migrateInputDocument` [#222313]({{kib-pull}}222313).

**Machine Learning**:
* Fixes unknown fields not supported in Data Visualizer and Field Statistics [#223903]({{kib-pull}}223903).
* Fixes overflow of cards in the Machine Learning **Overview** page [#223431]({{kib-pull}}223431).
* Fixes an issue with the **Use full data** button that was causing the page to crash [#217291]({{kib-pull}}217291).
* Fixes permission to view ML nodes [#215503]({{kib-pull}}215503).
* Fixes chart in single metric anomaly detection wizard [#214837]({{kib-pull}}214837).
* Prevents multiple clicks in the **Delete Model** dialog [#211580]({{kib-pull}}211580).
* Fixes further deployment of models after a failed deployment [#211459]({{kib-pull}}211459).
* Allows hiding the **Load query** and **Save query** options in the query bar menu on AIOps pages [#210556]({{kib-pull}}210556).

**Management**:
* Fixes the search functionality for spaces created with an image as their avatar type [#220398]({{kib-pull}}220398).
* Fixes styling issues in the **Edit data view** flyout [#228078]({{kib-pull}}228078).

**Search**:
* Adjusts the `z-index` of the app menu header to not conflict with the Persistent Console [#224708]({{kib-pull}}224708).
* Fixes an issue preventing solution navigation submenu items from being displayed when the navigation is collapsed [#227705]({{kib-pull}}227705).

## 9.0.8 [kibana-9.0.8-release-notes]

:::{important}
The 9.0.8 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Fixes [kibana-9.0.8-fixes]

**Dashboards and Visualizations**:
* Fixes text kerning issues in PDF/PNG exports of dashboards and visualizations [#235516]({{kib-pull}}235516).
* Fixes an issue where the dashboard title would not get updated in the breadcrumb when edited from the list of dashboards [#236561]({{kib-pull}}236561).
* Fixes an issue with the Lens table's column sort order being different in the dashboard and the exported CSV [#236673]({{kib-pull}}236673).

**Data ingestion and Fleet**:
* Validates the Logstash pipeline ID at the {{kib}} API level [#236347]({{kib-pull}}236347).
* Adds a unique count to improve accuracy of the number of transforms on the integrations overview page [#236177]({{kib-pull}}236177).

**Discover**:
* Clears sort by `timestamp` when navigating from classic to ES|QL mode [#235338]({{kib-pull}}235338).

**Machine Learning**:
* Hides the show forecast checkbox when selecting a new job in the Single Metric Viewer [#236724]({{kib-pull}}236724).
* Improves trained model performance by adding filters to the request to fetch all index settings [#237072]({{kib-pull}}237072).
* Makes alerts visible in Anomaly Explorer to all Machine Learning-only users regardless of where they create rules [#236289]({{kib-pull}}236289).
* Fixes the **Job details** flyout on the **Analytics Map** page [#236131]({{kib-pull}}236131).
* Limits log rate analysis category requests to reduce `msearch` usage [#235611]({{kib-pull}}235611).
* Fixes rendering of the dashboard panel in PDF reporting for the Anomaly Swim Lane [#235475]({{kib-pull}}235475).

**Management**:
* Fixes handling of special characters when creating, editing, and cloning ingest pipelines [#233651]({{kib-pull}}233651).

**Stack Management**:
* Adds the ability to do partial matches and searches in the **API keys** section [#221959]({{kib-pull}}221959).


## 9.0.7 [kibana-9.0.7-release-notes]

### Fixes [kibana-9.0.7-fixes]

**Elastic Security solution**:
For the Elastic Security 9.0.7 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana security**:
* Fixes an issue causing the API Keys Management page to break when trying to load API keys with null names [#234083]({{kib-pull}}234083).

**Search solution**:
* Fixes the Docs Explorer paging information to correctly render bold text instead of escaped HTML [#234079]({{kib-pull}}234079).

## 9.0.6 [kibana-9.0.6-release-notes]

:::{important}
The 9.0.6 release contains fixes for potential security vulnerabilities. Check our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
:::

### Features and enhancements [kibana-9.0.6-features-enhancements]

**Dashboards and Visualizations**:
* Improves usability of dashboards when zooming up to 400% [#228978]({{kib-pull}}228978).

### Fixes [kibana-9.0.6-fixes]

**Kibana platform**:
* Fixes the breadcrumb to include a link to the home page when browsing pages from the **{{es}}** section of the navigation [#230270]({{kib-pull}}230270).
* Updates the built-in `reporting_user` role to leverage a new  `reporting_user` reserved privilege [#231533]({{kib-pull}}231533).

**Search**:
* Fixes an incorrect link in the **Build** breadcrumb when navigating to the **Connectors** and **{{es}} indices** pages [#232504]({{kib-pull}}232504).

## 9.0.5 [kibana-9.0.5-release-notes]

### Features and enhancements [kibana-9.0.5-features-enhancements]

**Dashboards and Visualizations**:
* Improves usability of dashboards when zooming up to 400% [#228978]({{kib-pull}}228978).

### Fixes [kibana-9.0.5-fixes]

**Dashboards and Visualizations**:
* Fixes an issue with the plus sign `+` not being properly encoded when it's part of a date math expression [#230469]({{kib-pull}}230469).
* Fixes an issue in Firefox preventing you from scrolling in the Lens editor flyout [#228625]({{kib-pull}}228625).
* Fixes an issue preventing you from saving linked TSVB visualizations when changing data views [#228685]({{kib-pull}}228685).
* Fixes a console error occurring when adding a Region map visualization to a dashboard [#228669]({{kib-pull}}228669).
* Fixes an issue with the dashboard toolbar header not correctly staying visible when opening the Dashboards app from some specific sections of the Classic navigation [#229621]({{kib-pull}}229621).
* Fixes an issue in reports where a PNG or PDF export would offset and clip part of the visualization in Lens [#228603]({{kib-pull}}228603).

**Data ingestion and Fleet**:
* Fixes an issue that could cause some SSL configurations set using the UI to be overridden [#230758]({{kib-pull}}230758).
* Fixes an issue where the SSL configuration isn't properly added to agent policies with pre-configured output types [#230211]({{kib-pull}}230211).
* Fixes agentless integrations using 'organization', 'division', or 'team' data fields being overwritten by package agentless metadata on the agent policy [#230479]({{kib-pull}}230479).
* Adds `azure-blob-storage` and `gcs` inputs to the AGENTLESS_DISABLED_INPUTS list [#229117]({{kib-pull}}229117).

**Discover**:
* Improves performance of breakdown field search [#229335]({{kib-pull}}229335).
* Enables the **Save query** button after making changes [#229053]({{kib-pull}}229053).
* Fixes the field being picked for fetching stats in the sidebar popover [#228969]({{kib-pull}}228969).
* Fixes an issue where some Discover **Copy to clipboard** actions only worked when accessing Kibana in a secure browser context [#229531]({{kib-pull}}229531).
* Fixes the handling of the **Body cell lines** display option in Discover when the default value is set to `-1` in Advanced Settings [#228697]({{kib-pull}}228697). 

**Elastic Observability solution**:
For the Elastic Observability 9.0.5 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.5 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes an issue with overlapping action icons in the **Data views** menu when on mobile [#229771]({{kib-pull}}229771).
* Fixes a display issue with counter indicators on toast messages [#229300]({{kib-pull}}229300).
* Fixes an issue leading to some features not being visible when updating a space solution view to Classic [#230385]({{kib-pull}}230385).
* Decreases the loading time drastically when loading Index Management component templates [#228709]({{kib-pull}}228709).

**Machine Learning**:
* Removes `removeIfExists` from the synchronization task scheduler [#228783]({{kib-pull}}228783).


## 9.0.4 [kibana-9.0.4-release-notes]

### Features and enhancements [kibana-9.0.4-features-enhancements]

**Data ingestion and Fleet**:
* Adds a tooltip to the **Last activity** column in Agent list UI [#224850]({{kib-pull}}224850).

**Machine Learning**:
* Improves error messages in the AI Connector creation UI and ensures they're surfaced in {{kib}} [#221859]({{kib-pull}}221859).


### Fixes [kibana-9.0.4-fixes]

**Dashboards and Visualizations**:
* Fixes an issue with dashboard sharing links where copied links were not shortened and some users were unable to copy links in new spaces [#227625]({{kib-pull}}227625).
* Stops dashboards from recommending adhoc data views [#225705]({{kib-pull}}225705).
* Prevents dashboards from initiating duplicate requests when making a selection on a control [#224761]({{kib-pull}}224761).

**Data ingestion and Fleet**:
* Fixes an issue that causes the CSV export to fail in Agent list [#225050]({{kib-pull}}225050).
* Replaces call to registry when deleting {{kib}} assets for custom packages [#224886]({{kib-pull}}224886).
* Fixes an issue where the background task was not deleting some unenrolled {{agents}} [#224808]({{kib-pull}}224808).
* Fixes bulk actions incorrectly selecting {{agents}} with the namespaces filter [#224036]({{kib-pull}}224036).

**Discover**:
* Makes expiration badges singular and plural [#227035]({{kib-pull}}227035).

**Elastic Observability solution**:
For the Elastic Observability 9.0.4 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.4 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Hides the header and side navigation when printing or exporting a dashboard with **Print layout** selected [#227095]({{kib-pull}}227095).

**Search**:
* Fixes handling of context limit errors in Playground when using the Elastic Managed LLM  [#225360]({{kib-pull}}225360).
* Adjusts `z-index` of the header menu to avoid conflicting with Console [#224708]({{kib-pull}}224708).

## 9.0.3 [kibana-9.0.3-release-notes]

:::{important}
The 9.0.3 release contains fixes for potential security vulnerabilities. Check our [security advisory for more details](https://discuss.elastic.co/c/announcements/security-announcements/31).
:::

### Features and enhancements [kibana-9.0.3-features-enhancements]

**Elastic Observability solution**:
For the Elastic Observability 9.0.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.0.3-fixes]

**Alerting**:
* Fixes an issue that caused {{kib}} to repeatedly restart when `xpack.alerting.cancelAlertsOnRuleTimeout` was set to `false` in the `kibana.yml` file [#222263]({{kib-pull}}222263).
* Resolves multiple issues in the Watcher UI that were introduced in 8.18.0, 8.18.1, 9.0.0, and 9.1.0. This includes the table not displaying more than 10 watches, an error banner appearing unexpectedly in certain scenarios, and the search bar functionality not working as expected [#223898]({{kib-pull}}223898).
* Fixes an issue that caused errors when rules ran during an active maintenance window that had filters and a matching rule category [#221702]({{kib-pull}}221702).

**Dashboards and Visualizations**:
* Fixes an issue that prevented navigating through pages when inspecting a chart's data  [#217937]({{kib-pull}}217937).

**Discover**:
* In version 9.0.0, we changed the way time ranges are handled for Discover ES|QL CSV exports ([#216792]({{kib-pull}}216792)). We realized that this change caused an issue with CSV Post URLs now using an absolute time range instead of a relative one, leading to duplicate reports being generated. We've reverted this change while we investigate different solutions [#223249]({{kib-pull}}223249).
* The request URL now appears correctly again when inspecting an ES|QL request [#221816]({{kib-pull}}221816).

**Elastic Observability solution**:
For the Elastic Observability 9.0.3 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.3 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Machine Learning**:
* Ensures the {{bedrock}} connector respects the action proxy configuration [#224130]({{kib-pull}}224130).
* Ensures the OpenAI connector respects the action proxy configuration for all sub-actions [#219617]({{kib-pull}}219617).
* Allows you to add additional fields even if your ingest pipeline is empty when uploading a file [#222775]({{kib-pull}}222775).

## 9.0.2 [kibana-9.0.2-release-notes]

### Enhancements [kibana-9.0.2-features-enhancements]
**Elastic Observability solution**:
For the Elastic Observability 9.0.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).


### Fixes [kibana-9.0.2-fixes]
**Alerting**:
* Fixes ignored dynamic templates [#219875](https://github.com/elastic/kibana/pull/219875).
* Fixes an issue where notifications would not trigger after the expiration of maintenance windows on active alerts [#219797](https://github.com/elastic/kibana/pull/219797).

**Dashboards**:
* When adding a panel using **Add from library**, the interface now shows a success message and scrolls the dashboard to the added panel [#220122](https://github.com/elastic/kibana/pull/220122).

**Elastic Observability solution**:
For the Elastic Observability 9.0.2 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.2 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).



## 9.0.1 [kibana-9.0.1-release-notes]

::::{important}
The 9.0.1 release contains fixes for potential security vulnerabilities. See our [security advisory](https://discuss.elastic.co/c/announcements/security-announcements/31) for more details.
::::

### Enhancements [kibana-9.0.1-features-enhancements]
**Data ingestion and Fleet**:
* Reuses shared integration policies when duplicating agent policies [#217872](https://github.com/elastic/kibana/pull/217872).

**Elastic Security solution**:
For the Elastic Security 9.0.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).


### Fixes [kibana-9.0.1-fixes]
**Dashboards & Visualizations**:
* When exploring a dashboard, the request inspector now shows the correct request and response in any successful scenario [#216519](https://github.com/elastic/kibana/pull/216519).
* Correctly synchronize the dashboard ES|QL query and filters with the corresponding visualization query in **Lens** [#218997](https://github.com/elastic/kibana/pull/218997).
* Fixes an issue where keywords could be incorrectly formatted in a metric visualization [#218233](https://github.com/elastic/kibana/pull/218233).

**Discover**:
* Fixes incorrect behavior for requests on fields where the *Allow hidden and system indices* (`allow_hidden`) option of the data view could be ignored [#217628](https://github.com/elastic/kibana/pull/217628).

**Elastic Observability solution**:
For the Elastic Observability 9.0.1 release information, refer to [Elastic Observability Solution Release Notes](docs-content://release-notes/elastic-observability/index.md).

**Elastic Security solution**:
For the Elastic Security 9.0.1 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana platform**:
* Fixes broken icons in integrations coming from the Home plugin [#219206](https://github.com/elastic/kibana/pull/219206).
* Fixes placeholder disappearing when a value is set in the Monaco code editor [#217828](https://github.com/elastic/kibana/pull/217828).

**Machine Learning**:
* Fixes an issue that could cause a page loading error to show when changing between Inference endpoints services [#219020](https://github.com/elastic/kibana/pull/219020).
* Fixes missing field names in the step details of the anomaly detection job wizards [#218570](https://github.com/elastic/kibana/pull/218570).



## 9.0.0 [kibana-900-release-notes]

If you're upgrading to version 9.0.0, you first need to upgrade to version 8.18. We recommend checking the [8.18 release notes](https://www.elastic.co/guide/en/kibana/8.18/release-notes-8.18.0.html).

### Features and enhancements [kibana-900-features-enhancements]

**Theme**:

{{kib}} 9.0 introduces a more modern and refined look and feel. This new theme brings a vibrant color palette, improved dark mode support (including honoring your system preferences), and more that will bring your data in Kibana to life.

**Data ingestion and Fleet**:
* New setting allowing automatic deletion of unenrolled agents in Fleet settings [#195544]({{kib-pull}}195544).
* Improves filtering and visibility of `Uninstalled` and `Orphaned` agents in Fleet, by differentiating them from `Offline` agents [#205815]({{kib-pull}}205815).
* Introduces air-gapped configuration for bundled packages [#202435]({{kib-pull}}202435).
* Updates removed parameters of the Fleet -> Logstash output configurations [#210115]({{kib-pull}}210115).
* Updates max supported package version  [#196675]({{kib-pull}}196675).

**Elastic Observability solution**:
* Alerting rules:
  * Adds the reason message to the rules recovery context [#211411]({{kib-pull}}211411).
* SLOs:
  * Splits Up SLO Details from Overview. Static data that describes the SLO definition has been moved to a separate tab, making charts and valuable information about SLIs faster to access. [#212826]({{kib-pull}}212826).
  * SpaceId can now be referenced in document-based access filters for roles to restrict a user's access to SLI data for spaces where they do not have access [#214278]({{kib-pull}}214278).
  * Adds a link to the location badge on synthetics SLOs that sends to the Monitors page with a filter applied that matches the location of the origin SLO [#210695]({{kib-pull}}210695).
* Synthetics:
  * Ensures 404 is returned only if `screenshot_ref` is truly not present [#215241]({{kib-pull}}215241).

**Elastic Security solution**:
For the Elastic Security 9.0.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Kibana security**:
* Updates `js-yaml` to `4.1.0` [#190678]({{kib-pull}}190678).

**Machine Learning**:
* Removes use of `ignore_throttled` [#199107]({{kib-pull}}199107).

**Platform**:
* Adds warning header to deprecated API endpoints [#205926]({{kib-pull}}205926).
* Sets HTTP2 as default if SSL is enabled and adds deprecation log if SSL is not enabled or protocol is set to HTTP1 [#204384]({{kib-pull}}204384).


### Fixes [kibana-900-fixes]

**Dashboards & Visualizations**:
* Fixes an issue in Lens where colors behind text were not correctly assigned, such as in `Pie`, `Treemap` and `Mosaic` charts [#209632]({{kib-pull}}209632).
* Fixes an issue where changing the *Ignore timeout results* control setting wasn't taken into account [#208611]({{kib-pull}}208611).
* Force returns 0 on empty buckets on count if `null` flag is disabled [#207308]({{kib-pull}}207308).
* Fixes infinite loading time for some charts due to search context reload [#203150]({{kib-pull}}203150).

**Data ingestion and Fleet**:
* Fixes overlay for Integrations on mobile [#215312]({{kib-pull}}215312).
* Update minimum package spec version to 2.3 [#214600]({{kib-pull}}214600).
* Fixes a validation error happening on multi-text input fields [#205768]({{kib-pull}}205768).

**Elastic Observability solution**:
* Alerting rules:
  * Fixes chat on the Alerts page [#197126]({{kib-pull}}197126).
* Infrastructure inventory:
  * Fixes an error that could prevent the Observability Infrastructure inventory view from loading after an upgrade due to missing versioning on inventory_view_saved_object [#207007]({{kib-pull}}207007).
* SLOs:
  * Fixes an issue where clicking on the name badge for a synthetics monitor on an SLO details page would lead to a page that failed to load monitor details [#210695]({{kib-pull}}210695).
  * Allows use of wildcard filters in SLO queries when DSL filters are also used [#213119]({{kib-pull}}213119).
  * Ensures that when an SLO is created, its ID is correctly verified to be unique across all spaces [#214496]({{kib-pull}}214496).

**Elastic Security solution**:
For the Elastic Security 9.0.0 release information, refer to [Elastic Security Solution Release Notes](docs-content://release-notes/elastic-security/index.md).

**Platform**:

* Fixes several interface inconsistencies on the Space creation and settings pages [#197303]({{kib-pull}}197303).
