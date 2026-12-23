# MeshCentral ScriptTask

ScriptTask runs scripts on many [MeshCentral](https://github.com/Ylianst/MeshCentral) devices at once, now or on a schedule. It supports PowerShell, Windows Batch and Bash, and keeps the output, error text and exit code of every device.

## Requirements

- MeshCentral 1.2.5 or newer
- Plugins enabled in MeshCentral:

```json
"plugins": {
  "enabled": true
}
```

Install with this plugin configuration URL:

```text
https://raw.githubusercontent.com/ryanblenis/MeshCentral-ScriptTask/master/config.json
```

Restart MeshCentral after installation or upgrade. ScriptTask then appears in the main navigation bar, after My Devices, Security and Inventory if those plugins are installed. The page follows MeshCentral's classic or modern UI, including the selected theme and night mode.

## Pages

- **Scripts**: all scripts with their last result. Select a script to edit it, or **Run** to start it.
- **Activity**: every run, with the result for each device. Retry failed devices, cancel a run or export it as CSV.
- **Schedules**: repeating and one-time schedules with their next run and last result.
- **Settings**: defaults, email and variables.

Each device also has a **ScriptTask** tab under **Plugins** on its own page.

## Run a script

1. Select **Run** next to the script.
2. Choose devices, device groups or tags. Only devices that can run the script are listed.
3. Enter the values the script asks for, if any.
4. Choose now, a set time or a repeating schedule. You can also set the time limit, what happens with offline devices, which results are saved, and whether an email is sent.
5. Check the summary and start.

| Status | Meaning |
| --- | --- |
| Succeeded | The script ended with exit code 0 and wrote no errors. |
| Failed | The script ended with another exit code or wrote to the error stream. |
| Timed out | The script was stopped at the time limit, together with the programs it started. |
| Interrupted | The device or its agent restarted before the script finished. The script is not started again. |
| Waiting | The device is offline. The script starts when it reconnects. |
| Skipped | The device was offline, or did not come online in time. |
| Canceled | A user canceled the run. |

Schedules for a device group or tag include devices that are added later. A schedule runs with the rights of the user who saved it last. Changing a schedule to skip offline devices, or deleting it, cancels its devices that still wait from earlier runs.

## Values and variables

Write `#NAME#` in capital letters in a script to ask for a value each time it runs. In the script's details you can set the question, a default and the kind: text, number, list or password. Passwords are not shown again and are removed from a run when it ends. A schedule keeps its password in the MeshCentral database until the schedule is deleted.

Values that are the same for many runs can be saved as variables in **Settings**. If a variable is set more than once, the most specific one applies: device, then device group, then script, then all devices. A name without a value is replaced with `VAR_NOT_FOUND`. Other text between two `#` characters, such as comments and color codes, is not changed.

## Email

ScriptTask uses the mail server from MeshCentral's `config.json` (`smtp`, `sendgrid` or `sendmail`). Set the address in **Settings** and select **Send test email** to check it. Emails list the failed devices and their exit codes, but no output.

## Access control

ScriptTask adds four permissions, which can be set for users and user groups:

| Permission | Allows | Default |
| --- | --- | --- |
| View ScriptTask | See scripts, results and schedules | Allowed |
| Run scripts | Run and schedule scripts | Allowed |
| Manage scripts | Create, edit and delete scripts | Denied |
| Manage settings and variables | Change settings, email and variables | Denied |

Results are only shown for devices the user can see. A script only runs on devices where the user has remote-command rights and terminal access is not blocked. A schedule can be changed by its owner and by users who can see all its devices.

## Storage

- Data is kept in `meshcentral-data/plugin-scripttask.db` (NeDB) or in the `plugin_scripttask` collection (MongoDB), separately for each MeshCentral domain.
- Results are kept for 90 days. This can be changed in **Settings**, where **Clear activity** deletes all finished runs.
- For schedules that run often, set **Save results** to **Only failures**. Successful devices are still counted and listed, but their output is not saved.
- The script and output files on a device are removed after each run. Output of more than 512 KB is shortened.

## Upgrade from version 0.0.20 or older

Scripts, variables, active schedules and results are converted when MeshCentral starts. Make a backup of the database first, because older versions cannot read the converted schedules.

## Safety notes

Scripts execute with the MeshAgent service account's privileges, which are commonly administrative/root. Give the **Run scripts** permission only to administrators, and try a new script on a few devices first.

## Supported databases and platforms

NeDB and MongoDB are supported. Batch runs on Windows, Bash on macOS and Linux, and PowerShell on Windows and on macOS and Linux devices with PowerShell 7.
