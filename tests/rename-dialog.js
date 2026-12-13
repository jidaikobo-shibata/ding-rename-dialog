// SPDX-License-Identifier: GPL-3.0-only

// Run with gjs under an isolated Wayland compositor. No real rename operations.
'use strict';
imports.gi.versions.Gtk = '3.0';
const {Gtk, Gio, GLib} = imports.gi;
const ByteArray = imports.byteArray;
const System = imports.system;
const appPath = GLib.build_filenamev([GLib.path_get_dirname(System.programPath), '..', 'app']);
imports.searchPath.unshift('/usr/share/gnome-shell/extensions/ding@rastersoft.com/app');
Gtk.init(null);
const calls = [];
const fakeImports = {
    gi: imports.gi,
    gettext: imports.gettext,
    signalManager: imports.signalManager,
    dbusUtils: {RemoteFileOperations: {RenameURIRemote: (...args) => calls.push(args)}},
    desktopIconsUtil: {
        getFileExtensionOffset: (name, {isDirectory}) => ({
            offset: isDirectory || name.lastIndexOf('.') <= 0 ? name.length : name.lastIndexOf('.'),
        }),
    },
};
const [, source] = GLib.file_get_contents(`${appPath}/askRenamePopup.js`);
const Dialog = new Function('imports', `${ByteArray.toString(source)}\nreturn AskRenamePopup;`)(fakeImports);
const app = new Gtk.Application({application_id: 'local.ding.RenameTest', flags: Gio.ApplicationFlags.NON_UNIQUE});
app.register(null);
let count = 0;
let closed = 0;
const manager = {mainApp: app, showPopup() { count++; }, hidePopup() { count--; }};
const file = {fileName: 'example.txt', isDirectory: false, file: Gio.File.new_for_path('/tmp/example.txt')};
function check(value, message) { if (!value) throw new Error(message); }
function open(allow = false, item = file) { return new Dialog(manager, item, allow, () => closed++); }
function flush() { while (Gtk.events_pending()) Gtk.main_iteration(); }
let dialog = open();
check(dialog._window instanceof Gtk.Dialog, 'independent GTK dialog');
check(dialog._window.get_transient_for() === null, 'not attached to desktop');
check(dialog._window.get_title().endsWith('  '), 'DING foreground convention');
check(dialog._window.get_focus() === dialog._textArea, 'entry is GTK focus target');
const selection = dialog._textArea.get_selection_bounds();
check(selection[0] && selection[1] === 0 && selection[2] === 7, `filename selected without extension: ${JSON.stringify(selection)}`);
check(!dialog._button.sensitive, 'unchanged name disabled');
for (const name of ['', 'bad/name', '.', '..']) {
    dialog._textArea.text = name;
    check(!dialog._button.sensitive, `invalid name disabled: ${name}`);
}
const newName = `ding-rename-test-${GLib.uuid_string_random()}.txt`;
dialog._textArea.text = newName;
check(dialog._button.sensitive, 'valid name enabled');
dialog._textArea.select_region(2, 5);
dialog.updateFileItem(null);
check(!dialog._button.sensitive, 'cannot submit during icon refresh');
dialog._textArea.emit('activate');
check(calls.length === 0, 'no rename while icon missing');
dialog.updateFileItem({...file});
check(dialog._textArea.text === newName && dialog._button.sensitive, 'input survives refresh');
const restored = dialog._textArea.get_selection_bounds();
check(restored[0] && restored[1] === 2 && restored[2] === 5, 'selection survives refresh');
dialog._textArea.emit('activate');
check(calls.length === 1 && calls[0][0] === file.file.get_uri() && calls[0][1] === newName, 'Enter submits once');
check(count === 1 && !dialog._button.sensitive && !dialog._textArea.editable, 'wait for backend');
dialog._textArea.emit('activate');
check(calls.length === 1, 'no duplicate request while pending');
dialog.updateFileItem(null);
dialog.closeWindow();
check(count === 1, 'redraw does not close pending dialog');
dialog.updateFileItem({...file});
calls[0][2](null, 'noProxy');
check(count === 1 && dialog._error.visible && dialog._textArea.editable, 'backend failure is shown');
check(dialog._textArea.text === newName && dialog._button.sensitive, 'failed request keeps input and permits retry');
dialog._textArea.emit('activate');
check(calls.length === 2, 'retry submits once');
calls[1][2](null, null);
check(count === 0 && closed === 1, 'successful rename cleans up');
dialog.closeWindow();
check(closed === 1, 'repeated close safe');
for (const response of [Gtk.ResponseType.CANCEL, Gtk.ResponseType.DELETE_EVENT]) {
    dialog = open();
    dialog._window.response(response);
    check(count === 0, 'cancel cleans up');
}
dialog = open(true);
check(dialog._button.sensitive, 'new-folder unchanged name accepted');
dialog._window.response(Gtk.ResponseType.OK);
check(calls.length === 2, 'accepting unchanged name does not rename');
dialog = open(false, {...file, fileName: '📄写真.txt'});
const unicodeSelection = dialog._textArea.get_selection_bounds();
check(unicodeSelection[0] && unicodeSelection[2] === 3, 'Unicode filename selected without extension');
dialog.closeWindow();
dialog = open(false, {...file, fileName: 'folder.name', isDirectory: true});
const folderSelection = dialog._textArea.get_selection_bounds();
check(folderSelection[0] && folderSelection[2] === 11, 'entire folder name selected');
dialog._window.emit('close');
flush();
check(count === 0, 'Escape close action cleans up');
check(calls.length === 2, 'cancel does not rename');
print('PASS: GTK dialog focus, validation, refresh, Enter, backend failure, retry, cancellation and cleanup');
