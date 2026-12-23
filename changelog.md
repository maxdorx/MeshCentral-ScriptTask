# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Known Issues]
- Please submit issues via [GitHub](https://github.com/maxdorx/MeshCentral-ScriptTask/issues).

## [2.2.1] - 2026-12-23
Security update. Restart MeshCentral after this update, so agents get the new agent module.
### Security
- The agent module accepts jobs only from the MeshCentral server.
### Fixed
- Jobs from version 0.0.20 that still wait for a device start after an upgrade with MongoDB.

## [2.2.0] - 2026-12-23
### Added
- Select several scripts under **Scripts**, or several runs under **Activity**, and delete them at once. Scripts and runs with waiting or running devices are kept.
- **Delete** on the page of a finished run.
### Changed
- **Last run** of a script stays correct after its results are deleted.
### Fixed
- Results past the retention time are deleted one whole run at a time. Before, a run could lose part of its results.
- **Clear activity** also ends jobs of devices that were deleted from MeshCentral, and says how many runs were kept.

## [2.1.0] - 2026-12-23
### Added
- **Save results** for each run and schedule: all results, or only failures. With **Only failures**, successful devices are still counted and listed, but their output is not saved.
- **Clear activity** in Settings deletes all finished runs. Runs with waiting or running devices are kept.
### Changed
- Skipped devices are saved as a list on the run instead of one result each, so frequent schedules need much less space.
### Fixed
- Devices that were deleted from MeshCentral no longer keep a run waiting.

## [2.0.1] - 2026-12-23
### Changed
- Changing a schedule to skip offline devices, or deleting it, also cancels its devices that still wait from earlier runs.
- For a script that restarts the computer, the Run dialog starts with **Skip** for offline devices, so nobody gets a late restart.
### Fixed
- The buttons to run, pause, edit and delete a schedule were missing when one of its devices was deleted from MeshCentral.
- Saving only the details of a script, such as the time limit, no longer adds an entry under **Versions**. The list is shown when the code has at least one earlier version.

## [2.0.0] - 2026-12-23
Restart MeshCentral after this update. Scripts, variables, active schedules and results are converted on the first start. Make a backup of the database first: version 1 cannot read schedules from version 2.
### Changed
- New pages: **Scripts**, **Activity**, **Schedules** and **Settings**.
- **Run** opens a dialog with steps: devices, values, when, review. Only devices that can run the script are listed.
- Devices can be chosen one by one, by device group or by tag. Schedules for a group or tag include devices that are added later.
- Results are grouped by run, with a count for each status. Failed devices can be run again without repeating the others.
- A schedule is one line, with its next run and last result.
- The "Shared" folder is gone. A folder is optional.
- Pausing a schedule stops new runs. Devices that already wait are canceled on the page of their run.
- A schedule runs with the rights of the user who saved it last. It stops, and shows why, if that account is deleted or may no longer run scripts.
### Added
- **ScriptTask** tab on the page of each device, with its results and **Run a script**.
- Values that a script asks for each time it runs: text, number, list or password. Passwords are never shown and are removed from the run when it ends.
- Description, time limit and earlier versions for each script.
- Email when a run ends, through the mail server that is set up in MeshCentral.
- Settings for the time limit, offline devices and how long results are kept.
### Fixed
- Results appear on the page at once for every user, not only for user administrators.

## [1.1.0] - 2026-12-23
Restart MeshCentral after this update, so agents get the new agent module.
### Fixed
- Text between two `#` characters, such as a `#### Title ####` comment, was replaced with `VAR_NOT_FOUND`, which could break the script. Only variable names like `#SITE#` are replaced now.
- A script that ends with an exit code other than 0 is shown as **Error**. Before, most exit codes were ignored.
- A script no longer runs twice when the device restarts or loses its connection. It is shown as **Interrupted** and is not started again.
### Added
- Results show the full output, the error text and the exit code. Before, the output was dropped when there was an error.
- Time limit for every run, 1 hour by default and up to 24 hours. After that the script and every program it started are stopped. Existing schedules get 24 hours.
- **Stop running** in the Queue stops the script on the device. Before, it only stopped sending the job again.

## [1.0.18] - 2026-12-23
### Fixed
- The name of the selected script or folder was shown too large and in grey.
- A selected folder no longer repeats its own name as its location.

## [1.0.17] - 2026-12-23
### Fixed
- The ScriptTask icon in the side menu was blank in the classic interface.

## [1.0.16] - 2026-12-22
### Fixed
- The page no longer flashes white or redraws when you open it. It appears once, in the current theme, and opens faster because the theme files are not downloaded again each time.

## [1.0.15] - 2026-12-22
### Changed
- The menu order no longer depends on which plugin loads first: My Devices, Security, Inventory, ScriptTask.

## [1.0.14] - 2026-12-22
### Changed
- Table columns are as wide as their data. Long values are shortened and show their full text on hover.

## [1.0.13] - 2026-12-17
### Changed
- Follow MeshCentral's own look: the page uses MeshCentral's stylesheets, so headings, buttons, tables, dialogs and fonts match the classic or modern UI, the selected theme and night mode, including live theme changes.
- Show a single **ScriptTask** heading in place of "My Server Plugins - ScriptTask", without the back button.
### Fixed
- Reopen ScriptTask after sign-in when it was the last plugin page open, and open My Devices if the plugin page would otherwise be blank.
- Only ScriptTask is highlighted in the menu; My Server and other plugins are no longer marked as selected.

## [1.0.12] - 2026-11-23
### Fixed
- Filter Queue by the selected script, with an All scripts control for the full fleet queue.

## [1.0.11] - 2026-11-23
### Added
- Group schedules in Deployments, with per-device results and controls to pause, resume, edit schedules, and retry failed devices.
- Inspect all visible unfinished jobs in Queue, including older records. Cancel waiting jobs or stop retrying dispatched jobs.
- Set an optional expiration for Run now jobs that have not been sent.

## [1.0.10] - 2026-11-23
### Added
- Select individual schedules or all schedules shown and delete them together.
- Clear all selected devices in the Run tab, including devices hidden by filters.

### Fixed
- Keep the Select visible device checkbox in sync with the current selection.

## [1.0.9] - 2026-10-23
### Fixed
- Allow scripts stored directly in Shared to be renamed and deleted.
- Restrict root protection to the Shared folder itself instead of every item whose path is Shared.

## [1.0.8] - 2026-10-23
### Fixed
- Use a stable installer URL because MeshCentral retains the download URL from the currently installed plugin record during upgrades.
- Refresh the 1.0.4 through 1.0.7 installer aliases with the current package so installations using the earlier version-specific URLs can upgrade in place.
- Preserve plugin data and history by repairing the normal Upgrade path without requiring an uninstall.

## [1.0.7] - 2026-10-23
### Fixed
- Wait for MeshCentral's browser connection to become ready before requesting dashboard data or sending actions.
- Retry connection-dependent requests instead of leaving the script library stuck on Loading.
- Namespace the dialog container so MeshCentral and Bootstrap modal styles cannot hide ScriptTask dialogs.

## [1.0.6] - 2026-10-22
### Improved
- Compact the selected-script header and primary navigation to preserve working space.
- Combine device search, group, online, selection, and count controls into one toolbar.
- Let the device list fill the available panel height and reduce row padding for denser fleet views.
- Show more result rows in the available space without changing output detail or retention.

## [1.0.5] - 2026-10-22
### Fixed
- Keep desktop scrolling inside the plugin panels so the toolbar and MeshCentral heading remain visible.
- Paginate result history with 25, 50, or 100 rows per page and show newest activity first.
- Collapse long command output by default while keeping a useful result summary visible.

## [1.0.4] - 2026-10-22
### Fixed
- Use a version-specific installer ZIP so GitHub's raw-file cache cannot serve an older plugin build for a newer manifest.

## [1.0.3] - 2026-10-22
### Fixed
- Synchronize the embedded interface with MeshCentral's active theme stylesheet and Bootstrap color variables.
- Follow live theme changes for backgrounds, panels, controls, borders, text, status colors, and accent contrast.
- Use the parent MeshCentral font and retain standalone colors only as compatibility fallbacks.

## [1.0.2] - 2026-10-22
### Fixed
- Remove the duplicate in-page ScriptTask heading and normalize the host heading size.
- Preserve keyboard focus and caret position while filtering devices or results.
- Require a script selection before showing or exporting result history.

## [1.0.1] - 2026-10-22
### Fixed
- Match the proven MeshCentral Inventory plugin manifest and release-package format.
- Use MeshCentral's shared server-plugin page for the top-level ScriptTask tab.
- Allow the server plugin page to render through `goPlugin` without the legacy per-device query parameter.
- Declare the tested MeshCentral 1.2.5 compatibility floor and provide an installer-ready ZIP.

## [1.0.0] - 2026-10-22
### Added
- A standalone top-level ScriptTask workspace instead of a per-device plugin tab.
- Fleet device selection with search, device-group filtering, online filtering, Run Now, and scheduling.
- Unified results, schedules, variables, JSON output formatting, and server-generated CSV export.
- Responsive light/dark UI and in-page dialogs compatible with MeshCentral 1.3.0.
- MeshCentral plugin permissions for viewing, running, editing, and variable management.
- Domain scoping and server-side validation of target-device rights.

### Fixed
- Legacy dialogs that no longer opened on current MeshCentral releases.
- Duplicate schedule query conditions, single-node schedule creation, Bash normalization, and duplicate NeDB callbacks.
- Script download path validation and agent job/script validation.

## [0.0.20] - 2025-01-08
### Fixed
- Merge PR fixing MeshCentral 1.1.35+ compatibility

## [0.0.19] - 2024-02-07
### Fixed
- Merge PR fixing scroll bars and Powershell execution policy

## [0.0.18] - 2022-03-12
### Fixed
- Compatibility with MeshCentral => 0.9.98 (promise requirement removed from MeshCentral, nedb moved to @yetzt/nedb)

## [0.0.17] - 2021-10-07
### Fixed
- Compatibility with MeshCentral > 0.9.7

## [0.0.16] - 2021-05-18
### Fixed
- Drag/drop scripts between folders

## [0.0.15] - 2020-03-07
### Fixed
- Prevent race condition with conflicting plugins changing the app views directory by using absolute paths

## [0.0.14] - 2020-02-28
### Added
- Add new script from ScriptTask plugin without dragging/uploading an existing script
- Variables introduced. Supports global, script, mesh, and node level. Overridden in that order.

## [0.0.13] - 2020-02-15
### Fixed
- Folder rename function now working as intended
- Removed ability to "edit" folders as if they were a script

## [0.0.12] - 2020-02-14
### Fixed
- Rename function broke when filetype tags were added

## [0.0.11] - 2020-01-24
### Added
- Advanced selection of nodes based on mesh and tag membership

## [0.0.10] - 2020-01-02
### Fixed
- Removed logging to MeshCentral events DB for each script run / refresh event (causing events file to grow quickly and crash NeDB instances)

## [0.0.9] - 2019-12-24
### Fixed
- Native Powershell scripts now run correctly on more versions of Linux/MacOS

## [0.0.8] - 2019-12-23
### Fixed
- Force strip carriage returns from bash scripts

## [0.0.7] - 2019-12-23
### Fixed
- Some versions of Linux don't default the agents root to the MeshAgent's directory. Added path detection for a safe temp zone. Thanks /u/Reverent for the assist in debugging that one!

## [0.0.6] - 2019-12-23
### Added
- Status return of a script as success/failure if the script does not produce output
- Endpoint debugging toggle via console (plugin scripttask debug)
### Fixed
- Made some endpoint calls a little safer with try/catch to stop errors from killing the process

## [0.0.5] - 2019-12-22
### Added
- NeDB support
### Fixed
- CSS call looking for mapping file removed
- Date/time select on schedule screen might not have had the correct mimetype, thus not appeared in some instances

## [0.0.4] - 2019-12-22
### Added
- Script type identifier to the script tree view
### Fixed
- Prevent catch-up jobs from running every minute on long running schedules when a node is offline for a period of time.
- Check for scheduled jobs 1 minute in the future to prevent schedules running 1 minute behind intended time.

## [0.0.3] - 2019-12-20
### Fixed
- Typo causing installs to think Mongo is not in use

## [0.0.2] - 2019-12-20
### Added
- Suppressed errors and made a nice error message for those without MongoDB (currently unsupported)

## [0.0.1] - 2019-12-20
### Added
- Released initial version
