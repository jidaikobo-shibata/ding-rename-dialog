// SPDX-License-Identifier: GPL-3.0-only

import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class RenameFocus {
    constructor(ding) {
        this._ding = ding;
        this._restoreId = 0;
        this._rememberDesktop();
        this._focusId = global.display.connect('notify::focus-window', () => this._rememberDesktop());
        this._mapId = global.window_manager.connect_after('map', (_manager, actor) => this._watch(actor.get_meta_window()));
    }

    destroy() {
        global.display.disconnect(this._focusId);
        global.window_manager.disconnect(this._mapId);
        this._unwatch();
        if (this._restoreId)
            GLib.source_remove(this._restoreId);
    }

    _desktopWindows() {
        return this._ding.data?.x11Manager?._windowList?.filter(window => window.customJS_ding?.keepAtBottom) ?? [];
    }

    _rememberDesktop() {
        const window = global.display.focus_window;
        if (this._desktopWindows().includes(window))
            this._lastDesktop = window;
    }

    _watch(window) {
        // The third trailing space identifies our dialog among DING's own
        // always-above windows. Only windows from the current DING client count.
        if (!window || !/[^ ] {3}$/.test(window.get_title() ?? '') ||
            !this._ding.data?.currentProcess?._waylandClient?.owns_window(window))
            return;

        this._unwatch();
        if (this._restoreId) {
            GLib.source_remove(this._restoreId);
            this._restoreId = 0;
        }

        const workspace = global.workspace_manager.get_active_workspace();
        const desktops = this._desktopWindows().filter(desktop => desktop.located_on_workspace(workspace));
        const source = desktops.includes(this._lastDesktop) ? this._lastDesktop :
            desktops.find(desktop => desktop.get_monitor() === window.get_monitor());
        if (!source)
            return;

        this._dialog = window;
        this._unmanagingId = window.connect('unmanaging', () => {
            const restore = window.has_focus();
            this._unwatch();
            if (!restore)
                return;

            // DING's window manager first runs its usual focus policy at PRIORITY_LOW.
            this._restoreId = GLib.idle_add(GLib.PRIORITY_LOW + 1, () => {
                this._restoreId = 0;
                if (global.workspace_manager.get_active_workspace() === workspace &&
                    this._desktopWindows().includes(source) && source.located_on_workspace(workspace) &&
                    !Main.overview.visible)
                    Main.activateWindow(source);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    _unwatch() {
        if (!this._dialog)
            return;

        this._dialog.disconnect(this._unmanagingId);
        this._dialog = null;
    }
}
