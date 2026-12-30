# @kbn/content-list-mock-data

Mock content, user profiles, and find functions for testing Content List without a backend. See the [Content List developer guide](../../../../../../../docs-dev/content-list/index.md#run-the-examples-locally) for running the stories.

## API

- Use the exported dashboard, visualization, tag, and profile fixtures to exercise rendering and filtering.
- Use `createMockFindItems` to build an in-memory search with filtering, sorting, and pagination. `mockFindDashboards` and `mockFindVisualizations` are preconfigured. These helpers return saved-object-shaped items. Map them to `ContentListItem` before returning them from a base provider.
- Use `mockContentListUserProfilesServices` to resolve IDs from the mock items in Created by columns and filters.

See [the fixture exports](storybook/index.ts) for the available data and helper types.
