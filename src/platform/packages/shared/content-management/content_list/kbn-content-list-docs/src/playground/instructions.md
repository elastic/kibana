# Content List Playground

Build a list with the checkboxes on the left. **Preview** shows the result with mock data and the generated JSX below the list.

## How a list fits together

| Component | Purpose |
|---|---|
| `ContentListProvider` | Connects the list to a data source and holds state such as search, sorting, and selection. |
| `ContentList` | Arranges the list sections and shows an empty prompt when the source has no items. The default prompt uses the provider's singular and plural labels. |
| `ContentListToolbar` | Shows search, filters, and bulk actions for selected rows. |
| `ContentListTable` | Renders items in configurable columns, including row actions. |
| `ContentListFooter` | Shows pagination and page-size controls when pagination is enabled. |

The provider wraps the list. The toolbar, table, and footer go inside `ContentList` and read their state from the provider.
