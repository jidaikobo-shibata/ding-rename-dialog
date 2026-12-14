#!/usr/bin/env gjs
// SPDX-License-Identifier: GPL-3.0-only
'use strict';

imports.gi.versions.Gtk = '3.0';
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const GLibUnix = imports.gi.GLibUnix;
const System = imports.system;
const SIGTERM = 15;
const codePathIndex = ARGV.indexOf('-P') + 1;
if (codePathIndex === 0 || codePathIndex >= ARGV.length)
    throw new Error('Missing DING code path');

const overlay = ARGV[codePathIndex];
const app = '/usr/share/gnome-shell/extensions/ding@rastersoft.com/app';

ARGV[codePathIndex] = app;
// Cache the replacement under DING's usual module name before DING starts.
imports.searchPath.unshift(overlay, app);
const {requestShutdown} = imports.askRenamePopup;
imports.searchPath.shift();

if (ARGV.includes('-E')) {
    // DING normally stops on SIGTERM. Keep its main loop alive until a
    // staged rename has either committed or finished reverting.
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, SIGTERM, () => {
        requestShutdown(() => {
            const application = Gio.Application.get_default();
            if (application)
                application.quit();
            else
                System.exit(0);
        });
        return GLib.SOURCE_CONTINUE;
    });
}

void imports.ding;
