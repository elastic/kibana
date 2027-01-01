# Agent Builder - contributor guide

This document is intended for platform contributors to the Agent Builder framework,
explains the base concepts and how to register "platform" tools and agents.

(But please also check the [README.md](./README.md) too for more general information about Agent Builder)

## Difference between built-in tools and agents and their user-created counterparts

Platform and user-created tools and agents share the same concepts and API, but have some notable differences:

### read-only

Platform tools and agents are read-only, and cannot be modified or deleted by the user.

### space awareness

- User-created tools are **space-aware** (accessible exclusively from the space they were created in).
- Platform tools and agents are **space agnostic**: they are accessible from any space.
  - _(as long as the user has access to it and the feature is enabled for that space)_

### id namespacing

- User-created tools and agents are free to use any id they want, as long as they are unique and not inside platform reserved namespaces.
- Platform tools and agents should be namespaced, using reserved namespaces (e.g. `platform.core.*`)
- This is meant both for categorization, and to avoid id collisions (e.g. we introduce in a later version a tool with the same id as a tool a user created)

### built-in tool type

Platform tools can use the internal `builtin` tool type, allowing them to register tools executing arbitrary code from
the Kibana server, where user-created tools can only use the other (serializable) tool types.

## Registering Built-in tools

### Registering the tool

Registering tools can be done using the `tools.register` API of the `agentBuilder` plugin's setup contract.

```ts
class MyPlugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.tools.register(myToolDefinition);
  }
}
```

### Adding the tool to the allow list

To allow the agent builder owners to control which tools are added to our framework, we are maintaining a hardcoded
list of all internally registered tools. The intention is simply to trigger a code review from the team when
tools are added, so that we can review it.

To add a tool to the allow list, simply add the tool's id to the `AGENT_BUILDER_BUILTIN_TOOLS` array,
in `x-pack/platform/packages/shared/agent-builder/agent-builder-server/allow_lists.ts`

(Kibana will fail to start otherwise, with an explicit error message explaining what to do)

### Making sure the tool's namespace is registered as being internal

Platform tools should all be namespaced under protected namespaces, to avoid id collisions with user-created tools.
When introducing a new protected namespace (e.g. when adding a new category of tools), it must be added
to the `protectedNamespaces` array in `x-pack/platform/packages/shared/agent-builder/agent-builder-common/base/namespaces.ts`

### Built-in tool examples

#### Basic example

A simple example, with a tool just doing some math:

```ts
agentBuilder.tools.register({
  id: 'platform.examples.add_42',
  type: ToolType.builtin,
  description: 'Returns the sum of the input number and 42.',
  tags: ['example'],
  schema: z.object({
    someNumber: z.number().describe('The number to add 42 to.'),
  }),
  handler: async ({ someNumber }) => {
    return {
      results: [
        {
          type: ToolResultType.other,
          data: { value: 42 + someNumber },
        },
      ],
    };
  },
});
```

#### using scoped services

To let tools use services scoped to the current user during execution, we expose a set of services
from the `context` object, exposed as the second parameter of the tool's handler.

This context exposes, in addition to the `request` object, a panel of pre-scoped services such as:

- scoped ES client
- model provider (exposing a scoped inference client)
- scoped logger

```ts
agentBuilder.tools.register({
  id: 'platform.examples.scoped_services',
  type: ToolType.builtin,
  description: 'Some example',
  tags: ['example'],
  schema: z.object({
    indexPattern: z.string().describe('Index pattern to filter on'),
  }),
  handler: async ({ indexPattern }, { request, modelProvider, esClient }) => {
    const indices = await esClient.asCurrentUser.cat.indices({ index: indexPattern });

    const model = await modelProvider.getDefaultModel();
    const response = await model.inferenceClient.chatComplete(somethingWith(indices));

    const myCustomScopedService = await getMyCustomScopedService(request);
    myCustomScopedService.doSomething(response);

    return {
      results: [{ type: ToolResultType.other, data: response }],
    };
  },
});
```

Refer to `ToolHandlerContext` in `x-pack/platform/packages/shared/agent-builder/agent-builder-server/tools/handler.ts` to
have access to the full list of services available from the handler context.

#### reporting tool progress

Agentic tool execution (performing LLM calls) can take some time.

To allow the user to know what the tool is currently doing, we expose a progress reporting API accessible via
the `events` service from the handler context, which can be used to report progress updates of the tool.

Those progress updates will be displayed in the UI (inside the thinking panel), improving the user experience by being transparent
regarding what is happening under the hood.

```ts
agentBuilder.tools.register({
  id: 'platform.examples.progress_report',
  type: ToolType.builtin,
  description: 'Some example',
  tags: ['example'],
  schema: z.object({}),
  handler: async ({}, { events }) => {
    events.reportProgress('Doing something');
    const response = doSomething();

    events.reportProgress('Doing something else');
    return doSomethingElse(response);

    return {
      results: [{ type: ToolResultType.other, data: response }],
    };
  },
});
```

#### Tool result types

Return a `results` array of `{ type, data }` objects. The runner assigns each result a
`tool_result_id` if you omit it. Choose the type based on what the tool returns:

- For structured data without a specialized type, use `createOtherResult(data)`.
  When it is the only result, the model sees just `data` as JSON.
- For plain text such as a file or Markdown document, use `createTextResult(content)`.
  When it is the only result, the model sees the text without JSON quoting or escaping.
  The structured result still has `data: { content }`.
- Use a specialized type when the framework needs to interpret the result, e.g. `error`
  for a failure or `esql_results` for data that can be visualized.

Both helpers are exported from `@kbn/agent-builder-server`. For specialized results, empty
arrays and calls with multiple results, the model receives the full `{ results: [...] }`
envelope. This formatting only affects model input, not the structured results in the API
or conversation. In `/tool_calls`, each stored `text` result is a plain `.txt` file and
other results are `.json` files. See `meta.json` for the file names, types and IDs.

```ts
agentBuilder.tools.register({
  id: 'platform.examples.result_types',
  type: ToolType.builtin,
  description: 'Some example',
  tags: ['example'],
  schema: z.object({
    indexPattern: z.string().describe('Index pattern to filter on'),
  }),
  handler: async ({ indexPattern }, { events, esClient }) => {
    const esqlQuery = await generateSomeQuery(indexPattern);
    const data = await executeEsql(esqlQuery, esClient);

    return {
      results: [
        { type: ToolResultType.query, data: { esql: esqlQuery } },
        { type: ToolResultType.esqlResults, data },
      ],
    };
  },
});
```

See the `ToolResultType` and corresponding types in `x-pack/platform/packages/shared/agent-builder/agent-builder-common/tools/tool_result.ts`

### Registering other types of tools

Platform contributors aren't stuck to using the `builtin` tool type. They are free to leverage the other
existing tool types, and create static instances of them.

E.g. registering a built-in `index_search` tool:

```ts
agentBuilderSetup.tools.register({
  id: 'platform.core.some_knowledge_base',
  type: ToolType.index_search,
  description: 'Use this tool to retrieve documentation from our knowledge base',
  configuration: {
    pattern: '.my_knowledge_base',
  },
});
```

### Marking a tool as experimental

Individual built-in tools (and other static tool registrations) can be flagged as experimental by setting `experimental: true` on the registration.
Experimental tools are only visible and usable when the `agentBuilder:experimentalFeatures` uiSetting is enabled.

**Example:**

```ts
agentBuilder.tools.register({
  id: 'platform.experimental.my-tool',
  type: ToolType.builtin,
  description: 'An experimental tool only visible when experimental features are on',
  tags: [],
  schema: z.object({}),
  experimental: true,
  handler: async () => ({ results: [] }),
});
```

## Registering built-in agents

### Registering the agent

```ts
class MyPlugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.agents.register(myAgentDefinition);
  }
}
```

### Adding the agent to the allow list

Similar to tools, we keep an hardcoded list of registered agents to trigger a code review from the team when
agents are added.

To add a tool to the allow list, simply add the tool's id to the `AGENT_BUILDER_BUILTIN_AGENTS` array,
in `x-pack/platform/packages/shared/agent-builder/agent-builder-server/allow_lists.ts`

(Kibana will fail to start otherwise, with an explicit error message explaining what to do)

### Making sure the agent's namespace is registered as being internal

Platform agents should all be namespaced under protected namespaces, to avoid id collisions with user-created agents.
When introducing a new protected namespace (e.g. when adding a new category of agents), it must be added
to the `protectedNamespaces` array in `x-pack/platform/packages/shared/agent-builder/agent-builder-common/base/namespaces.ts`

### Basic example

How registering a basic agent looks like:

```ts
agentBuilder.agents.register({
  id: 'platform.core.dashboard',
  name: 'Dashboard agent',
  description: 'Agent specialized in dashboard related tasks',
  avatar_icon: 'dashboardApp',
  configuration: {
    instructions: 'You are a dashboard specialist [...]',
    tools: [
      {
        tool_ids: [
          'platform.dashboard.create_dashboard',
          'platform.dashboard.edit_dashboard',
          '[...]',
        ],
      },
    ],
  },
});
```

Refer to [`AgentConfiguration`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-common/agents/definition.ts)
for the full list of available configuration options.

### Choosing the agent's model

By default, agents run on the model selected by the user in the Chat UI, or on the first model of the
Agent Builder inference feature. A built-in agent can instead run on a model of its own, by declaring an
inference feature in its configuration.

First, register a `chat_completion` inference feature with the `searchInferenceEndpoints` plugin, during setup.
Admins can then pick the models of that feature from the model settings page, and `recommendedEndpoints`
is used until they do:

```ts
const result = searchInferenceEndpoints.features.register({
  featureId: 'my_solution_agent',
  parentFeatureId: 'my_solution', // optional, groups the feature under a parent in the UI
  featureName: 'My solution agent',
  featureDescription: 'Models used by the My solution agent',
  taskType: 'chat_completion',
  recommendedEndpoints: ['.anthropic-claude-5-sonnet-chat_completion'],
});
if (!result.ok) {
  logger.warn(`Failed to register the inference feature: ${result.error}`);
}
```

Then reference the feature from the agent's configuration:

```ts
agentBuilder.agents.register({
  id: 'platform.my_solution.agent',
  name: 'My solution agent',
  description: 'Agent specialized in my solution',
  configuration: {
    instructions: 'You are a specialist [...]',
    tools: [{ tool_ids: ['[...]'] }],
    inference_feature_id: 'my_solution_agent',
  },
});
```

`inference_feature_id` is only supported for built-in agents, and cannot be set by agent types.

### Turning off built-in agent features (`capabilities`)

Every agent gets some built-in Agent Builder features, such as the generic attachment tools. An agent that has no use for one can turn it off with `capabilities`:

