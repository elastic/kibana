# @kbn/as-code-export-flyout-component

Shared UI component for exporting as-code state as JSON.

Pass `getFileList` to build several files from the prepared state. With more than one file, the flyout lists them
beside a preview of the selected file, each with its own download and Open in Console request, and the footer
downloads the `document` the caller provides. Each file is told apart by its `downloadName`, or by its `id` when two
files can share a download name. `renderBanner` adds a dismissible banner at the top of the body. With one file, or
without `getFileList`, the flyout shows a single preview as before.

The list's optional props let a caller offer a choice of files. A file with a `groupId` is listed under that group's
header, such as "Data views (3)", after the ungrouped files and in the order of `groups`. A file with `isIncluded`
gets an include checkbox, and a group with such files gets a select-all checkbox, mixed when the group is partly
included. The caller owns `isIncluded` and hears about changes through `onIncludedChange`. An excluded file is dimmed
with an Excluded badge and stays previewable. Selecting a row only previews it, and a checkbox only includes or
excludes. `isLoading` on a file or on the `document` shows a loading state on its preview or on the footer download.
