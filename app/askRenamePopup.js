/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2019 Sergio Costas (rastersoft@gmail.com)
 * Based on code original (C) Carlos Soriano
 *
 * Modified on 2026-12-13 for DING Rename Dialog.
 * Extracted the GTK dialog and added rename failure recovery.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
/* exported AskRenamePopup, installKeyboardRename, requestShutdown */
'use strict';
const Atk = imports.gi.Atk;
// Load GTK 3 before Gdk so GJS selects the matching Gdk typelib.
const Gtk = imports.gi.Gtk;
const Gdk = imports.gi.Gdk;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const DesktopIconsUtil = imports.desktopIconsUtil;
const Gettext = imports.gettext.domain('ding');
const SignalManager = imports.signalManager;

const _ = Gettext.gettext;
const DEFAULT_WIDTH = 440;
const WINDOW_MARGIN = 64;
const ENTRY_PADDING = 56;
const ID_ATTRIBUTES = 'id::file,time::created,time::created-nsec';
const LOCAL_FILESYSTEMS = new Set([
    'btrfs', 'ext2', 'ext3', 'ext3/ext4', 'ext4', 'f2fs', 'tmpfs', 'xfs', 'zfs',
]);
const MOVE_FLAGS = Gio.FileCopyFlags.NOFOLLOW_SYMLINKS | Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE;
let pendingRename = null;
let stopping = false;

function requestShutdown(stop) {
    if (stopping)
        return;

    stopping = true;
    if (pendingRename)
        pendingRename.then(stop, stop);
    else
        stop();
}

function installKeyboardRename(DesktopManager) {
    const prototype = DesktopManager.prototype;
    const selected = prototype.selected;
    const keyPress = prototype.onKeyPress;
    const keyRelease = prototype.onKeyRelease;
    const keyboardTargets = new WeakMap();
    const arrows = [Gdk.KEY_Left, Gdk.KEY_Right, Gdk.KEY_Up, Gdk.KEY_Down];
    const modifiers = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.SHIFT_MASK | Gdk.ModifierType.MOD1_MASK;

    function rememberKeyboardTarget(manager, event) {
        keyboardTargets.delete(manager);
        if (manager._popupCounter !== 0 || (event.get_state()[1] & modifiers))
            return;

        const selection = manager.getCurrentSelection(false);
        if (selection?.length !== 2)
            return;

        const target = selection.find(item => item.isKeyboardSelected && !item.isSelected);
        const anchor = selection.find(item => item.isSelected && !item.isKeyboardSelected);
        if (target && anchor)
            keyboardTargets.set(manager, {target, anchor});
    }

    prototype.selected = function (...args) {
        keyboardTargets.delete(this);
        return selected.apply(this, args);
    };

    prototype.onKeyRelease = function (event, ...args) {
        const handled = keyRelease.call(this, event, ...args);
        if (arrows.includes(event.get_keyval()[1]))
            rememberKeyboardTarget(this, event);
        return handled;
    };

    prototype.onKeyPress = function (window, event, grid) {
        const key = event.get_keyval()[1];
        if (key === Gdk.KEY_F2 && this._popupCounter === 0 && !(event.get_state()[1] & modifiers)) {
            const remembered = keyboardTargets.get(this);
            const selection = remembered && this.getCurrentSelection(false);
            if (selection?.length === 2 && selection.includes(remembered.target) &&
                selection.includes(remembered.anchor) && remembered.target.isKeyboardSelected &&
                !remembered.target.isSelected && remembered.anchor.isSelected &&
                !remembered.anchor.isKeyboardSelected && remembered.target.canRename) {
                keyboardTargets.delete(this);
                this.doRename(remembered.target, false);
                return true;
            }
        }

        if (key !== Gdk.KEY_F2 && !arrows.includes(key))
            keyboardTargets.delete(this);
        const handled = keyPress.call(this, window, event, grid);
        if (key === Gdk.KEY_Home || key === Gdk.KEY_End)
            rememberKeyboardTarget(this, event);
        return handled;
    };
}

if (ARGV.includes('-E')) {
    // The popup is imported while DING is bootstrapping. Wait until the
    // desktop manager and any preview bindings are fully loaded.
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        installKeyboardRename(imports.desktopManager.DesktopManager);
        return GLib.SOURCE_REMOVE;
    });
}