- **Who can set it:** agent types and built-in agents. Unlike `inference_feature_id`, it also works from an agent type's base configuration. It cannot be set through the HTTP API, the agent form, `configuration_overrides` or the `ai.agent` workflow step.
- **Defaults:** a missing `capabilities`, a missing key or a missing `enabled` all mean on. Only `enabled: false` turns a feature off.
- **Merge:** when both an agent type and its agent set `capabilities`, they are merged per key, and the agent's value wins.

For example, an agent type whose agents do not need the generic attachment tools:

```ts
agentBuilder.agents.registerType({
  id: 'my_solution.background',
  name: 'My background agent',
  description: 'Runs from workflows; never reads attachments',
  baseConfiguration: {
    tools: [{ tool_ids: ['[...]'] }],
    capabilities: { attachment_tools: { enabled: false } },
  },
});
```

#### `attachment_tools`

With `attachment_tools: { enabled: false }`, the agent gets none of the five generic attachment tools (`attachments.read`, `attachments.add`, `attachments.update`, `attachments.list` and `attachments.diff`). The ATTACHMENTS section of its system prompt is replaced by a one-line notice that it cannot read attachment content, and it is not taught inline attachment rendering. This saves about 2K input tokens per model call in a default Kibana, and more when more attachment types are registered, because `attachments.add` lists every registered type.

What the agent loses:

- **Attachment content:** it cannot read any attachment's content. That includes pasted images, content sent with a message, items from `#` references and the automatic page context. It sees each attachment's notice (id, type, version) and says it cannot open the attachment when asked.
- **Type descriptions:** some attachment types' descriptions still tell the agent to read the attachment. The notice tells it that it cannot.
- **Skills:** skills that use the attachment tools, such as proposal management, do not work.
- **Rendering:** it is not taught to render attachments inline in its replies.
- **Follow-ups in the UI:** a follow-up typed into a conversation of such an agent in the Agent Builder UI runs that agent, with the same limits.

What keeps working:

- **Attachments themselves:** attachments can still be added through the API, workflow steps, the attachment client and the agent's own tools.
- **Type and bound tools:** tools that an attachment type declares, and tools tied to one attachment, are still added.

#### `bash_tool`

With `bash_tool: { enabled: false }`, the agent does not get the virtual filesystem `bash` tool, and its system prompt no longer lists it in the FILESYSTEM section or tells it to write render payloads with it (renderers are left out of the CUSTOM RENDERING section). Use it for an agent that works on files through its own tools, because the `bash` tool's `/workspace` is the Agent Builder virtual filesystem, not whatever filesystem those tools edit. `read_file` and `list_files` stay on. The capability only matters when the `bash` experimental feature is on, since the tool does not exist otherwise.

#### Adding a new key

Add a field to `AgentCapabilities` (`@kbn/agent-builder-common`) and to `ResolvedCapabilities` (`run_agent/types.ts`), set its default in `resolveConfiguration` (`run_agent/utils/configuration.ts`), gate the feature on the resolved value, and add tests. A feature that should start off for everyone does not belong here.

## Registering attachment types

Attachments are used to provide additional context when conversing with an agent.

It is possible to register custom attachment types, to have control over how the data is exposed to the agent,
and how it is rendered in the UI.

### Server-side registration

You can register an attachment type by using the `attachments.registerType` API of the `agentBuilder` plugin's setup contract.

```ts
class MyPlugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.attachments.registerType(myAttachmentDefinition);
  }
}
```

Attachments are created in two ways; both use the same [`AttachmentTypeDefinition`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-server/attachments/type_definition.ts) (there is no separate `inline` / `reference` discriminator on the definition):

