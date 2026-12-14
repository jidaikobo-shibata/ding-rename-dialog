# DING Rename Dialog

This standalone GNOME Shell 50 add-on keeps the rename dialog visible above other application windows when you use the Desktop Icons NG (DING) extension bundled with Ubuntu 26.04.

[GTK4 Desktop Icons NG](https://extensions.gnome.org/extension/5263/gtk4-desktop-icons-ng-ding/) and the current [upstream DING release on GNOME Extensions](https://extensions.gnome.org/extension/2087/desktop-icons-ng-ding/) already address rename visibility through their own interfaces. This add-on is a workaround specifically for Ubuntu 26.04's bundled DING.

![The rename dialog with the base name of meeting-notes.txt selected](docs/rename-dialog.png)

## Usage

1. Place this repository in your GNOME Shell extensions directory under the name `ding-rename-dialog@jidaikobo.shibata`.
2. Enable Ubuntu's bundled Desktop Icons NG and DING Rename Dialog. Sign out and back in if the new extension does not appear.
3. Select a desktop item and press **F2**. Press **Enter** to confirm or **Esc** to cancel.

## File safety

Renaming requires a supported local filesystem, a folder protected against other users' writes, and a file ID with a high-resolution creation timestamp. Network mounts, unrecognized filesystem types, and folder paths containing symbolic links are rejected. The add-on creates a private staging directory before moving the file.

**Overwrite risk.** If another process creates an item between GIO's destination check and the move, that item can be overwritten. This applies to both the new name and the original name during recovery. An interrupted or failed recovery can leave the file in a hidden `.ding-rename-…` directory beside the original. Successful renames are outside Nautilus's undo history.

[GPL-3.0-only](LICENSE). The dialog was adapted from a local version of [Desktop Icons NG](https://gitlab.com/rastersoft/desktop-icons-ng) on December 13, 2026.