function fileIdentity(file) {
    try {
        const info = file.query_info(ID_ATTRIBUTES, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        const id = info.get_attribute_string('id::file');
        if (!id || !info.has_attribute('time::created') || !info.has_attribute('time::created-nsec'))
            return null;
        return `${id}:${info.get_attribute_uint64('time::created')}:${info.get_attribute_uint32('time::created-nsec')}`;
    } catch {
        return null;
    }
}

function requireTrustedParent(parent) {
    const localRequired = _('Rename requires a supported local filesystem. Network and unknown filesystems are not supported.');
    const privateRequired = _('Rename requires a folder that other users cannot modify.');
    if (!parent?.is_native())
        throw new Error(localRequired);

    const uid = new Gio.Credentials().get_unix_user();
    const folders = [];
    for (let folder = parent; folder; folder = folder.get_parent())
        folders.push(folder);

    for (const folder of folders.reverse()) {
        const info = folder.query_info('standard::type,unix::uid,unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        if (info.get_file_type() === Gio.FileType.SYMBOLIC_LINK)
            throw new Error(_('Rename is unavailable when the folder path contains a symbolic link.'));
        if (info.get_file_type() !== Gio.FileType.DIRECTORY || !info.has_attribute('unix::uid') ||
            !info.has_attribute('unix::mode'))
            throw new Error(privateRequired);

        // A native path can be on a network mount, and GIO's remote flag
        // alone does not identify every network or user-space filesystem.
        const filesystem = folder.query_filesystem_info('filesystem::type,filesystem::remote', null);
        if (filesystem.get_attribute_boolean('filesystem::remote') ||
            !LOCAL_FILESYSTEMS.has(filesystem.get_attribute_string('filesystem::type')))
            throw new Error(localRequired);

        const owner = info.get_attribute_uint32('unix::uid');
        const mode = info.get_attribute_uint32('unix::mode');
        // A sticky ancestor such as /tmp still protects a trusted owner's
        // subdirectory. The file's immediate parent must also protect new names.
        const sharedWrite = (mode & 0o022) !== 0;
        const protectedAncestor = !folder.equal(parent) && (mode & 0o1000) !== 0;
        if ((owner !== uid && owner !== 0) || (sharedWrite && !protectedAncestor))
            throw new Error(privateRequired);
    }
}

function moveFile(source, destination) {
    // GIO checks for an existing destination. The local backend's subsequent
    // rename is separate from that check, including when restoring the source.
    return new Promise((resolve, reject) => {
        source.move_async(destination, MOVE_FLAGS, GLib.PRIORITY_DEFAULT, null, null, (file, result) => {
            try {
                file.move_finish(result);
                resolve();
            } catch (error) {
                reject(error);
            }
        });
    });
}

class RenameRecoveryError extends Error {
    constructor(staged) {
        const message = _('Could not restore the item. It is preserved at %s.');
        super(message.replace('%s', () => staged.get_parse_name()));
    }
}

async function renameVerified(source, name, identity) {
    const parent = source.get_parent();
    requireTrustedParent(parent);
    const destination = parent.get_child_for_display_name(name);
    const staging = parent.get_child(`.ding-rename-${GLib.uuid_string_random()}`);
    if (GLib.mkdir(staging.get_path(), 0o700) !== 0)
        throw new Error(_('Could not create a private folder for the rename.'));
    const staged = staging.get_child(source.get_basename());
    let needsRestore = false;
    try {
        await moveFile(source, staged);
        needsRestore = true;
        if (fileIdentity(staged) !== identity)
            throw new Error(_('The original item has been replaced.'));
        requireTrustedParent(parent);
        await moveFile(staged, destination);
        needsRestore = false;
    } catch (error) {
        if (needsRestore) {
            try {
                requireTrustedParent(parent);
                await moveFile(staged, source);
                needsRestore = false;
            } catch {
                throw new RenameRecoveryError(staged);
            }
        }
        throw error;
    } finally {
        if (!needsRestore) {
            try {
                requireTrustedParent(parent);
                staging.delete(null);
            } catch (error) {
                console.warn(`DING Rename Dialog: could not remove temporary directory: ${error.message}`);
            }
        }
    }
}

var AskRenamePopup = class extends SignalManager.SignalManager {
    constructor(extensionManager, fileItem, allowReturnOnSameName, closeCB) {
        super();
        this._extensionManager = extensionManager;
        this._closeCB = closeCB;
        this._allowReturnOnSameName = allowReturnOnSameName;
        this._originalName = fileItem.fileName;
        this._originalFile = fileItem.file;
        this._originalIdentity = fileIdentity(this._originalFile);
        this._sourceAvailable = this._originalIdentity !== null;
        this._pending = false;
        this._recoveryRequired = false;
        this._nameCheck = null;
        // The trailing spaces use DING's existing Wayland dialog handling:
        // keep above desktop/application windows and hide from the window list.
        // The third space identifies this dialog for focus restoration (focus.js).
        // Do not parent this window to the always-lowered desktop window.
        this._window = new Gtk.Dialog({
            title: _('Rename') + '   ',
            application: extensionManager.mainApp,
            resizable: true,
            window_position: Gtk.WindowPosition.CENTER,
        });
        let contentBox = new Gtk.Grid({
            row_spacing: 6,
            column_spacing: 6,
            margin: 10,
        });
        this._window.get_content_area().add(contentBox);
        let label = new Gtk.Label({
            label: fileItem.isDirectory ? _('Folder name') : _('File name'),
            justify: Gtk.Justification.LEFT,
            halign: Gtk.Align.START,
        });
        contentBox.attach(label, 0, 0, 2, 1);
        this._textArea = new Gtk.Entry({hexpand: true, width_chars: 1});
        this._textArea.text = fileItem.fileName;
        this._textArea.get_accessible().add_relationship(Atk.RelationType.LABELLED_BY, label.get_accessible());
        contentBox.attach(this._textArea, 0, 1, 2, 1);
        this._error = new Gtk.Label({
            halign: Gtk.Align.START,
            wrap: true,
            max_width_chars: 45,
            no_show_all: true,
        });
        this._error.get_style_context().add_class('error');
        this._error.get_accessible().set_role(Atk.Role.ALERT);
        contentBox.attach(this._error, 0, 2, 2, 1);
        this._cancelButton = this._window.add_button(_('Cancel'), Gtk.ResponseType.CANCEL);
        this._button = this._window.add_button(
            allowReturnOnSameName ? _('OK') : _('Rename'), Gtk.ResponseType.OK);
        this.connectSignal(this._window, 'response', (_window, response) => {
            if (response === Gtk.ResponseType.OK) {
                this._do_rename();
            } else {
                this._dismiss();
            }
        });
        this.connectSignal(this._textArea, 'changed', () => {
            if (this._sourceAvailable)
                this._error.hide();
            this._validate();
        });
        this.connectSignal(this._textArea, 'activate', this._do_rename.bind(this));
        this.connectSignal(this._window, 'delete-event', () => {
            this._dismiss();
            return true;
        });
        this.connectSignal(this._window, 'destroy', this._cleanAll.bind(this));
        this._extensionManager.showPopup();
        this._window.set_default_response(Gtk.ResponseType.OK);
        this._button.get_style_context().add_class('suggested-action');
        this._validate();
        if (!this._originalIdentity)
            this._showSourceError();
        const display = this._window.get_display();
        const sourceWindow = fileItem.container?.get_window();
        const monitor = (sourceWindow ? display.get_monitor_at_window(sourceWindow) : null) ??
            display.get_primary_monitor() ?? display.get_monitor(0);
        this._updateSizeLimit(monitor, fileItem._grid?.gridGlobalRectangle);
        const [textWidth] = this._textArea.create_pango_layout(fileItem.fileName).get_pixel_size();
        this._window.set_default_size(Math.min(Math.max(DEFAULT_WIDTH, textWidth + ENTRY_PADDING),
            this._widthLimit ?? DEFAULT_WIDTH), -1);
        // Wayland does not always send a configure event for a move between
        // outputs with the same scale, or when a panel changes the work area.
        this._sizeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._refreshSizeLimit(display);
            return GLib.SOURCE_CONTINUE;
        });
        this._window.show_all();
        this._window.present();
        this._textArea.grab_focus_without_selecting();
        const {offset} = DesktopIconsUtil.getFileExtensionOffset(fileItem.fileName, {isDirectory: fileItem.isDirectory});
        this._textArea.select_region(0, Array.from(fileItem.fileName.slice(0, offset)).length);
    }

    _refreshSizeLimit(display) {
        const surface = this._window.get_window();
        const monitor = surface && display.get_monitor_at_window(surface);
        if (!monitor)
            return;

        const grid = this._extensionManager._desktops?.find(desktop => {
            const window = desktop._window?.get_window();
            return window && display.get_monitor_at_window(window) === monitor;
        });
        if (this._updateSizeLimit(monitor, grid?.gridGlobalRectangle)) {
            const [width, height] = this._window.get_size();
            if (width > this._widthLimit || height > this._heightLimit)
                this._window.resize(Math.min(width, this._widthLimit), Math.min(height, this._heightLimit));
        }
    }

    _updateSizeLimit(monitor, gridArea) {
        if (!monitor)
            return false;

        const workArea = monitor.get_workarea();
        // DING's grid excludes space reserved by GNOME Shell for panels and docks.
        const width = Math.max(1, Math.min(workArea.width, gridArea?.width || workArea.width) - WINDOW_MARGIN);
        const height = Math.max(1, Math.min(workArea.height, gridArea?.height || workArea.height) - WINDOW_MARGIN);
        if (width === this._widthLimit && height === this._heightLimit)
            return false;

        this._widthLimit = width;
        this._heightLimit = height;
        const geometry = new Gdk.Geometry();
        geometry.max_width = width;
        geometry.max_height = height;
        this._window.set_geometry_hints(null, geometry, Gdk.WindowHints.MAX_SIZE);
        return true;
    }

    _cleanAll() {
        this._closed = true;
        this._cancelNameCheck();
        GLib.source_remove(this._sizeTimer);
        this.disconnectAllSignals();
        this._extensionManager.hidePopup();
        this._closeCB();
    }

    updateFileItem(fileItem) {
        if (this._closed || this._recoveryRequired) {
            return;
        }
        this._sourceAvailable = Boolean(fileItem && this._matchesOriginal(fileItem.file));
        if (fileItem && !this._sourceAvailable && !this._pending)
            this._showSourceError();
        // Refreshing icons must not discard the text, selection or dialog.
        this._validate();
    }

    _matchesOriginal(file) {
        return this._originalIdentity !== null && this._originalFile.equal(file) &&
            fileIdentity(file) === this._originalIdentity;
    }

    _showSourceError() {
        this._error.label = this._originalIdentity
            ? _('The original item is no longer available.')
            : _('Could not verify the original item. A file ID and creation timestamp are required.');
        this._error.show();
    }

    _cancelNameCheck() {
        const check = this._nameCheck;
        this._nameCheck = null;
        check?.cancellable?.cancel();
    }

    _validate() {
        const text = this._textArea.text;
        const valid = !stopping && !this._pending && this._sourceAvailable &&
            text !== '' && text !== '.' && text !== '..' && !text.includes('/');
        if (!valid || text === this._originalName) {
            this._cancelNameCheck();
            this._button.sensitive = Boolean(valid && this._allowReturnOnSameName);
            return;
        }

        if (this._nameCheck?.text === text) {
            this._button.sensitive = this._nameCheck.available;
            return;
        }

        this._cancelNameCheck();
        this._button.sensitive = false;
        const check = {text, available: false, submit: false, cancellable: new Gio.Cancellable()};
        this._nameCheck = check;
        try {
            const destination = this._originalFile.get_parent().get_child_for_display_name(text);
            destination.query_info_async('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                GLib.PRIORITY_DEFAULT, check.cancellable, (file, result) => {
                    let error;
                    try {
                        file.query_info_finish(result);
                    } catch (queryError) {
                        error = queryError;
                    }
                    this._finishNameCheck(check, error);
                });
        } catch (error) {
            this._finishNameCheck(check, error);
        }
    }

    _finishNameCheck(check, error) {
        if (this._closed || this._nameCheck !== check)
            return;

        check.cancellable = null;
        check.available = error?.matches?.(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND) ?? false;
        if (error && !check.available && !this._error.visible) {
            this._error.label = `${_('Could not check the new name.')} ${error.message}`;
            this._error.show();
        }

        this._validate();
        if (check.submit && this._button.sensitive)
            this._do_rename();
    }

    _do_rename() {
        this._validate();
        if (this._nameCheck?.cancellable) {
            this._nameCheck.submit = true;
            return;
        }
        if (!this._button.sensitive)
            return;

        if (!this._matchesOriginal(this._originalFile)) {
            this._sourceAvailable = false;
            this._showSourceError();
            this._validate();
            return;
        }
        const name = this._textArea.text;
        if (this._originalName === name) {
            this._dismiss();
            return;
        }

        this._pending = true;
        this._textArea.editable = false;
        this._cancelButton.sensitive = false;
        this._error.hide();
        this._validate();

        pendingRename = renameVerified(this._originalFile, name, this._originalIdentity);
        pendingRename.then(
            () => this._finishRename(),
            error => this._finishRename(error));
    }

    _finishRename(error) {
        pendingRename = null;
        this._pending = false;
        if (this._closed)
            return;
        if (!error) {
            this._dismiss();
            return;
        }

        if (stopping)
            console.warn(`DING Rename Dialog: ${error.message}`);
        // Keep the recovery location visible until the user dismisses it.
        this._recoveryRequired = error instanceof RenameRecoveryError;
        this._sourceAvailable = !this._recoveryRequired && this._matchesOriginal(this._originalFile);
        this._textArea.editable = !this._recoveryRequired;
        this._cancelButton.sensitive = true;
        this._error.selectable = this._recoveryRequired;
        this._error.label = `${_('Could not rename the item.')} ${error.message}`;
        this._error.show();
        this._validate();
        this._textArea.grab_focus_without_selecting();
    }

    closeWindow() {
        if (this._closed || this._pending || this._recoveryRequired)
            return;

        // DING can apply a snapshot collected while the source was staged.
        if (this._matchesOriginal(this._originalFile)) {
            this._sourceAvailable = true;
            this._validate();
            return;
        }

        this._dismiss();
    }

    _dismiss() {
        if (this._closed || this._pending)
            return;

        this._closed = true;
        this._window.destroy();
    }
};