- **By-value:** the client sends `data`. The server runs `validate` and stores that payload. `origin` stays unset unless you later call `updateOrigin` (see below).
- **By-reference:** the client sends an **`origin` string** (for example a saved object ID). If the type implements the optional **`resolve`** hook, the framework calls it once at add time, persists the returned content as `data`, and records `origin` plus `origin_snapshot_at`. Optional **`isStale`** detects when the live source changed so the UI can offer a resync. See [By-reference attachments with `resolve`](#by-reference-attachments-with-resolve) and [Detecting stale attachments with `isStale`](#detecting-stale-attachments-with-isstale).

**Example of attachment type definition (by-value only, no `resolve`):**

```ts
const textDataSchema = z.object({
  content: z.string(),
});

const textAttachmentType: AttachmentTypeDefinition = {
  // unique id of the attachment type
  id: AttachmentType.text,
  // validate and parse the input when received from the client
  validate: (input) => {
    const parseResult = textDataSchema.safeParse(input);
    if (parseResult.success) {
      return { valid: true, data: parseResult.data };
    } else {
      return { valid: false, error: parseResult.error.message };
    }
  },
  // format the data to be exposed to the LLM
  format: (attachment) => {
    return { type: 'text', value: attachment.data.content };
  },
};
```

Refer to [`AttachmentTypeDefinition`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-server/attachments/type_definition.ts)
for the full list of available configuration options.

#### Adding the attachment type to the allow list

Similar to tools and agents, we keep a hardcoded list of registered attachment types to trigger a code review from the team when
attachment types are added.

To add an attachment type to the allow list, simply add the attachment type's id to the `AGENT_BUILDER_BUILTIN_ATTACHMENTS` array,
in `x-pack/platform/packages/shared/agent-builder/agent-builder-server/allow_lists.ts`

(Kibana will fail to start otherwise, with an explicit error message explaining what to do)

#### Tools exposed by attachments

An attachment type can give the agent tools in two ways:

- **Type tools:** `getTools`, on the type definition, lists the ids of tools from the tool registry that go
  with the type (for example a tool searching alerts, for an alert attachment). They are available while at
  least one attachment of the type is active.
- **Bound tools:** `getBoundedTools`, on the object returned by `format`, defines tools tied to one attachment
  (for example a tool fetching the details of the attached host). They are available while that attachment is
  active, at its current version.

Both are [dynamic tools](#tools-exposed-by-skills-and-attachments): their definitions are rendered after the
attachment event that makes them available, and the agent calls them through `execute_dynamic_tool`.
Adding an attachment therefore never changes the agent's native tool list.

- The definitions of bound tools are rendered from the attachment version the event announces, so keep each
  tool's description and schema a function of that version's data: anything else (time, live lookups) would
  change an already-rendered block and invalidate the prompt cache.
- The definitions of type tools are rendered once, after the first attachment event of the type, however many
  attachments of the type follow.
- A type tool the agent already has in its native tool list (selected in its configuration, for example
  `execute_esql` for the default agent) stays a native tool: it is not described again and the agent keeps
  calling it directly.
- A tool added or changed during a run (for example by `attachments.add`) is callable from the next model call.
  Deleting an attachment, or updating it to a version that binds fewer tools, makes the dropped tools
  uncallable from the next model call. Type tools are dropped with the last active attachment of the type.
- Bound tool ids are not scoped to the attachment: when two active attachments bind the same tool id, the
  last one wins, and a bound tool wins over a type tool with the same id. Both cases log a warning naming
  the tool id.

#### `getAgentDescription` — describing inline rendering to the agent

When your attachment type supports inline rendering, `getAgentDescription` should tell
the agent **what** it looks like when rendered inline. This description is injected into the
`ATTACHMENT TYPES` prompt block whenever an attachment of your type is present in the
conversation.

Keep the description focused on the **user-visible outcome** of rendering — not on when or why:

```ts
const myAttachmentType: AttachmentTypeDefinition = {
  id: 'image',
  validate: ...,
  format: ...,
  getAgentDescription: () =>
    'Represents an image attachment. Rendering this attachment inline displays the image inside the conversation UI.',
};
```

Do **not** include guidance on *when* to render inline — that is the responsibility of the
skill that owns the relevant task. See [Inline rendering guidance in skills](#inline-rendering-guidance-in-skills).

#### `toSurfaceComposition` — rendering outside Kibana

Response messages of rounds from external systems, such as Slack, are rendered in code from the message: its markdown, plus a node for each `<render_attachment>` tag. An attachment renders there only if its type defines `toSurfaceComposition`, which maps one attachment version to a surface composition: an [Isomer](https://github.com/elastic/isomer) composition built from the primitives of `@kbn/isomer-components` (`ComponentsNode`), rendered by the `isomer` plugin's runtime to every surface. Without it, the attachment is left out there.

It gets the attachment at the rendered version and `{ request, spaceId }`, and may be async.

```ts
const myAttachmentType: AttachmentTypeDefinition<'my_type', MyData> = {
  id: 'my_type',
  validate: ...,
  format: ...,
  toSurfaceComposition: ({ data, origin }) => ({
    type: 'view',
    title: data.name,
    subtitle: data.kind,
    body: [
      { type: 'markdown', text: data.summary },
      { type: 'fields', items: [{ label: 'Status', value: data.status }] },
      ...(origin
        ? [{ type: 'link', label: 'Open in Kibana', app: 'my_app', path: `/items/${origin}` }]
        : []),
    ],
  }),
};
```

- **Heading.** `title` becomes a `header` and `subtitle` a `context` line, above the body.
- **Nodes.** `markdown` for prose (GitHub-flavored markdown is converted per surface), `fields` for labeled values, `code` for source shown as written, `table` for rows, `context`, `section`, `quote`, `divider`, `link` and `actions`. Each primitive's schema describes it.
- **Links back to Kibana.** Use an `actions` button, or a `link`, with an app route and a path, not a URL. Slack resolves it against the Kibana URL of the conversation's space, and leaves it out when there's none. A relative `/app/…` URL would lose the base path and the space.
- **Limits.** Each primitive has limits, such as 12,000 characters of `code` or 10 items in a `fields` node, and plain text can't be blank. A composition that fails validation, or a mapping that throws, leaves the whole attachment out.

See the `agentBuilderPlatform` types, such as `esql`, `skill` and `connector_setup`, for examples.

#### Real example: the built-in image attachment

Agent Builder already ships a built-in `image` attachment type, so agents can see images pasted into the chat input. It's a real, file-backed attachment type and a good reference to copy from — the placeholder above just reuses the same `id` to illustrate `getAgentDescription`. See `x-pack/platform/plugins/shared/agent_builder_platform/server/attachment_types/image.ts`.

It validates by looking up the file through a request-scoped Files client, which checks that the file exists in the user's space, and that the caller uploaded it. Any other caller gets the same "not found" error, so they can't tell that the file exists. An agent run only reloads input that was checked when it was sent, so it passes `inputAlreadyAuthorized` and the uploader check is skipped there. `format` downloads and base64-encodes the file lazily, only when the agent actually reads the attachment, so the bytes never end up in a tool result. The binary itself lives in the Files plugin under the `chat-attachment-images` file kind (registered in `agent_builder/server/plugin.ts` with only the `create` HTTP route, which also registers upload and requires `agentBuilder:read`); the attachment only carries a `file_id` pointer. There is no Files download route: the browser reads the file through `GET /internal/agent_builder/chat_files/{file_id}?conversation_id=`, which serves it to the uploader, or to a user who can open the conversation that holds the file. Limits — PNG/JPEG only, 3.5 MB max, 10 images per message — are defined in `agent-builder-common/attachments/attachment_types.ts`; the count limit is enforced client-side only.

### Browser-side registration

Register a UI definition for your attachment type using the `attachments.addAttachmentType` API from the `agentBuilder` plugin's start contract:

```ts
class MyPlugin {
  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    agentBuilder.attachments.addAttachmentType('my_type', myAttachmentDefinition);
  }
}
```

#### Complete example

```ts
import React from 'react';
import { i18n } from '@kbn/i18n';
import { EuiCodeBlock } from '@elastic/eui';
import {
  ActionButtonType,
  type AttachmentUIDefinition,
} from '@kbn/agent-builder-browser/attachments';
import type { Attachment } from '@kbn/agent-builder-common/attachments';

type MyAttachment = Attachment<'my_type'>;

export const myAttachmentDefinition: AttachmentUIDefinition<MyAttachment> = {
  getLabel: () => 'My attachment',
  getIcon: () => 'document',

  // Compact view rendered inline in the conversation
  renderInlineContent: ({ attachment, isSidebar }) => {
    if (isSidebar) {
      // For example: render a condensed view in the sidebar only
    }

    return (
      <EuiCodeBlock fontSize="s">{attachment.data.content}</EuiCodeBlock>
    );
  },

  // Optional: preferred width of the canvas flyout in full-screen context.
  // Accepts any valid CSS width value (e.g. '600px', '40vw').
  // Defaults to '50vw' when not specified and is capped at '50vw'. Has no effect
  // in sidebar context or on narrow viewports.
  canvasWidth: '600px',

  // Expanded view rendered in the canvas flyout
  renderCanvasContent: ({ attachment }) => (
    <EuiCodeBlock fontSize="m" lineNumbers isCopyable>
      {attachment.data.content}
    </EuiCodeBlock>
  ),

  // Customize buttons based on viewport context
  getActionButtons: ({ attachment, isCanvas, isSidebar, openCanvas, openSidebarConversation }) => {
    const buttons = [];

    if (isSidebar) {
      // add sidebar only buttons
    }

    if (isCanvas) {
      // add canvas only buttons
    }

    buttons.push({
      label: 'Copy',
      icon: 'copy',
      type: ActionButtonType.SECONDARY,
      handler: async () => navigator.clipboard.writeText(attachment.data.content),
    });

    // openCanvas is {undefined} when already in canvas mode
    if (openCanvas) {
      buttons.push({
        label: 'Open Canvas',
        icon: 'play',
        type: ActionButtonType.PRIMARY,
        handler: openCanvas,
      });
    }

    // Offer this only outside the sidebar, where the conversation is not already open
    if (openSidebarConversation && !isSidebar) {
      buttons.push({
        label: 'Continue in sidebar',
        icon: 'comment',
        type: ActionButtonType.SECONDARY,
        handler: openSidebarConversation,
      });
    }

    return buttons;
  },
};
```

#### Conversation details flyout

Register `renderConversationDetailsContent` to render your attachment in a conversation details tab:

```tsx
const myAttachmentDefinition: AttachmentUIDefinition<MyAttachment> = {
  getLabel: (attachment) => attachment.description ?? 'My attachment',
  renderConversationDetailsContent: ({ attachment }) => (
    <MyAttachmentDetails attachment={attachment} />
  ),
};

agentBuilder.attachments.addAttachmentType('my.attachment', myAttachmentDefinition);
```

The renderer receives `ConversationDetailsRenderProps<TAttachment>`, containing `attachment`.
The consuming tab selects which attachment version data to pass to the renderer; the registry
neither selects versions nor filters attachments. Consumers may render the current version or a historical version. This renderer is optional and independent of
inline and canvas rendering. Capture any plugin services your component needs at registration
and mount its providers explicitly, since the flyout can open outside the Agent Builder application.

#### Viewport

The `getActionButtons` params include flags to customize behavior per viewport:

- **`isSidebar`** - `true` when rendered in the sidebar (constrained width)
- **`isCanvas`** - `true` when rendered in the canvas flyout (expanded view)
- **`openCanvas`** - Callback to open canvas mode; `undefined` when already in canvas
- **`closeCanvas`** - Callback to dismiss the canvas; `undefined` when not in canvas
- **`openSidebarConversation`** - Callback to open the agent builder sidebar with the current conversation loaded

#### Canvas flyout width

By default the canvas flyout opens at `50vw` in full-screen context. You can override this per attachment type using the optional `canvasWidth` property on `AttachmentUIDefinition`:

```ts
export const myAttachmentDefinition: AttachmentUIDefinition<MyAttachment> = {
  // ...
  canvasWidth: '600px', // any valid CSS width value
};
```

- Accepts any valid CSS width string: `'600px'`, `'40vw'`, etc.
- Is capped at `50vw`. Users can resize the canvas between `300px` and `50vw`.
- Has no effect in sidebar context or on narrow viewports (below the `l` EUI breakpoint, ~992px). There the canvas opens as an overlay at `50vw`, or 90% of the space beside the sidebar when that is narrower, and cannot be resized.

#### Opening the sidebar from attachments

When an attachment is rendered inline in the full-screen Agent Builder experience, you can use `openSidebarConversation` to open the conversation in the sidebar on demand. This is useful when an action button navigates the user away from the full-screen experience (e.g., navigating to Discover or Dashboards). By calling `openSidebarConversation` after navigation, the user can continue the conversation in the sidebar while viewing the destination page.

```tsx
getActionButtons: ({ attachment, openSidebarConversation }) => {
  const buttons = [];

  buttons.push({
    label: 'Open in Discover',
    icon: 'discoverApp',
    type: ActionButtonType.PRIMARY,
    handler: async () => {
      // Navigate to Discover (this leaves the full-screen Agent Builder)
      await discoverLocator.navigate({ query: { esql: attachment.data.query } });
      // Open the sidebar so the conversation remains accessible
      openSidebarConversation?.();
    },
  });

  return buttons;
},
```

The callback handles setting the correct conversation context in localStorage before opening the sidebar, ensuring the sidebar loads the same conversation. It is `undefined` when already in the sidebar context.

#### Previewing outside the canvas

When the attachment is previewed outside the canvas, for example in the app the user is on, return `previewing` from `getPreviewState$`. The inline card then shows a "You're previewing this" badge instead of its action buttons.

```tsx
getPreviewState$: (attachment) =>
  previewedAttachment$.pipe(
    map((previewed) =>
      previewed?.id === attachment.id && previewed.version === attachment.versionData?.version
        ? 'previewing'
        : 'none'
    )
  ),
```

`getPreviewState$` emits:

- **`none`** - regular inline state
- **`preview_available`** - show "Preview Only" badge
- **`previewing`** - show "You're previewing this" badge and hide inline action buttons

#### Dynamic canvas buttons with registerActionButtons

For canvas content that needs to register buttons dynamically (e.g., a "Save" button that depends on runtime state like an API being available), use the `registerActionButtons` callback passed as the second argument to `renderCanvasContent`.

The `getActionButtons` function provides **static** buttons. The `registerActionButtons` callback allows canvas content to add **dynamic** buttons that are merged with the static ones.

The callbacks object also exposes `closeCanvas`, which allows canvas content to close the flyout from within attachment UI actions (for example after an "Edit in app" navigation).

```tsx
import React, { useEffect, useState } from 'react';
import {
  ActionButtonType,
  type ActionButton,
  type AttachmentRenderProps,
  type CanvasRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';

interface MyCanvasContentProps extends AttachmentRenderProps<MyAttachment> {
  callbacks: CanvasRenderCallbacks;
}

const MyCanvasContent: React.FC<MyCanvasContentProps> = ({
  attachment,
  callbacks: { registerActionButtons, updateOrigin, closeCanvas },
}) => {
  const [api, setApi] = useState<MyApi | undefined>();

  // Register buttons once the API is available
  useEffect(() => {
    if (!registerActionButtons || !api) {
      return;
    }

    registerActionButtons([
      {
        label: 'Save',
        icon: 'save',
        type: ActionButtonType.PRIMARY,
        handler: async () => {
          const savedObjectId = await api.save();
          // Link the attachment to the saved object
          await updateOrigin(savedObjectId);
        },
      },
    ]);
  }, [api, registerActionButtons, updateOrigin]);

  return (
    <MyEditor onApiReady={setApi} />
  );
};

// In the attachment definition:
export const myAttachmentDefinition: AttachmentUIDefinition<MyAttachment> = {
  // ...
  renderCanvasContent: (props, callbacks) => (
    <MyCanvasContent {...props} callbacks={callbacks} />
  ),
};
```

#### Closing the canvas from canvas content

Use `closeCanvas` when an action inside `renderCanvasContent` should dismiss the flyout.

```tsx
renderCanvasContent: (props, { closeCanvas }) => (
  <EuiButton
    onClick={async () => {
      await locator.navigate({ /* ... */ });
      closeCanvas();
    }}
  >
    Edit in app
  </EuiButton>
);
```

#### Linking by-value attachments to persistent storage with updateOrigin

The `updateOrigin` callback allows you to link a by-value attachment to its persistent storage location (e.g., a saved object) after it has been saved.

This callback is available in two places:
- **`getActionButtons` params** - for static action buttons defined at registration time
- **`renderCanvasContent` callbacks** - for dynamic buttons registered at runtime (see [Dynamic canvas buttons with registerActionButtons](#dynamic-canvas-buttons-with-registeractionbuttons) above)

**When to use `updateOrigin`:**

- When your attachment type supports a "Save" workflow where the user can persist a by-value attachment to external storage (e.g., saving a visualization to the library, saving a dashboard)
- After successfully saving the attachment to persistent storage, call `updateOrigin` to record the reference back to the attachment

**Why this matters:**

- Enables "Open in [App]" functionality by storing the saved object reference
- Allows the UI to show that an attachment is linked to a persistent resource
- Maintains the connection between the conversation attachment and its source

**Example: Save button that links to a saved object**

```tsx
getActionButtons: ({ attachment, updateOrigin, isCanvas }) => {
  const buttons = [];

  // Only show save button if not already linked to a saved object
  if (!attachment.origin && isCanvas) {
    buttons.push({
      label: 'Save to library',
      icon: 'save',
      type: ActionButtonType.PRIMARY,
      handler: async () => {
        // 1. Save to your persistent storage (e.g., saved objects)
        const savedObjectId = await myApi.saveToLibrary(attachment.data);

        // 2. Link the attachment to the saved object
        await updateOrigin(savedObjectId);
      },
    });
  }

  // Show "Open in App" if already linked (`origin` is a string, e.g. saved object id)
  if (attachment.origin) {
    buttons.push({
      label: 'Open in App',
      icon: 'external',
      type: ActionButtonType.SECONDARY,
      handler: () => {
        window.open(`/app/myApp/${attachment.origin}`, '_blank');
      },
    });
  }

  return buttons;
},
```

**`origin` is a string:**

On the wire and in `Attachment`, **`origin` is always a string** (for example a saved object ID). The same string is passed to your type’s **`resolve`** hook when the attachment is added or resynced. `updateOrigin` and `updateAttachmentOrigin` also take that string — not an object.

#### Updating origin from outside attachment context

If you need to update an attachment's origin from outside the `getActionButtons` context (e.g., from a different plugin or component that has the conversation and attachment IDs), you can use the `updateAttachmentOrigin` API from the `agentBuilder` plugin's start contract:

```ts
// In your plugin
class MyPlugin {
  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    // Update an attachment's origin directly
    await agentBuilder.updateAttachmentOrigin(conversationId, attachmentId, savedObjectId);
  }
}
```

This is useful when the save operation happens outside the attachment's UI, such as when a separate "Save to library" workflow completes asynchronously. It is your responsibility to pass the `conversationId` and `attachmentId` to your plugin when navigating away from the chat - how you do this is up to you (e.g., URL parameters, local storage, or other mechanisms).

#### By-reference attachments with `resolve`

The optional `resolve` hook in `AttachmentTypeDefinition` enables **by-reference attachment creation**: instead of providing inline `data`, the caller provides an `origin` string (e.g. a saved object ID), and the framework calls `resolve` once at add time to fetch and store the content.

```ts
const myAttachmentType: AttachmentTypeDefinition<'my_type', MyContent> = {
  id: 'my_type',
  validate: (input) => { /* ... */ },
  format: (attachment) => { /* ... */ },

  /**
   * Called once when an attachment is added with an `origin`.
   * Returns the current content for that origin, or undefined if not found.
   */
  resolve: async (origin, context) => {
    const savedObject = await context.savedObjectsClient?.get('my_type', origin);
    if (!savedObject) return undefined;
    return { content: savedObject.attributes.content };
  },
};
```

- `origin` — the reference string passed by the caller (typically a saved object ID)
- `context.savedObjectsClient` — scoped to the current user; use it to fetch saved objects
- `context.request` / `context.spaceId` — available for other service lookups
- Return `undefined` if the origin cannot be resolved (the add operation will fail with an error)
- **Only called once** at add time; the resolved content is stored as `data` in the attachment version, and an `origin_snapshot_at` timestamp is recorded

Refer to [`AttachmentTypeDefinition`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-server/attachments/type_definition.ts) for the full type signature.

#### Detecting stale attachments with `isStale`

When an attachment is linked to a persistent origin (e.g. a dashboard saved object), the underlying data can change after the attachment was created. The optional `isStale` hook lets your attachment type detect this so the UI can prompt the user to refresh.

```ts
const myAttachmentType: AttachmentTypeDefinition<'my_type', MyContent> = {
  id: 'my_type',
  validate: (input) => { /* ... */ },
  format: (attachment) => { /* ... */ },
  resolve: async (origin, context) => { /* ... */ },

  /**
   * Called to check whether the stored attachment data is behind the current state
   * of the referenced origin. Return true if the attachment is stale.
   *
   * Only invoked for attachments that have a populated `origin`.
   * No automatic fallback — staleness detection is opt-in per type.
   */
  isStale: async (attachment, context) => {
    const savedObject = await context.savedObjectsClient?.get('my_type', attachment.origin);
    if (!savedObject) return false;
    // Compare the saved object's last-modified time against when the attachment was snapshotted
    return (
      Boolean(savedObject.updated_at) &&
      Boolean(attachment.origin_snapshot_at) &&
      new Date(savedObject.updated_at) > new Date(attachment.origin_snapshot_at)
    );
  },
};
```

- `attachment.origin_snapshot_at` — ISO timestamp of when `resolve` last ran; use it to compare against the origin's current version
- `context` — same `AttachmentResolveContext` as `resolve` (includes `savedObjectsClient`, `request`, `spaceId`)
- Return `true` if the stored data is outdated; the framework will call `resolve` again to fetch fresh content and surface a resync prompt in the UI
- Staleness checking is **only triggered for attachments with a populated `origin`**; inline-only types that never set `origin` will never have `isStale` called

**How the resync flow works end-to-end:**

1. User focuses the conversation input → the UI calls `GET /{conversationId}/attachments/stale`
2. The server calls `isStale` for each active attachment that has an `origin`
3. For stale attachments, `resolve` is called again to fetch fresh content
4. The UI shows a panel listing stale attachments, letting the user add the refreshed version or dismiss

Refer to [`AttachmentStaleCheckResult`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-common/attachments/stale_check.ts) for the result types returned by the stale check API.
****
## Registering renderers

Renderers let the agent display rich, typed objects inline in a chat reply — dashboards, tables, or any
plugin-owned visualization. This is not generative UI: the agent produces a typed data payload, and a
predefined renderer registered by your plugin draws it. Attachments (above) are an *input-to-LLM*
abstraction; renderers are an *output* abstraction, and the two are independent.

**How it works end-to-end:**

1. When the bash tool is enabled (`agentBuilder:bashSupport` advanced setting) and at least one renderer
   is registered, the agent's prompt advertises every registered render type and its payload JSON schema.
2. The agent writes the payload to a file in its `/workspace` virtual filesystem using bash. The file
   content is the raw payload matching your schema (no wrapper). The recommended location is
   `/workspace/renders/{type}/{id}.json`, with a new file per create/edit so earlier replies keep their
   original render.
3. The agent emits a directive in its reply: `<render path="/workspace/renders/{type}/{id}.json" type="{type}" />`.
   The `type` attribute selects the renderer.
4. When the round completes, the browser fetches the file (via a conversation-scoped internal API),
   validates it against your renderer's `payloadSchema`, and mounts your `render` function. Any failure
   (missing file, invalid payload, unknown type) shows a structured error callout instead. Renders resolve
   on round completion and on reload — the workspace is only persisted at the end of a round, so a
   skeleton is shown while the round is streaming.

Renderer output is wrapped in an error boundary, so a throwing renderer degrades to an error callout
rather than taking down the chat.

### Server-side registration

Register the renderer type using the `renderers.register` API of the `agentBuilder` plugin's setup contract.
This is what advertises the type (and its payload schema) to the agent:

```ts
class MyPlugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.renderers.register(myRendererDefinition);
  }
}
```

```ts
import { z } from '@kbn/zod/v4';
import type { RendererTypeDefinition } from '@kbn/agent-builder-server/renderers';

// Define the payload schema once in your plugin's common/ folder and import it
// on both the server and browser sides, so what the agent is told to produce is
// exactly what the browser validates.
const tablePayloadSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
});

const tableRendererDefinition: RendererTypeDefinition = {
  // unique renderer type; correlates the server and browser registrations and the <render> directive
  type: 'table',
  // zod schema the payload is validated against before mounting
  payloadSchema: tablePayloadSchema,
  // optional description injected into the agent prompt alongside the schema
  getAgentDescription: () => 'Renders a dataset as an interactive table.',
};
```

### Browser-side registration

Register the matching UI definition using the `renderers.register` API of the `agentBuilder` plugin's
start contract. **A renderer type must be registered on both sides with the same `type`** — a
server-only registration means the agent is told it can render the type, but directives for it will
fail to resolve in the UI.

```ts
import React from 'react';
import { EuiBasicTable } from '@elastic/eui';
import type { RendererUIDefinition } from '@kbn/agent-builder-browser';

const tableRendererUIDefinition: RendererUIDefinition<typeof tablePayloadSchema> = {
  type: 'table',
  payloadSchema: tablePayloadSchema,
  // renders the validated payload inline in the conversation
  render: (payload) => (
    <EuiBasicTable
      columns={payload.columns.map((column) => ({ field: column, name: column }))}
      items={payload.rows}
    />
  ),
};

class MyPlugin {
  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    agentBuilder.renderers.register(tableRendererUIDefinition);
  }
}
```

`RendererUIDefinition` also accepts optional members reserved for the canvas (expanded flyout) surface:
`getHeader`, `getActionButtons`, `renderCanvas`, and `canvasWidth`. Refer to
[`RendererUIDefinition`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-browser/renderers/contract.ts)
and [`RendererTypeDefinition`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-server/renderers/type_definition.ts)
for the full contracts.

## Registering conversation template UI

Conversation templates give a conversation a type: a `template_id` plus typed `metadata` fields, validated server-side. The conversation template UI registry controls what renders in the conversation metadata flyout for a given template: your plugin registers reusable tabs, and per-template definitions that reference those tabs by id.

The model mirrors the attachment registry: Agent Builder owns the flyout shell, and your plugin owns the tab content. The registry is browser-only — nothing UI-related is persisted.

### Browser-side registration

Register tabs and template UI definitions using the `conversationTemplates` API of the `agentBuilder` plugin's start contract:

```ts
class MyPlugin {
  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    // Register a reusable tab
    agentBuilder.conversationTemplates.registerTab('security.entities', () => entitiesTabDefinition);

    // Assign a display name, icon, and tabs (in render order) to a template
    agentBuilder.conversationTemplates.registerTemplateUIDefinition('phishing', () => ({
      name: i18n.translate('xpack.securitySolution.conversationTemplates.phishingName', {
        defaultMessage: 'Phishing Investigation',
      }),
      icon: 'mail',
      tabs: ['security.entities', 'security.overview'],
    }));
  }
}
```

Tabs and templates register separately, so the same tab can be reused across templates. Agent Builder registers its built-in `timeline` tab through this same API (from the `agentBuilderPlatform` plugin).

### Complete example

```tsx
import React from 'react';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import type { ConversationTemplateTabDefinition, ConversationTemplateUIContext } from '@kbn/agent-builder-browser';

// Tab content must be self-contained: capture the services you need in a closure at
// registration and mount your own providers inside `content`. The flyout can render
// outside any KibanaContextProvider, so ambient context (useKibana() etc.) is not available OOTB.
const createOverviewTab = (
  core: CoreStart,
  { attachmentsService }: ConversationTemplateUIContext
): ConversationTemplateTabDefinition => ({
  label: i18n.translate('xpack.securitySolution.conversationTabs.overviewLabel', {
    defaultMessage: 'Overview',
  }),
  // Conversation data arrives at render time; the attachments service is captured at registration.
  content: ({ conversation }) => (
    <SecurityProviders core={core}>
      <OverviewView conversation={conversation} attachmentsService={attachmentsService} />
    </SecurityProviders>
  ),
});

class SecurityPlugin {
  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    agentBuilder.conversationTemplates.registerTab('security.overview', (context) => createOverviewTab(core, context));
    agentBuilder.conversationTemplates.registerTemplateUIDefinition('phishing', () => ({
      name: i18n.translate('xpack.securitySolution.conversationTemplates.phishingName', {
        defaultMessage: 'Phishing Investigation',
      }),
      icon: 'mail',
      tabs: ['security.overview'],
    }));
  }
}
```

The `content` component receives `conversation` as a prop and captures `attachmentsService`
from the registration context. This works in both the
live chat flyout and the snapshot opened with `agentBuilder.openConversationDetails({ conversationId })`. The snapshot loads the conversation
when opened; the live flyout follows conversation updates.

Inside your tab, select the attachments and versions to display, then look up their renderer.
This example uses `getLatestVersion` from `@kbn/agent-builder-common/attachments` to render the
current version; use `getVersion` when displaying a specific historical version:

```tsx
const latestVersion = getLatestVersion(versionedAttachment);
const definition = attachmentsService.getAttachmentUiDefinition(versionedAttachment.type);

return latestVersion && definition?.renderConversationDetailsContent
  ? definition.renderConversationDetailsContent({
      attachment: {
        id: versionedAttachment.id,
        type: versionedAttachment.type,
        description: versionedAttachment.description,
        origin: versionedAttachment.origin,
        data: latestVersion.data,
      },
    })
  : null;
```

### Shared registration context

Both `registerTab` and `registerTemplateUIDefinition` accept a callback that Agent Builder
invokes once with the same `ConversationTemplateUIContext`. This shared interface is the
extension point for additional capabilities. It exposes navigation methods and the public
`attachmentsService`; consumers only use the capabilities they need.
Callbacks that do not need any capabilities can ignore the argument.

```tsx
agentBuilder.conversationTemplates.registerTab('security.overview', (context) => ({
  label: overviewTabLabel,
  content: ({ conversation }) => (
    <OverviewTab
      conversation={conversation}
      attachmentsService={context.attachmentsService}
      onOpenSidebar={() => context.openSidebarConversation(conversation.id)}
      onOpenFullscreen={() => context.openFullscreenConversation({
        conversationId: conversation.id,
        agentId: conversation.agent_id,
      })}
    />
  ),
}));
```

The registry stores the returned definitions directly. Components capture capabilities at
registration; hosts only supply conversation data at render time. Attachment lookups remain
live, so types registered after the callback runs are also available. No context provider or component wrapper is required.

### Brief cards

A template UI definition can include an optional `briefCard` React component receiving
`{ conversation }`, where `conversation` is a list endpoint result without rounds.
Agent Builder calls the registration callback once with its navigation methods. The returned card can capture those methods when needed:

```tsx
agentBuilder.conversationTemplates.registerTemplateUIDefinition('phishing', (context) => ({
  name: phishingTemplateName,
  tabs: ['security.overview'],
  briefCard: ({ conversation }) => (
    <PhishingBriefCard
      conversation={conversation}
      onOpenSidebar={() => context.openSidebarConversation(conversation.id)}
      onOpenFullscreen={() => context.openFullscreenConversation({
        conversationId: conversation.id,
        agentId: conversation.agent_id,
      })}
    />
  ),
}));
```

Sidebar navigation accepts a conversation ID and delegates to the existing sidebar opening behavior.
Fullscreen navigation accepts `{ conversationId, agentId }`, closes the sidebar, and opens the
canonical conversation route in the Agent Builder app without fetching the conversation.
Callers should apply the same access checks as other programmatic chat entry points.
Consumers pass an inline registration callback; they do not construct the navigation methods.
Callbacks that do not need navigation can ignore the context argument.
Cards may use hooks and, like tabs, must supply any solution-specific providers they need.

The registry stores the returned definition directly. The host retrieves the original component
and supplies only the conversation; no context prop, wrapper, or provider is needed:

```tsx
const BriefCard = conversation.template_id
  ? conversationTemplates.getTemplateUIDefinition(conversation.template_id)?.briefCard
  : undefined;
return BriefCard ? (
  <BriefCard conversation={conversation} />
) : null;
```

The registry does not fetch card data or provide a default card when none is registered.

### Conversation details header and footer

Tabs and `useDetailsFlyout` (below) share `ConversationTemplateDetailsFlyoutRenderProps`. `isOpenedFromChat` is `true` in the live chat details flyout and `false` when opened through `openConversationDetails`. It is supplied at render time, not through registration context.

Agent Builder renders the conversation details flyout with `@kbn/flyout-template`. A template describes the flyout's header and footer as data, through `detailsFlyout.load`. `load` resolves to a module with:

- `useDetailsFlyout(props)`: a hook that returns a `ConversationTemplateDetailsFlyoutDescriptor`. Its `header` has a plain-text `title`, an optional `description`, an `isLoading` spinner named by `loadingLabel`, and lists of meta blocks, badges and info blocks. Its optional `footer` has a `primary` and a `secondary` action. The parts take `@kbn/flyout-template`'s props, so an info block value can be any React node, and the secondary action can take `variant: 'ai'`.
- `Provider` (optional): wraps the flyout, so `useDetailsFlyout` and the values it returns can use your plugin's own contexts, such as its Kibana services or query client. The flyout renders outside them.

`load` is called the first time a flyout for the template opens, and again on the next open after a load that failed. Until it resolves, the flyout shows a "Summary" header with a spinner, in the same flyout the loaded header replaces. Use a dynamic `import()` so the module stays out of your plugin's page-load bundle. Without `load`, the flyout is titled "Summary" and has no footer.

```tsx
agentBuilder.conversationTemplates.registerTemplateUIDefinition('investigation', (context) => ({
  name: investigationTemplateName,
  tabs: ['investigation.details'],
  detailsFlyout: {
    load: async () => {
      const { createInvestigationDetailsFlyout } = await import('./investigation_details_flyout');
      return createInvestigationDetailsFlyout(context);
    },
  },
}));

// investigation_details_flyout.tsx
export const createInvestigationDetailsFlyout = (context: ConversationTemplateUIContext) => ({
  Provider: InvestigationProviders,
  useDetailsFlyout: ({ conversation, isOpenedFromChat }) => ({
    header: {
      title: conversation.title,
      infoBlocks: [{ title: statusLabel, children: <StatusToggle conversation={conversation} /> }],
    },
    footer: isOpenedFromChat
      ? undefined
      : {
          secondary: {
            variant: 'ai',
            iconType: 'productAgent',
            label: openChatLabel,
            onClick: () => context.openSidebarConversation(conversation.id),
          },
        },
  }),
});
```

The header's zones, the tab bar and each tab carry fixed test subjects, the same in both hosts: `agentBuilderConversationDetailsFlyoutHeader`, `…Body`, `…Footer`, `…Tabs` and `agentBuilderConversationDetailsFlyoutTab-<tabId>`.

### Conversation details flyout width

Every conversation details flyout — the in-chat one and the ones opened with
`openConversationDetails` — is resizable and uses the same width rules, so it opens at the same
width in every consuming app:

- Default width 480px, minimum 400px, maximum 640px.
- When the user drags the flyout, that width is remembered (in `localStorage`) and used on the next open, wherever the flyout is opened from.

The width is not configurable per template or per caller: all surfaces share one setting.

### Conversation details menu actions

Menu actions are icon buttons rendered in the flyout menu bar before the close button. Each entry
is an `EuiFlyoutMenuAction` (`iconType`, `aria-label`, and `onClick` or `href`, plus optional
`toolTipContent`, `isDisabled` and `isLoading`). Each flyout takes them from a different place:

- The in-chat flyout (opened from the chat's "Chat info" button) uses the template's
  `detailsFlyout.trailingActions`, re-evaluated when the conversation updates.
- Flyouts opened with `openConversationDetails` use only its `trailingActions` option, fixed when
  the flyout opens. They don't read the template's `trailingActions`, because the template isn't
  known until the conversation has loaded.

Define the actions once and pass the same function to both:

```tsx
const getTrailingActions = (conversationId: string): EuiFlyoutMenuAction[] => [
  {
    iconType: 'link',
    'aria-label': copyLinkLabel,
    toolTipContent: copyLinkLabel,
    onClick: () => copyToClipboard(getShareUrl(conversationId)),
  },
];

agentBuilder.conversationTemplates.registerTemplateUIDefinition('investigation', () => ({
  name: investigationTemplateName,
  tabs: ['investigation.details'],
  detailsFlyout: {
    trailingActions: ({ conversation }) => getTrailingActions(conversation.id),
  },
}));

agentBuilder.openConversationDetails({
  conversationId,
  trailingActions: getTrailingActions(conversationId),
});
```

### Opening flyouts from conversation details content

Both conversation details flyouts are managed EUI flyouts in the `CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY` history group. To open your own flyout from a tab, a header or footer value, or an attachment renderer and have it stack on top with a Back button, open it as a main flyout in the same group by passing these options when you open it:

```tsx
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';

const options = {
  session: 'start',
  historyKey: CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
};
```

Back returns to the conversation details flyout. Closing any flyout in the group closes all of them.
A flyout opened with a different `historyKey` hides the conversation details flyout until it closes,
with no Back button.

In the full-screen conversation, Agent Builder's own flyouts (canvas, trace, execution JSON, tool
response, sub-agent execution, clarification questions) join the same group, so they stack on top of
the conversation details flyout and of each other. Outside-click doesn't close them; use Back, the
close button or Escape. In the embeddable sidebar these flyouts are not managed and don't stack.

### Rules

- **Display name and icon**: `name` is the template's localized display name, shown in the conversation UI (title badge, conversation lists). `icon` is optional; the UI falls back to a default icon without it, and to the raw template id when no UI definition is registered at all.
- **Naming**: Tab ids are a global keyspace. Always prefix them with your plugin name (`security.overview`). `timeline` is reserved for Agent Builder's built-in tab.
- **Duplicates**: Registering a duplicate tab id or template id throws.
- **Resolution**: Tab ids resolve when the flyout opens, so registration order across plugins does not matter. Ids with no registered tab are skipped. Templates with no registered UI definition fall back to the built-in tabs.
- **Ordering**: Template tabs render in array order. The built-in tabs always render after them.

Refer to [`ConversationTemplateServiceStartContract`](https://github.com/elastic/kibana/blob/main/x-pack/platform/packages/shared/agent-builder/agent-builder-browser/templates/contract.ts) for the full contract.

## Chat integration and pending attachments

Plugins can integrate with the active chat surface (the embeddable sidebar and the full-page routed chat) through the `agentBuilder` start contract.

This is useful when the surrounding application wants to attach page context only under specific conditions, and react when the active chat binds to a new or existing conversation.

A **pending attachment** is a client-only attachment attached to the active conversation that has not yet been persisted to a round; it lives in the chat UI until the user submits the next message, at which point it is sent with that round and persisted.

### `setChatConfig(...)`

> **Scope:** sidebar only.

`setChatConfig(...)` configures the next sidebar open, or updates the active sidebar if it is already open.

It supports the regular embeddable conversation props, including:

- `newConversation` - force the sidebar to start a fresh conversation instead of restoring the persisted one
- `attachments` - pre-populate the pending attachment list for the active sidebar conversation
- `conversationStarters` - show your own conversation starters on the empty state of a new conversation

Use `clearChatConfig()` to remove that runtime configuration. It also removes the conversation starters from a sidebar that is open.

#### `newConversation`

Set `newConversation: true` when the sidebar must always bind to a fresh conversation:

```ts
agentBuilder.setChatConfig({
  newConversation: true,
});
```

#### `attachments`

Set `attachments` when you want the sidebar to open with one or more pending attachments already present:

```ts
agentBuilder.setChatConfig({
  attachments: [
    {
      id: 'my-context',
      type: 'my_type',
      data: { ... },
    },
  ],
});
```

#### `conversationStarters`

Conversation starters are cards under the input on the empty state of a new conversation. A click fills the input with the label, or with the optional `prompt` when a starter has one (the card still shows the label). The user can edit the text and sends it:

```ts
agentBuilder.setChatConfig({
  conversationStarters: [
    {
      label: i18n.translate('myPlugin.chat.starters.topErrors', { defaultMessage: 'Top errors' }),
      prompt: i18n.translate('myPlugin.chat.starters.topErrors.prompt', {
        defaultMessage: 'What are the top errors in the last hour?',
      }),
    },
    { label: i18n.translate('myPlugin.chat.starters.slowest', { defaultMessage: 'Slowest requests' }) },
  ],
});
```

- **They replace the other lists:** The starters of the solution and the default list are not shown, and they do not fill the cards you leave out. Pass none, or an empty list, to show those lists.
- **They show only for the default Elastic AI agent.** Pass its `agentId` if you open the chat yourself.
- **Limits:** Up to 3, with labels of up to 30 characters. The `prompt` is optional. Pass already-translated labels and prompts, since they are put in the input as they are. Blank and repeated labels are dropped.
- **Lifecycle:** Call `clearChatConfig()` when your page goes away. `openChat(options)` replaces the whole config instead of merging it, so pass the starters again there.

`EmbeddableConversation` accepts the same `conversationStarters` prop.

#### Starters of a solution

The team of a solution adds its set to `SOLUTION_CONVERSATION_STARTERS` in `public/application/components/conversations/conversation_starters/solution_conversation_starters.ts`, by PR. The labels and the optional prompts are translated, the labels are up to 30 characters, 3 at most, and each starter must relate to what the agent can do out of the box. A solution with an empty list shows the default list.

### `addAttachment(...)`

> **Scope:** sidebar only. If no sidebar is open, the call is silently ignored.

`addAttachment(...)` adds or updates a pending attachment in the active sidebar conversation.

```ts
agentBuilder.addAttachment({
  id: 'my-pending-context',
  type: 'my_type',
  data: { ... },
  origin: 'saved-object-id',
});
```

Pending attachments added through `agentBuilder.addAttachment(...)` can include an `origin` string, just like other attachment inputs sent to the Agent Builder APIs. Use this when your pending attachment already corresponds to a persistent resource (for example, a saved object-backed dashboard or visualization), and your attachment type expects `origin` to be present.

## Events

The `agentBuilder` start contract exposes observables on the `events` namespace that let plugins react to the chat surface lifecycle through `events.ui` (currently the active conversation binding), follow per-conversation chat event streams, and react to the API state changes the agent makes.

### Observing sidebar open state

If you need to know whether the Agent Builder sidebar is currently open, subscribe to the core chrome sidebar primitive and match on the `agentBuilder` app id:

```ts
useEffect(() => {
  const sub = chrome.sidebar.getCurrentAppId$().subscribe((appId) => {
    const isOpen = appId === 'agentBuilder';
    // react to the {isOpen} value
  });

  return () => sub.unsubscribe();
}, [chrome.sidebar]);
```

### `events.ui.activeConversation$`

Use `events.ui.activeConversation$` when you need to react to the conversation currently bound to the active chat surface.

The non-null payload is:

- `id?: string` - the currently bound conversation id, or `undefined` when the chat is currently bound to a new conversation
- `conversation?: Conversation` - the fully loaded conversation when it has been successfully fetched (undefined for new conversations, while loading, or on fetch errors)

```ts
class MyPlugin {
  private conversationSubscription?: Subscription;

  start(core: CoreStart, { agentBuilder }: { agentBuilder: AgentBuilderPluginStart }) {
    this.conversationSubscription = agentBuilder.events.ui.activeConversation$.subscribe((change) => {
      if (!change) {
        // No chat surface currently bound — tear down local state.
        return;
      }

      const { id, conversation } = change;

      if (!id) {
        agentBuilder.addAttachment({
          id: 'my-pending-context',
          type: 'my_type',
          data: { ... },
        });
        return;
      }

      const hasMyAttachment = conversation?.attachments?.some(
        (attachment) => attachment.id === 'my-pending-context'
      );

      if (!hasMyAttachment) {
        // Handle the switch away from the pending attachment in your plugin state.
      }
    });
  }

  stop() {
    this.conversationSubscription?.unsubscribe();
  }
}
```

### Chat events: per-conversation streams

`events.chat$` exposes a hot observable of every chat event from every in-flight
conversation. Concurrent per-conversation streams are now supported, so this stream
interleaves events across conversations, and most event payloads do not carry a
`conversation_id` you can filter on directly. **`chat$` is deprecated.**

Use `events.getChatEvents$(conversationId)` instead. It returns a hot observable
scoped to a single conversation — every event is tagged with the conversation that
produced it, and the returned stream filters to the matching tag.

```ts
// Before — works only when a single conversation streams at a time.
agentBuilder.events.chat$
  .pipe(filter(isRoundCompleteEvent))
  .subscribe((event) => { ... });

// After — scope to a known conversation id.
agentBuilder.events
  .getChatEvents$(conversationId)
  .pipe(filter(isRoundCompleteEvent))
  .subscribe((event) => { ... });

// After — scope to whichever conversation the chat surface is currently focused on.
agentBuilder.events.ui.activeConversation$
  .pipe(
    filter((c): c is ActiveConversation => c?.id != null),
    switchMap((c) => agentBuilder.events.getChatEvents$(c.id!))
  )
  .subscribe((event) => { ... });
```

`switchMap` cancels the previous per-conversation subscription whenever the active
conversation changes — e.g. when a consumer follows the user's focus.

All chat in Kibana is initiated through the agent_builder UI (sidebar, embeddable,
or full-page chat), and the UI generates a client-side conversation UUID before
each request. Plugins consuming this contract have access to that id via
`events.ui.activeConversation$` and can pass it straight to `getChatEvents$`.

### Reacting to `execute_api` state changes

The agent can create, update and delete resources through the `execute_api` tool. To keep a page
in sync with those changes without parsing the tool's result, pipe a chat event stream through the
`filterApiStateChanges({ apis })` operator from `@kbn/agent-builder-browser`.

After each successful call to an API that is not read-only, `execute_api` emits a `tool_ui` event
whose `custom_event` is `API_STATE_CHANGED_UI_EVENT` (`'api_state_changed'`). The read-only flag
comes from the API registry in `@elastic/schemas`, so creates, updates, deletes and side-effecting
`GET`s are reported, while read-only `POST`s such as `esql.query` are not. Only conversation runs
report changes, while standalone executions (such as workflow steps) that run an agent outside a
conversation don't emit the event, and sub-agent and background runs don't forward their tool
events to the browser. The payload is `ApiStateChangedEventData`:

- `target` - `'kibana'` or `'elasticsearch'`
- `api` - the operation id, e.g. `cases.create-case`
- `method` - the HTTP method the call was dispatched with
- `path` - the request path, with path parameters resolved

The operator only filters, so the source stream decides which conversations you hear from. Pipe
`getChatEvents$(conversationId)` for a known conversation, or the `ui.activeConversation$` and
`switchMap` pattern above to follow the conversation the user is focused on. Events are live and not
replayed to late subscribers, so keep fetching fresh data when your view mounts. The `apis` option
selects operations per target with `*`, a namespace wildcard such as `cases.*`, or an exact
operation id.

```ts
import { filterApiStateChanges } from '@kbn/agent-builder-browser';

useEffect(() => {
  const subscription = agentBuilder.events.ui.activeConversation$
    .pipe(
      map((activeConversation) => activeConversation?.id),
      filter((conversationId): conversationId is string => conversationId != null),
      distinctUntilChanged(),
      switchMap((conversationId) => agentBuilder.events.getChatEvents$(conversationId)),
      filterApiStateChanges({ apis: [{ target: 'kibana', api: 'cases.*' }] })
    )
    .subscribe(() => {
      queryClient.invalidateQueries({ queryKey: ['cases', 'list'], exact: true });
    });

  return () => subscription.unsubscribe();
}, [agentBuilder.events, queryClient]);
```

## Registering skills

**Note**: Skills are currently an experimental feature. You need to enable the `agentBuilder:experimentalFeatures` uiSetting to enable and use them.

Skills for Agent Builder are very close to the same concept is being used in Cursor or Claude for example.
They are markdown files the agent can access via the filestore, providing specific instructions to complete a task.
Skills can also expose tools when enabled, similar to how that works for attachments: when the agent reads the skill from the filestore,
the tools attached to it will be automatically enabled.

You can register a skill by using the `skills.register` API of the `agentBuilder` plugin's setup contract.

```ts
class MyPlugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.skills.register(mySkillDefinition);
  }
}
```

### Basic example

```ts
agentBuilder.skills.register({
  // unique identifier of the skill
  id: 'my-skill',
  // represents the name, which will be used as the filepath inside the skill directory
  name: 'my-skill',
  // the directory where the skill will be stored on the filesystem
  basePath: 'skills/platform',
  // short description of the skill, which will be exposed to the LLM for skill selection
  description: 'Just an example of skill',
  // full text content of the skill, which can be accessed via the filesystem
  content: 'full text content of the skill, in markdown format',
  // list of tools (from the tool registry) which will be enabled when the skill is read
  getRegistryTools: () => ['platform.core.generate_esql'],
  // list of inline tools which will be enabled when the skill is read
  getInlineTools: () => [myInlineToolDefinition],
});
```

### Tools exposed by skills and attachments

Tools a skill exposes (`getRegistryTools`, `getInlineTools`) and tools an attachment exposes
(`getTools`, `getBoundedTools`, see [Tools exposed by attachments](#tools-exposed-by-attachments)) are **dynamic tools**.
They are never added to the model's native tool list, which stays fixed for the whole run so the
prompt cache prefix stays valid. Instead:

- Their definitions (`tool_id`, `description`, and the `parameters` JSON schema) are written into the
  conversation, in a `<dynamic_tools>` block after what makes them available: the result of the tool call
  that loaded a skill (`load_skill`, or a read of the skill's `SKILL.md`), or the attachment event.
- A skill load is recorded as a `skill_loaded` timeline event, which stores the skill id and not the
  definitions: they are taken from the skill as it is when the prompt is built.
- The agent calls them through the always-present `execute_dynamic_tool` tool, with `tool_id` and `params`.
  The call is stored and shown in the UI as a call to the dynamic tool itself, and runs through the same
  hooks, confirmation and telemetry as a native call.
- After a compaction, the definitions of the dynamic tools still available are repeated after the summary.
- The agent can also call the always-present `list_dynamic_tools`, which returns the `tool_id` and description of
  every dynamic tool available now, and `get_dynamic_tool_schema`, which returns one tool's definition, the same
  one the `<dynamic_tools>` block renders.

What this means for your tools:

- Write descriptions and schemas as you would for a native tool: the model reads them as JSON in the
  conversation instead of in its tool list.
- A skill can expose at most 25 registry tools.
- A tool loaded by a skill stays available in later rounds of the conversation, also after a compaction,
  without the agent loading the skill again. An edited skill provides its tools as edited; a skill that
  was deleted, or that the agent no longer selects, provides none.

### Defining new base paths for your skills

Base paths are enforced to a specific list of values using the `DirectoryPath` type.

To create new base paths to use for your skills, you need to add them to the [`SkillsDirectoryStructure`](x-pack/platform/packages/shared/agent-builder/agent-builder-server/skills/type_definition.ts)

### Defining sub-content for the skill

You can define sub-content for the skill, using the `referencedContent` property of the skill definition.
Those files will be exposed on the filesystem in the skill's directory, in the specified subfolder.

```ts
agentBuilder.skills.register({
  id: 'bake-me-something',
  name: 'bake-me-something',
  basePath: 'skills/platform',
  description: 'Pick and bake a tasty dessert',
  content: `
  1. select a recipe from the available list of recipes. Recipes can be found in the [recipes folder](./recipes).
  2. follow the instructions in the recipe to bake the dessert.
  3. enjoy your dessert!`,
  referencedContent: [
    { name: 'pie-recipe', relativePath: './recipes', content: '[some pie recipe]' },
    { name: 'brownie-recipe', relativePath: './recipes', content: '[some brownie recipe]' },
  ],
});
```

### Inline rendering guidance in skills

Whether and when the agent should render an attachment inline depends on the task it is
performing. Skills that create or modify attachments should therefore include explicit
guidance on this in their instructions.

**Rule of thumb:** tell the agent exactly which attachment to render and at what point in
the task.

**Examples:**

- A skill that creates a single visualization:
  > "Once you have created the visualization, render it inline so the user can see it."

- A skill that builds a dashboard (composed of multiple visualizations):
  > "Render the dashboard attachment inline once you have finished building it. Do NOT
  >  render each individual visualization inline — only the final dashboard."

This per-skill guidance is what controls inline rendering behaviour across different tasks:
the attachment type definition (via `getAgentDescription`) tells the agent *what* rendering
does; the skill tells it *when* to do it.

### Marking a skill as experimental

Individual built-in skills can be flagged as experimental by setting `experimental: true` on their definition.
Experimental skills are only visible and usable when the `agentBuilder:experimentalFeatures` uiSetting is enabled.

**Example:**

```ts
agentBuilder.skills.register({
  id: 'my-experimental-skill',
  name: 'my-experimental-skill',
  basePath: 'skills/platform',
  description: 'An experimental skill only visible when experimental features are on',
  experimental: true,
  content: 'Skill instructions...',
});
```

## Semantic Metadata Layer (SML) — Developer Guide

### 1. What is SML?

The **Semantic Metadata Layer** is an indexing and search subsystem inside
Agent Builder. It allows solutions to expose their Kibana assets
(visualizations, dashboards, saved searches, …) so the AI agent can find and
attach them to a conversation.

#### High-level architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Solution plugin (e.g. agent_builder_platform)               │
│  ┌────────────────────────────┐                              │
│  │  SmlTypeDefinition         │ ← you provide this           │
│  │  • id                      │                              │
│  │  • list()                  │                              │
│  │  • getSmlEntry()           │                              │
│  │  • toAttachment()          │                              │
│  └────────────────────────────┘                              │
└──────────────────────────────────────────────────────────────┘
                          │
                          │ agentBuilder.sml.registerType(...)
                          ▼
┌──────────────────────────────────────────────────────────────┐
│  agent_builder plugin (server)                               │
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌───────────────┐  │
│  │ Type Registry │───▶│   Crawler    │───▶│  ES Indices   │  │
│  └──────────────┘    │ (Task Mgr)   │    │ .chat-sml-*   │  │
│                      └──────────────┘    └───────────────┘  │
│                                                 │            │
│                                                 ▼            │
│  ┌──────────────┐    ┌──────────────────────────────────┐   │
│  │  sml_search  │◀───│  SmlService.search()              │   │
│  │  sml_attach  │    │  (space + permission filtering)   │   │
│  └──────────────┘    └──────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────┘
```

#### Key concepts

| Concept | Description |
|---|---|
| **SML Type** | A category of content you expose (e.g. `visualization`, `dashboard`). You implement `SmlTypeDefinition`. |
| **Crawler** | A Task Manager background task that periodically calls your `list()` and `getSmlEntry()` hooks, indexing content into system indices. Uses mark-and-sweep with `last_crawled_at` timestamps for efficient change detection. |
| **SML Document** | A single indexed entry stored in the `.ai-index-idx-elastic-index` system index (the Elastic AI index), containing title, content, permissions, and space information. |
| **`sml_search` tool** | A built-in Agent Builder tool the AI uses to keyword-search SML documents. Results are filtered by the requesting user's space and permissions. |
| **`sml_attach` tool** | A built-in Agent Builder tool the AI uses to convert SML search hits into conversation attachments. It accepts `entry_ids` from `sml_search`;  `entry_id` format is `attachment_type:origin_id:uuid`. |
| **Origin ID** | The unique identifier for the source asset (typically a saved object ID). Used to link SML documents back to their source. |

#### Data flow

1. **Crawl**: The crawler runs on a configurable interval (default 10 min).
   For each registered SML type it calls `list()` to enumerate items, detects
   changes via timestamps, and calls `getSmlEntry()` for new/updated items.
2. **Index**: Results are written to the `.ai-index-idx-elastic-index` system index.
   Crawler state (which items have been seen) is stored in a separate
   `.chat-sml-crawler-state` index.
3. **Search**: When the AI agent calls `sml_search`, the SML service queries
   the data index with an authorization filter that binds space and action
   together — a user must hold every action one of the entry's space groups
   requires, within that single space.
4. **Attach**: When the AI agent calls `sml_attach` with `entry_ids`, the service loads each entry, resolves the saved object via your `toAttachment()` hook, and adds the result as a conversation attachment (with `origin` when applicable).

#### Security model

- The crawler runs with **internal credentials** (`asInternalUser`) — it indexes
  content from all spaces.
- Access control is enforced at **query time**: results are filtered by the
  Kibana actions your optional `getPermissions` hook returns, scoped to the
  space the entry lives in.

---

### 2. How to add a new SML type

#### Step 1: Implement `SmlTypeDefinition`

Create a file in your plugin (e.g.
`server/sml_types/my_asset.ts`). You need to implement four things:

```typescript
import type { SmlTypeDefinition } from '@kbn/agent-builder-sml-plugin/server';
import { kibanaPermissions } from '@kbn/agent-builder-sml-plugin/server';

export const myAssetSmlType: SmlTypeDefinition = {
  // Unique identifier — lowercase, alphanumeric, hyphens, underscores.
  // Must match /^[a-z][a-z0-9_-]*$/
  id: 'my-asset',

  // Optional: how often the crawler re-indexes this type.
  // Defaults to '10m' if omitted.
  fetchFrequency: () => '30m',

  // Yield pages of items to consider for indexing.
  // Called by the crawler with internal credentials.
  async *list(context) {
    // Use createPointInTimeFinder for efficient pagination
    const finder = context.savedObjectsClient.createPointInTimeFinder({
      type: 'my-saved-object-type',
      perPage: 1000,
      namespaces: ['*'],  // all spaces
      fields: ['title'],  // only fetch fields needed for the list
    });

    try {
      for await (const response of finder.find()) {
        yield response.saved_objects.map((so) => ({
          id: so.id,
          updatedAt: so.updated_at ?? new Date().toISOString(),
          spaces: so.namespaces ?? [],
        }));
      }
    } finally {
      await finder.close();
    }
  },

  // Fetch the data to index for a single origin. Every SML type produces
  // exactly one entry per originId — return undefined to skip the item
  // (e.g. if it was deleted).
  getSmlEntry: async (originId, context) => {
    try {
      const so = await context.savedObjectsClient.get('my-saved-object-type', originId);
      const attrs = so.attributes as { title?: string; description?: string };

      return {
        type: 'my-asset',
        title: attrs.title ?? originId,
        content: [attrs.title, attrs.description].filter(Boolean).join('\n'),
      };
    } catch {
      return undefined;
    }
  },

  // Optional: compute the actions that gate access to the entry.
  // Omit for resources that are intentionally public within the space.
  // Prefer `kibanaPermissions` instead of hand-writing the action string. The
  // `kiType` is your SML type id, and it MUST match the KI type your feature
  // declares in `aiIndex: { read: [...] }`.
  getPermissions: () => kibanaPermissions({ kiType: 'my-sml-type' }),

  // Convert an SML document back into a conversation attachment.
  // Called when the AI agent wants to "attach" a search result.
  toAttachment: async (item, context) => {
    const resolveResult = await context.savedObjectsClient.resolve(
      'my-saved-object-type',
      item.origin_id
    );
    if ((resolveResult.saved_object as { error?: unknown }).error) {
      return undefined;
    }

    return {
      type: 'my-asset',
      data: {
        title: resolveResult.saved_object.attributes.title,
        // ... whatever data the attachment renderer needs
      },
    };
  },
};
```

#### Step 2: Register the type during plugin setup

In your plugin's `setup` method:

```typescript
import { myAssetSmlType } from './sml_types/my_asset';

export class MyPlugin implements Plugin {
  setup(core: CoreSetup, { agentBuilder }: { agentBuilder: AgentBuilderPluginSetup }) {
    agentBuilder.sml.registerType(myAssetSmlType);
  }
}
```

That's it. The Agent Builder crawler will automatically pick up your type and
start indexing on the configured interval.

#### Key implementation notes

##### `list()` — Use `AsyncIterable` for memory safety

The `list` hook must return an `AsyncIterable<SmlListItem[]>`. Each yielded
array is one "page" of items. The crawler processes pages with O(page_size)
memory, so even types with millions of items won't cause OOM.

Use `createPointInTimeFinder` with `namespaces: ['*']` to enumerate across
all spaces. The crawler indexes everything; access control happens at query time.

##### `getSmlEntry()` and `getPermissions()` — One entry, explicit permissions

`getSmlEntry` returns exactly one entry per originId (e.g. a dashboard with
many panels is still a single entry — its panel titles just become part of
`content`, as in the example above).

The optional `getPermissions` hook returns the Kibana actions required to access the
underlying asset. Every SML type uses the same helper, whatever backs it:

- `kibanaPermissions({ kiType: 'visualization' })` for Lens visualizations
- `kibanaPermissions({ kiType: 'dashboard' })` for dashboards
- `kibanaPermissions({ kiType: 'workflow' })` for workflows

Each call produces one action, `ai_index:<kiType>/read`. Two things to get right:

- **`kiType` is your SML type id**, not the saved object type or index name backing it.
- **Your feature must grant that action**, by declaring `aiIndex: { read: ['<kiType>'] }` on
  the privilege that should confer read access (see `FeatureKibanaPrivileges`). If the two
  disagree, the action you stamp is one no privilege ever grants, and every entry of your type
  silently disappears from every user's results.

Users without the action won't see the item in `sml_search` results. Omit
`getPermissions` only when the resource is intentionally public within the space.

You return actions only. The indexer groups them per space into the stored
`{ space, name[], count }` shape — never construct that yourself.

##### `toAttachment()` — Resolving saved objects

Use `savedObjectsClient.resolve()` instead of `get()` when possible — it
handles saved object aliasing (e.g. after a space migration).

Return `undefined` if the item can no longer be resolved. The `sml_attach`
tool will report a per-item error to the AI agent without failing the entire
call.

You may include an optional `description` string on the object returned from
`toAttachment`. It is stored on the conversation
attachment and shown in the Agent Builder UI (for example, the “Attachment
added: …” line). If you omit it, a default label is derived from the SML
document’s type and title.

##### `fetchFrequency` — Choose an appropriate interval

- High-churn data (alerts, logs): `5m`–`10m`
- Medium-churn (visualizations, dashboards): `30m`–`1h`
- Low-churn (index patterns, static config): `1h`–`4h`

The default is `10m` if you don't specify `fetchFrequency`.

#### Real-world example: Visualizations

The visualization SML type is registered in
`x-pack/platform/plugins/shared/agent_builder_platform/server/sml_types/visualization.ts`.

It:
- Lists all `lens` saved objects across all spaces
- Extracts title, description, chart type, and ES|QL query as searchable content
- Gates access on the `ai_index:visualization/read` action, via `kibanaPermissions({ kiType: VISUALIZATION_SML_TYPE })`
- Converts results back to Lens API format for the attachment renderer
- Uses a 1-hour crawl interval

```typescript
// Registration (in agent_builder_platform plugin setup):
setupDeps.agentBuilder.sml.registerType(visualizationSmlType);
```

The full implementation is ~130 lines and serves as the reference for new types.

## Streams lifecycle (frontend)

The chat streaming layer lives across two folders:

- `public/application/context/streaming/` — the lifted provider, its context hook, the
  send, resume, and attach mutation hooks, the chat-events subscriber, and shared types.
- `public/application/hooks/` — the per-conversation convenience hook
  (`use_conversation_stream.ts`), the "any stream active?" derived hook
  (`use_is_any_conversation_streaming.ts`), and the attach decision
  (`use_attach_to_active_execution.ts`). They live here because they compose
  `useConversation` (a sibling in `hooks/`) with the streaming context.

This section documents how mutations, lifted state, and the React Query cache fit
together. Read this before touching any of: `streaming_context.tsx`,
`use_send_message_mutation.ts`, `use_resume_round_mutation.ts`,
`use_attach_execution_mutation.ts`, `use_attach_to_active_execution.ts`,
`use_subscribe_to_chat_events.ts`, `use_conversation_stream.ts`,
`use_is_any_conversation_streaming.ts`.

### The lift

`<StreamingProvider>` is mounted **once** above the routes/sidebar:

- Routed app: in `mount.tsx`, above `<AgentBuilderRoutes>`. The sidebar is part of the
  routes, so it can read streaming state directly.
- Embeddable: in `embeddable_conversations_provider.tsx`, one provider per embeddable
  instance because each instance has its own `QueryClient`.

The sidebar uses `useStreamingContext()` directly. `useIsAnyConversationStreaming()`
is derived from the same context and is used by the embeddable welcome-message
dismiss. Anything inside the conversation tree should use the per-conversation
scoped hook, `useConversationStream()` (in `hooks/use_conversation_stream.ts`).

### Lifted state

`StreamingProvider` owns two slices with split lifecycles:

- `activeStreams: Map<conversationId, ActiveStream>` — one entry per
  in-flight stream. Set synchronously when each mutation kicks off; deleted in the
  mutation's `finally`. Multiple entries can coexist — concurrent streams are
  supported, one per conversation. Each entry has a `type` (`send`, `resume`, or
  `attach`), a `started` flag once `execution_started` arrives, and a `cancelling`
  flag after Stop.
- `byConversationId: Record<string, StreamRecord>` — per-conversation
  `pendingMessage` and `pendingAttachments`, retained until completion handling
  releases them.

The provider also keeps an `attemptedExecutionIds` ref. `mutateAttach` records an
execution before attaching, and `cancelStream` records executions stopped here.
Repeated fetches of the same pointer cannot start another attach during this mount.

### Mutations: single-scope `mutationFn`

`useSendMessageMutation`, `useResumeRoundMutation`, and `useAttachExecutionMutation`
keep the stream lifecycle inside `mutationFn`, including error handling and a
`finally` block for cleanup. The shape is:

```ts
mutationFn: async (vars) => {
  // The provider registers the active stream before calling the mutation.
  const streamActions = createConversationActions({ conversationId: vars.conversationId, ... });

  try {
    await subscribeToChatEvents({ events$, conversationActions: streamActions, ... });
    if (isDetached(handle)) return;
    await releaseLocalContent({ refetch: streamActions.refetchConversation, ... });
  } finally {
    // Clear this conversation's active-stream entry and remove this mutation's handle.
  }
}
```

Each mutation hook holds a `Map<conversationId, StreamHandle>` ref with a controller,
the execution id used by the abort endpoint, and an `abortRequested` flag. The map
is keyed by `vars.conversationId`, the cancel helper takes the same key, and the
`finally` block deletes only the entry it installed (compared by reference so a
re-mutate's controller isn't clobbered).

**Why not lifecycle methods?** Streams aren't typical mutations — the bulk of the work
happens *during* `mutationFn`, with state mutations flowing for many seconds. Splitting
the work across lifecycle callbacks forces you to bridge state between scopes via refs
or React Query's `context` return — neither is clean for streaming. With single-scope,
`streamActions` and `vars` are visible throughout. No refs to bridge phases. Reads
top-to-bottom.

### Each conversation owns its streaming lifecycle

Every `mutationFn` invocation builds its **own** `streamActions` instance via
`createConversationActions({ conversationId: vars.conversationId, ... })`. That instance
is closure-bound to the mutation's conversation id. **Stream events target the
conversation the mutation was started for, regardless of where the user has navigated.**

If the user submits on conversation A and immediately switches to B, the stream events
keep updating A's live timeline. B loads cleanly from the server.

Each view has its own `ConversationStreamService`. Mutations feed their events into
its `trackStream` operator; saved events take precedence over live copies with the
same id. After a run ends, `releaseLocalContent` refetches the conversation and
clears local execution events once their saved terminal event is present.

### Per-conversation `useConversation` gate

`useConversation` is disabled while this provider has an active stream for the
conversation. The saved document lags behind the live events during a run. Other
conversations remain free to fetch, and shared conversations poll every five seconds
while they have no local stream. Completion handling explicitly refetches the saved
conversation even when the query is disabled.

### Attach and detach

`useAttachToActiveExecution` runs in `Conversation`, covering both the full app and
the embeddable. When a conversation GET carries `active_execution.execution_id`
and this provider has no stream for that conversation, it calls `mutateAttach`.
The provider's attempted-id guard permits one attach per execution per mount.

`ChatService.attachToExecution` replays from `/reattach?offset=0` and follows the
live tail using the existing reconnect helper. Attach events feed the local
timeline but are not published to `EventsService`, because replaying them could
repeat other plugins' side effects. A resumed execution gets a synthetic local
`prompt_response` to link it to the paused turn; the saved response replaces it
after the completion refetch. Only a send creates a scroll anchor.

Unmounting the provider calls `detachAllStreams`, which aborts local fetch
controllers without requesting a server abort. Detached mutations skip completion
refetches and composer cleanup. The server run continues, and a newly mounted view
can attach through the saved execution pointer. Switching conversations within the
same provider leaves its streams running.

Attach failures are handled without a toast and followed by a conversation refetch.
The attempted-id guard prevents another attach to that execution in this mount,
including after the reconnect helper exhausts its recovery attempt. Reloading or
remounting the view permits a fresh attempt.

**Browser tools:** attached streams do not execute browser-tool calls, from either
the replay or the live tail. The view that sent or resumed the run executes them
while it stays connected. Closing it and reopening the conversation restores the
timeline, but does not restore browser-tool execution. The server does not wait for browser
acknowledgement, so the run can finish without applying a browser action. Recovering
these actions safely requires execution ownership and deduplication across views;
user-facing handling of missed actions is a follow-up.

### Concurrent streams

The app supports concurrent per-conversation streams. Submitting on conversation B
while A is mid-stream starts a second stream alongside A. Each updates its own live
timeline. Cancelling one doesn't affect the other.

What this means in practice:

- **Submit gate** (`conversation_input.tsx`) is per-conversation: `isResponseLoading`
  from `useConversationStream()`. The new-conversation route (`/conversations/new`) has
  no `conversationId`, so `isResponseLoading` is `false` and submit is always
  allowed there even while other conversations stream.
- **Per-conversation cancel** is wired through `cancelStream(id)` on the context.
  It asks the mutation holding the handle to abort the server execution and records
  the returned execution id so a lingering pointer cannot cause reattachment.
  Stop keeps the connection open for the terminal event unless the abort request
  fails or reports that no terminal event was persisted.
- **Provider unmount** detaches all of its streams locally. It does not stop the
  server executions.
