## Table of Contents

  - [Embeddable overview](#embeddable-overview)
  - [Public](#public)
    - [Guiding principles](#guiding-principles)
    - [Embeddable public overview](#embeddable-public-overview)
    - [Publishing packages](#publishing-packages)
    - [Embeddable panel](#embeddable-panel)
    - [Best practices](#best-practices)
    - [Examples](#examples)
  - [Server](#server)
    - [REST APIs](#rest-apis-considerations)
    - [Transforms](#transforms)


## Embeddable overview
Embeddables require registration in both server and public.

### registerEmbeddableServerDefinition
Server registration defines the embeddable schema and other information required to include embeddables in public REST APIs like "dashboards as code". 
Dashboard’s public panel union and generated OpenAPI include only embeddable types with a registered server schema (for example: `markdown`, `image`, `vis`).

### registerEmbeddablePublicDefinition
Public registration defines the embeddable's UI. Embeddable UI consumes and returns state in the shape defined by the embeddable schema registered in the server. 


## Public

### Guiding principles

#### Coupled to React
Kibana is a React application, and the minimum unit of sharing is the React component. Embeddables enforce this by requiring a React component during registration.

#### Composition over inheritence
Rather than an inheritance-based system with classes, imperative APIs are plain old typescript objects that implement any number of shared interfaces. Interfaces are enforced via type guards and are shared via Packages.

#### Internal state management
Each embeddable manages its own state. This is because the embeddable system allows a page to render a registry of embeddable types that can change over time. This makes it untenable for a single page to manage state for every type of embeddable. The page is only responsible for persisting and providing the last persisted state to the embeddable on startup. For implementation details, see [Embeddable state management example](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/app/state_management_example/state_management_example.tsx).

An embeddable API shares state via a publishing subject, a read only RxJS Observable. An embeddable API shares setter methods for updating state.

### Embeddable public overview
Embeddables are React components that manage their own state, can be serialized and deserialized, and return an API that can be used to interact with them imperatively.

Plugins register new embeddable types with the embeddable plugin.
```
embeddablePublicSetup.registerEmbeddablePublicDefinition('my_embeddable_type', async () => {
  const { myEmbeddableFactory } = await import('./embeddable_module');
  return myEmbeddableFactory;
});
```

Embeddables are rendered with `EmbeddableRenderer` React component.

### Publishing packages
An embeddable API is a plain old typescript object that implements any number of shared interfaces. A shared interface is defined by a publishing package. A publishing package also provides a type guard that is used to check if a given object fulfills the interface.

#### Common publishing packages
The table below lists interface implemenations provided by `EmbeddableRenderer` React component. An embeddable does not need to implement these interfaces as they are already provided.

| Interface | Description |
| ----------| ----------- |
| HasType | Interface for accessing embeddable type |
| PublishesPhaseEvents | Interface for accessing embeddable phase such as loaded, rendered, or error |
| HasUniqueId | Interface for accessing embeddable uuid |
| CanLockHoverActions | Interface for locking hover actions for an embeddable |

The table below lists required publishing package interfaces. An embeddable must implement these interfaces.

| Interface | Description |
| ----------| ----------- |
| HasSerializableState | Interface for serializing embeddable state |

The table below lists optional publishing package interfaces. Embeddables may implement these interfaces. Embeddables without interface implemenations will not show UiActions that require an interface.

| Interface | Description | Used by |
| --------- | ----------- | --------- |
| HasDrilldowns | Interface for accessing drilldowns. Drilldowns manage their own state. Drilldown state is stored in embeddable state but managed by drilldown manager. | OPEN_FLYOUT_ADD_DRILLDOWN, OPEN_FLYOUT_EDIT_DRILLDOWN |
| HasEditCapabilities | Interface for editing embeddable state | ACTION_EDIT_PANEL | 
| HasInspectorAdapters | Interface for accessing embeddable inspector adaptors | ACTION_INSPECT_PANEL, ACTION_EXPORT_CSV |
| HasLibraryTransforms | Interface for linking to and unlinking from the library | ACTION_ADD_TO_LIBRARY, ACTION_UNLINK_FROM_LIBRARY |
| HasReadOnlyCapabilities | Interface for showing the embeddable configuration for read only users | ACTION_SHOW_CONFIG_PANEL |
| HasSupportedTriggers | Inteface for publishing drilldown triggers | OPEN_FLYOUT_ADD_DRILLDOWN, OPEN_FLYOUT_EDIT_DRILLDOWN |
| PublishesBlockingError | Interface for publishing unrecoverable errors | Embeddable panel to display error state |
| PublishesDataLoading | Interface for publishing when embeddable is loading | Auto refresh |  
| PublishesDataSources | Interface for accessing the data sources (data views or ES\|QL datasets) an embeddable uses | Unified search bar type ahead, ACTION_CUSTOMIZE_PANEL, ACTION_EXPLORE_DATA |
| PublishesDiscoverParams | Interface for publishing the params Discover opens a panel with (`@kbn/discover-utils`) | ACTION_OPEN_IN_DISCOVER |
| PublishesDescription | Interface for accessing embeddable description | Panel title bar tooltip content, ACTION_CUSTOMIZE_PANEL |
| PublishesWritableDescription | Interface for setting embeddable description | ACTION_CUSTOMIZE_PANEL |
| PublishesRendered | Interface for publishing rendered complete | |
| PublishesSavedObjectId | Interface for surfacing saved object id | |
| PublishesTimeRange | Interface for accessing time range state | ACTION_CUSTOMIZE_PANEL, CUSTOM_TIME_RANGE_BADGE |
| PublishesWritableTimeRange | Interface for setting time range state | ACTION_CUSTOMIZE_PANEL |
| PublishesTitle | Interface for accessing embeddable title | Panel title bar content, ACTION_CUSTOMIZE_PANEL |
| PublishesWritableTitle | Interface for setting embeddable title | ACTION_CUSTOMIZE_PANEL |
| PublishesUnifiedSearch | Interface for publishing unified search state | ACTION_FILTERS_NOTIFICATION |
| PublishesUnsavedChanges | Interface for publishing when embeddable has unsaved changes | Dashboard unsaved chnages notification and reset |

#### Custom publishing packages
Embeddables can expose interfaces unique to a single embeddable implemenation.
The table below lists interfaces that only apply to single embeddable types.
These interfaces may be used by actions to imperatively interact with specific embeddable types.

| Interface | Description | Used by |
| --------- | ----------- | --------- |
| HasVisualizeConfig | Interface for accessing Visualize embeddable state | ACTION_EDIT_IN_LENS, CONVERT_LEGACY_MARKDOWN_ACTION_ID, ACTION_DEPRECATION_BADGE |
| LensApiCallbacks | Inteface implements Lens API | ADD_TO_EXISTING_CASE_ACTION_ID |
| PublishesSavedSearch | Interface for accessing Discover session embeddable state | generateCsvReport | 

### Embeddable panel
The `EmbeddableRenderer` React component wraps the embeddable component in an embeddable panel. The embeddable panel provides UI elements for interacting with the embeddable.

The embeddable panel uses UiActions and Triggers registry to make the embeddable UI extensible. The table below lists the trigger events used by the embeddable panel.

| Trigger | Description |
| ------- | ----------- |
| ON_OPEN_PANEL_MENU | trigger to add an action to a panel's context menu or hover action menu. Only actions listed in QUICK_ACTION_IDS are displayed in hover action menu. |
| PANEL_BADGE_TRIGGER | trigger to add a badge to a panel's title bar |

The embeddable panel passes the embeddable API to UiActions. Each UiAction uses its `isCompatable` method to exclude embeddable API's that do not implement the required shared interfaces. An action is not displayed when `isCompatable` returns false.

The table below lists the UiActions registered to embeddable panel triggers.

| UiAction | Description | Trigger | Optional interfaces required by action |
| ---------| ----------- | ---------- | ---------- |
| saveToLibrary | Converts by-value panel to by-reference panel and stores panel configuration to library | ON_OPEN_PANEL_MENU | HasLibraryTransforms |
| clonePanel | Clones panel in page | ON_OPEN_PANEL_MENU | |
| copyToDashboard | Opens "copy to dashboard" modal | ON_OPEN_PANEL_MENU | |
| ACTION_CUSTOMIZE_PANEL | Opens panel settings flyout | ON_OPEN_PANEL_MENU | PublishesDataSources, PublishesDescription, PublishesWritableDescription, PublishesTitle, PublishesWritableTitle, PublishesTimeRange, PublishesWritableTimeRange |
| ACTION_INPUT_CONTROL_DEPRECATION_BADGE | Displays deprecation badge for Visualize embeddable input controls | PANEL_BADGE_TRIGGER | HasVisualizeConfig |
| ACTION_EDIT_IN_LENS | Opens Visualize embeddable in lens editor | ON_OPEN_PANEL_MENU | HasVisualizeConfig |
| editPanel | Opens embeddable editor | ON_OPEN_PANEL_MENU | HasEditCapabilities |
| togglePanel | Expands panel so page only displays single panel | ON_OPEN_PANEL_MENU | |
| ACTION_EXPLORE_DATA | Explore underlying data | ON_OPEN_PANEL_MENU | PublishesDataSources |
| ACTION_EXPORT_CSV | Exports raw data table to CSV | ON_OPEN_PANEL_MENU | HasInspectorAdapters |
| openInspector | Opens inspector flyout | ON_OPEN_PANEL_MENU | HasInspectorAdapters |
| ACTION_OPEN_IN_DISCOVER | Opens the panel's data in a new Discover tab | ON_OPEN_PANEL_MENU | PublishesDiscoverParams |
| deletePanel | Removes embeddable from page | ON_OPEN_PANEL_MENU | |
| ACTION_SHOW_CONFIG_PANEL | Opens read-only view of embeddable configuration | ON_OPEN_PANEL_MENU | HasReadOnlyCapabilities |
| unlinkFromLibrary | Converts by-reference panel to by-value panel | ON_OPEN_PANEL_MENU | HasLibraryTransforms |
| ACTION_VIEW_SAVED_SEARCH | Open in Discover session in Discover application | ON_OPEN_PANEL_MENU | |
| embeddable_addToExistingCase | Add to case | ON_OPEN_PANEL_MENU | LensApiCallbacks |
| alertRule | Create an alert rule from panel | ON_OPEN_PANEL_MENU | |
| ACTION_FILTERS_NOTIFICATION | Displays filters notification badge | ON_OPEN_PANEL_MENU | Partial<PublishesUnifiedSearch> |
| CONVERT_LEGACY_MARKDOWN | Converts markdown visualize panel to markdown panel | ON_OPEN_PANEL_MENU | HasVisualizeConfig | 
| create-ml-ad-job-action | Detect anomalies | ON_OPEN_PANEL_MENU |  |
| FILTER_BY_MAP_EXTENT | Filters page by map bounds | ON_OPEN_PANEL_MENU | |
| generateCsvReport | Starts CSV reporting job for Discover session | ON_OPEN_PANEL_MENU | PublishesSavedSearch, PublishesTitle |
| open-change-point-in-ml-app | Open change point chart embeddable in AIOps Labs | ON_OPEN_PANEL_MENU | |
| open-in-anomaly-explorer | Open in Anomaly Explorer | ON_OPEN_PANEL_MENU | |
| open-in-single-metric-viewer | Open in Single Metric Viewer | ON_OPEN_PANEL_MENU | |
| CUSTOM_TIME_RANGE_BADGE | Displays custom time range badge | PANEL_BADGE_TRIGGER | PublishesTimeRange |
| OPEN_FLYOUT_ADD_DRILLDOWN | Create drilldown | ON_OPEN_PANEL_MENU | HasDrilldowns, HasSupportedTriggers |
| OPEN_FLYOUT_EDIT_DRILLDOWN | Edit drilldown | ON_OPEN_PANEL_MENU | HasDrilldowns, HasSupportedTriggers |
| SYNCHRONIZE_MOVEMENT_ACTION | Synchronize maps, so that if you zoom and pan in one map, the movement is reflected in other maps | ON_OPEN_PANEL_MENU | |
| URL_DRILLDOWN | Go to URL | ON_OPEN_PANEL_MENU | |

### Best practices

#### Do not use Embeddables to share Components between plugins
Only create an embeddable if your Component is rendered on a page that persists embeddable state and renders multiple embeddable types. For example, create an embeddable to render your Component on a Dashboard. Otherwise, use a vanilla React Component to share Components between plugins. 

#### Do not use Embeddables to avoid circular plugin dependencies
Break your Component into a Package or another plugin to avoid circular plugin dependencies.

#### Minimal API surface area
Embeddable APIs are accessable to all Kibana systems and all embeddable siblings and parents. Functions and state that are internal to an embeddable including any child components should not be added to the API. Consider passing internal state to child as props or react context.

#### Error handling
Embeddables should never throw. Instead, use [PublishesBlockingError](https://github.com/elastic/kibana/blob/main/src/platform/packages/shared/presentation/presentation_publishing/interfaces/publishes_blocking_error.ts) interface to surface unrecoverable errors. When an embeddable publishes a blocking error, the parent component will display an error component instead of the embeddable Component. Be thoughtful about which errors are surfaced with the PublishesBlockingError interface. If the embeddable can still render, use less invasive error handling such as a warning toast or notifications in the embeddable Component UI.

### Examples 
Examples available at [/examples/embeddable_examples](https://github.com/elastic/kibana/tree/main/examples/embeddable_examples)

Run examples with `pnpm start --run-examples`

#### Embeddable factory examples
Use the following examples to learn how to create new Embeddable types. To access new Embeddable types, create a new dashboard, click "Add panel" and finally select "Embeddable examples".

- [Register a new embeddable type](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/react_embeddables/search/register_search_embeddable.ts)
- [Create an embeddable that responds to Unified search](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/react_embeddables/search/search_react_embeddable.tsx)
- [Create an embeddable that interacts with sibling embeddables](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/react_embeddables/data_table/data_table_react_embeddable.tsx)
- [Create an embeddable that can be by value or by reference](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/react_embeddables/saved_book/saved_book_react_embeddable.tsx)

#### Rendering embeddable examples
Use the following examples to render embeddables in your application. To run embeddable examples, navigate to `http://localhost:5601/app/embeddablesApp`

- [Render a single embeddable](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/react_embeddables/search/search_embeddable_renderer.tsx)
- [Embeddable state management](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/app/state_management_example/state_management_example.tsx)
- [Create a dashboard like application that renders many embeddables and allows users to add and remove embeddables](https://github.com/elastic/kibana/blob/main/examples/embeddable_examples/public/app/presentation_container_example/components/presentation_container_example.tsx)


## Server
Containers, such as Dashboard, incorporate embeddable state in REST APIs and store embeddable state in saved objects.

### REST APIs considerations
Embeddable serialized state requires additional restrictions and planning since it is incorporated into public REST APIs.

#### No breaking changes
Embeddable serialized state can not be modified with breaking changes. Fields can not be deleted or change type. Optional fields can not be changed to required. Optional additive changes are allowed.

#### snake_case
Kibana's REST APIs require snake_case. Therefore, embeddable serialized state must be in snake_case.

#### Avoid duplicating state
Avoid unnecessary information to keep public REST APIs concise. Do not store duplicate information. Derived fields can be created in public when initializing an embeddable.

#### Apply defaults in your schema
POST, PUT, and GET requests should return complete data. Apply defaults in your embeddable schemas by using the `defaultValue` key. 

Any key that has a `defaultValue` should not be wrapped
in a `schema.maybe`, as this will cause the defaults to not be applied at validation time.

When a field is required with a default, instead of failing the request for not supplying a required field, route validation supplies the default value to the handler. 

```
//
// Use this pattern
//
// When route validation recieves "{}", validation passes "{ foo: '' }" to handler
//
const myEmbeddlabeStateSchema = schema: schema.object({
  foo: schema.string({
    defaultValue: ''
  }),
});
```

When a field is optional with a default, route validation does not supply the default value to the handler.

```
//
// Avoid this pattern
//
// When route validation recieves "{}", validation passes "{}" to route handler
//
const myEmbeddlabeStateSchema = schema: schema.object({
  foo: schema.maybe(schema.string({
    defaultValue: ''
  })),
});
```

#### Derive types from schemas
Derive Embeddable state typescript types from REST API schemas to ensure type consistency.

```
//
// Example deriving type MyEmbeddableState from schema myEmbeddlabeStateSchema
//

import type { TypeOf } from '@kbn/config-schema';

const myEmbeddlabeStateSchema = schema: schema.object({
  foo: schema.string(),
});

export type MyEmbeddableState = TypeOf<typeof myEmbeddlabeStateSchema>;
```

```
//
// Example deriving type MyEmbeddableState from function
//

import type { GetDrilldownsSchemaFnType } from '@kbn/embeddable-plugin/server';
import type { TypeOf } from '@kbn/config-schema';

export const getMyEmbeddableSchema = (getDrilldownsSchema: GetDrilldownsSchemaFnType) => {
  return schema.allOf([
    serializedTitlesSchema,
    getDrilldownsSchema(MY_EMBEDDABLE_SUPPORTED_TRIGGERS),
    schema.object({
      foo: schema.string(),
    })
  ])
};

export type MyEmbeddableState = TypeOf<ReturnType<typeof getMyEmbeddableSchema>>;
```

Then, in common and public, replace existing embeddable types with derived types.

```
//
// Example showing how to use derived type when registering embeddable factory in public 
//

import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';
import type { MyEmbeddableState } from '../../server';

export type MyEditorApi = DefaultEmbeddableApi<MyEmbeddableState>; 

export const myEmbeddableFactory: EmbeddablePublicDefinition<
  MyEmbeddableState,
  MyEmbeddableApi
> = {
  type: MY_EMBEDDABLE_TYPE,
  buildEmbeddable: async (initialState) => {
    //
    // initialState passed to Embeddable as MyEmbeddableState
    //
    return {
      api: {
        serializeState: () => {
          // Embeddable serializes state as MyEmbeddableState
          return {
            foo: 'hello world'
          }
        }
      },
      component: mockComponent
    }
  },

```

### Transforms
Transforms decouple REST API state from stored state, allowing embeddables to have one shape for REST APIs and another for storage.
- On read, transformOut is used to convert StoredEmbeddableState and inject references into EmbeddableState.
- On write, transformIn is used to extract references and convert EmbeddableState into StoredEmbeddableState.

**Note:** Transforms are optional and only required when an embeddable has references or a container has stored legacy embeddable state that needs to converted into new schema defined shape.

**Note:** If your embeddable registeres `transformOut`, then you must also register the same function with `embeddablePublicSetup.registerLegacyURLTransform`. Dashboard allows users to share unsaved dashboard changes. This feature stores embeddable state in URLs.

Containers use schemas to
- Include embeddable state schemas in OpenAPI Specification (OAS) documenation.
- Validate embeddable state, failing REST API requests when schema validation fails.

```
embeddableServerSetup.registerEmbeddableServerDefinition(
  'my_embeddable_type',
  {
    title: 'My embeddable',
    getTransforms: (drilldownTransfroms) => ({
      transformIn: (state: EmbeddableState) => {
        return {
          state: convertToStoredState(state),
          references: extractReferences(state)
        };
      },
      transformOut: (state: StoredEmbeddableState, references?: Reference[]): EmbeddableState => {
        return convertAndInjectReferences(state, references);
      },
    }),
    getSchema: (getDrilldownsSchema) => schema: schema.object({
      foo: schema.string(),
    })
  }
});
```

### Panel type migrations (server)

Dashboard and Canvas migrate stored panels from one embeddable type to other types **when they are
read**. The stored saved object is not changed until it is saved with the migrated panel.

- **Registration**: add `getReplacementPanel` to the source type's server definition, passed to
  `registerEmbeddableServerDefinition`. The owner of the source type dispatches to other target types
  itself.
- **Replacement**: `getReplacementPanel(config, savedObjectsClient)` receives one panel's config, as the source
  type's `transformOut` returns it, or the stored config when the type has no `transformOut`. Resolve
  to `{ type, config }` to replace the panel with the given target `type`, or to `undefined` to leave
  it unchanged. Containers await the hook, and run it for the panels of one dashboard or
  workpad concurrently. If `getReplacementPanel` throws or rejects, Dashboard drops the panel with a
  warning (change history logs it on the server, and a restore also returns it to the browser), and Canvas logs a warning and keeps the element as its stored type, so expected failures
  should return `undefined` instead of throwing.
- **Saved objects client**: `savedObjectsClient` is the requesting user's saved objects client. Reads pass
  it: the Dashboard read (public and Dashboard app), Canvas workpad get and resolve, and Dashboard
  change history when it previews, compares or restores a version. Every other caller (dashboard
  search, delete, sanitize, scans, the change history snapshots recorded on create, update and delete,
  and the internal read of a workpad update) passes none, so a replacement that needs to read saved
  objects returns `undefined` there. Create and update responses never replace panels; they return
  what was stored. A restore stores the version as it was and replaces the panels in its response.
- **Validation**: Dashboard validates a migrated panel against its target type's schema, if it has
  one. A migrated panel whose target type has no schema is kept without validation, the same as any
  other panel without a schema: Dashboard REST endpoints drop it, but the Dashboard app keeps it.
  Canvas does not validate panel configs.
- **One step per read**: only the migration for the panel's stored type runs. If the target type also
  has a migration, it does not run until the dashboard is saved with the migrated panel and read
  again. Migrate directly to the final type instead of registering a chain (`A → B` and `B → C`).
- **Lookup**: containers get `getReplacementPanel` from `embeddableStart.getTransforms(type)`, with the
  type's other transforms.

### Panel to store (server)

A panel type can choose the panel that containers store in its place **when they save** it, for
example to store again the panel it replaced on read.

- **Registration**: add `getPanelToStore` to the type's server definition.
- **Choice**: `getPanelToStore(config)` is synchronous and receives the panel config the container
  saves. Return `{ type, config }` to store that panel instead, or `undefined` to store the panel as
  it is.
- **Storing**: Dashboard calls it in transform-in on every create and update (public and Dashboard
  app), before the handler validates the panel. Public routes validate the request body first, so
  there the incoming config must still pass the panel's own schema. Dashboard then validates the
  returned panel with its own type's schema and runs that type's `transformIn`, keeping the panel id
  and grid. The returned panel's type is not asked again.
- **Lookup**: containers get `getPanelToStore` from `embeddableStart.getTransforms(type)`.
