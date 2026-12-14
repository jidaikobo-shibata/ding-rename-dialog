// SPDX-License-Identifier: GPL-3.0-only

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {RenameFocus} from './focus.js';

const SUSHI_ADDON_UUID = 'ding-sushi-addon@jidaikobo.shibata';
const DING_UUID = 'ding@rastersoft.com';
const SUSHI_UUID = 'ding-sushi@jidaikobo.shibata';
const MAX_START_FAILURES = 2;
const STARTUP_TIME = 10 * GLib.USEC_PER_SEC;
const DING_PATH = `/usr/share/gnome-shell/extensions/${DING_UUID}`;
const SUSHI_PATH = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', SUSHI_UUID]);

export default class DingRenameDialog extends Extension {
    enable() {
        const manager = Main.extensionManager;
        this._stateSignal = manager.connect('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === DING_UUID || extension.uuid === SUSHI_UUID ||
                extension.uuid === SUSHI_ADDON_UUID)
                this._sync();
        });
        this._sync();
    }

    disable() {
        Main.extensionManager.disconnect(this._stateSignal);
        this._stateSignal = null;
        this._setFocusProvider(null);
        this._detach();
    }

    _detach() {
        if (this._addon) {
            const addon = this._addon;
            this._addon = null;
            addon.setRenameDialogEnabled(false);
        }
        if (!this._ding)
            return;

        const ding = this._ding;
        if (ding.launchDesktop === this._launch)
            delete ding.launchDesktop;
        this._launchWait.cancel();
        this._launchWait = null;
        this._ding = null;
        this._launch = null;
        this._restart(ding);
    }

    _setFocusProvider(ding) {
        if (ding === (this._focusProvider ?? null))
            return;

        this._focus?.destroy();
        this._focusProvider = ding;
        this._focus = ding ? new RenameFocus(ding) : null;
    }

    _sync() {
        const manager = Main.extensionManager;
        const standard = manager.lookup(DING_UUID);
        const sushi = manager.lookup(SUSHI_UUID);
        const useSushi = sushi?.state === ExtensionState.ACTIVE && sushi.stateObj?.path === SUSHI_PATH;
        const useStandard = standard?.state === ExtensionState.ACTIVE && standard.stateObj?.path === DING_PATH;
        const ding = useSushi ? sushi.stateObj : useStandard ? standard.stateObj : null;
        this._setFocusProvider(ding);
        const addon = manager.lookup(SUSHI_ADDON_UUID);
        const shared = ding === standard?.stateObj && addon?.state === ExtensionState.ACTIVE &&
            typeof addon.stateObj?.setRenameDialogEnabled === 'function' ? addon.stateObj : null;
        if (shared && this._addon === shared)
            return;
        if (!shared && !this._addon && ding === (this._ding ?? null))
            return;

        this._detach();
        if (shared?.setRenameDialogEnabled(true)) {
            this._addon = shared;
            return;
        }
        if (typeof ding?.launchDesktop !== 'function' || Object.hasOwn(ding, 'launchDesktop'))
            return;

        const original = ding.launchDesktop;
        const launchWait = new Gio.Cancellable();
        const overlayPath = useSushi ? GLib.build_filenamev([this.path, 'sushi']) : this.path;
        let failures = 0;
        function recordFailure() {
            failures++;
            if (failures === MAX_START_FAILURES)
                console.warn('DING Rename Dialog: restoring the original DING launcher after repeated startup failures');
        }

        this._launch = function () {
            if (failures >= MAX_START_FAILURES)
                return original.call(this);

            const startedAt = GLib.get_monotonic_time();
            // DING constructs its executable and -P argument synchronously.
            // Keep the real installation path for preferences and other calls.
            Object.defineProperty(this, 'path', {value: overlayPath, configurable: true});
            try {
                original.call(this);
            } catch (error) {
                failures = MAX_START_FAILURES;
                console.warn(`DING Rename Dialog: restoring the original DING launcher: ${error}`);
            } finally {
                delete this.path;
            }

            if (failures >= MAX_START_FAILURES)
                return original.call(this);

            const child = this.data?.currentProcess?.subprocess;
            if (!child) {
                recordFailure();
                return;
            }

            const launch = this.launchDesktop;
            child.wait_async(launchWait, (process, result) => {
                try {
                    process.wait_finish(result);
                } catch (error) {
                    if (!error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.CANCELLED))
                        console.warn(`DING Rename Dialog: could not watch the DING process: ${error.message}`);
                    return;
                }
                if (!this.data?.isEnabled || this.launchDesktop !== launch)
                    return;
                if (GLib.get_monotonic_time() - startedAt < STARTUP_TIME)
                    recordFailure();
                else
                    failures = 0;
            });
        };
        this._ding = ding;
        this._launchWait = launchWait;
        ding.launchDesktop = this._launch;
        this._restart(ding);
    }

    _restart(ding) {
        // DING's existing wait handler clears the window client and relaunches.
        const process = ding.data?.currentProcess;
        if (ding.data?.isEnabled && process?.subprocess)
            process.subprocess.send_signal(15);
    }
}
