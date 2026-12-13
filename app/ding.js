#!/usr/bin/env gjs
// SPDX-License-Identifier: GPL-3.0-only
'use strict';

imports.gi.versions.Gtk = '3.0';
const GLib = imports.gi.GLib;
const System = imports.system;

const overlay = GLib.path_get_dirname(System.programPath);
const app = '/usr/share/gnome-shell/extensions/ding@rastersoft.com/app';
const codePathIndex = ARGV.indexOf('-P') + 1;
if (codePathIndex === 0 || codePathIndex >= ARGV.length)
    throw new Error('Missing DING code path');

ARGV[codePathIndex] = app;
// Cache the replacement under DING's usual module name before DING starts.
imports.searchPath.unshift(overlay, app);
void imports.askRenamePopup.AskRenamePopup;
imports.searchPath.shift();
void imports.ding;
