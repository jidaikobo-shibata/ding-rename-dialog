// SPDX-License-Identifier: GPL-3.0-only

// Run with gjs under an isolated Wayland compositor.
'use strict';
imports.gi.versions.Gtk = '3.0';
const {Gio, GLib} = imports.gi;
const System = imports.system;
const appPath = GLib.build_filenamev([GLib.path_get_dirname(System.programPath), '..', 'app']);
imports.searchPath.unshift(appPath, '/usr/share/gnome-shell/extensions/ding@rastersoft.com/app');
// Match the launcher: let the module load GTK before the test accesses it.
const {AskRenamePopup, installKeyboardRename, requestShutdown} = imports.askRenamePopup;
const Gtk = imports.gi.Gtk;

const temporaryPath = GLib.dir_make_tmp('ding-rename-test-XXXXXX');
const temporaryDir = Gio.File.new_for_path(temporaryPath);
const app = new Gtk.Application({application_id: 'local.ding.RenameTest', flags: Gio.ApplicationFlags.NON_UNIQUE});
app.register(null);
let count = 0;
let closed = 0;
const manager = {mainApp: app, showPopup() { count++; }, hidePopup() { count--; }};

function check(value, message) {
    if (!value)
        throw new Error(message);
}

function createItem(name, isDirectory = false) {
    const file = temporaryDir.get_child(name);
    if (isDirectory)
        file.make_directory(null);
    else
        GLib.file_set_contents(file.get_path(), 'test data');
    return {file, fileName: name, isDirectory};
}

function open(item, allow = false) {
    return new AskRenamePopup(manager, item, allow, () => closed++);
}

function waitWhile(pending) {
    let expired = false;
    const timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
        expired = true;
        return GLib.SOURCE_REMOVE;
    });
    while (pending() && !expired)
        Gtk.main_iteration_do(true);
    if (!expired)
        GLib.source_remove(timeout);
    check(!expired, 'asynchronous work completes within five seconds');
}

function waitForRename(dialog) {
    waitWhile(() => dialog._pending || dialog._nameCheck?.cancellable);
}

function settleWindow() {
    const resizeLoop = new GLib.MainLoop(null, false);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
        resizeLoop.quit();
        return GLib.SOURCE_REMOVE;
    });
    resizeLoop.run();
}

function checkKeyboardRename() {
    const {DesktopManager} = imports.desktopManager;
    const {Selection} = imports.enums;
    const Gdk = imports.gi.Gdk;
    function key(symbol, modifiers = 0) {
        return {get_keyval: () => [true, symbol], get_state: () => [true, modifiers]};
    }
    const clicked = createItem('clicked.txt');
    const keyboard = createItem('keyboard.txt');
    for (const [index, item] of [clicked, keyboard].entries()) {
        Object.assign(item, {
            canRename: true,
            isSelected: false,
            isKeyboardSelected: false,
            setSelected() { this.isSelected = true; },
            unsetSelected() { this.isSelected = false; },
            getCoordinates: () => [index * 100, 0],
        });
    }
    const desktop = Object.assign(Object.create(DesktopManager.prototype), {
        mainApp: app,
        _popupCounter: 0,
        _fileList: [clicked, keyboard],
    });
    const press = (symbol, modifiers) => desktop.onKeyPress(null, key(symbol, modifiers), null);
    const startNavigation = () => {
        desktop.unselectAll();
        desktop.selected(clicked, Selection.ALONE);
        desktop._setIconAsSelected(clicked);
    };

    startNavigation();
    desktop.onKeyRelease(key(Gdk.KEY_Right), null);
    check(desktop.getCurrentSelection(false).length === 2 && !press(Gdk.KEY_F2),
        'stock DING counts the clicked item and the keyboard target separately');

    installKeyboardRename(DesktopManager);
    startNavigation();
    desktop.onKeyRelease(key(Gdk.KEY_Right), null);
    check(press(Gdk.KEY_F2) && desktop._renameWindow?._textArea.text === 'keyboard.txt',
        'F2 opens the dialog for the item reached with the arrow key');
    desktop._renameWindow._window.response(Gtk.ResponseType.CANCEL);

    startNavigation();
    desktop.onKeyRelease(key(Gdk.KEY_Right, Gdk.ModifierType.SHIFT_MASK), null);
    check(!press(Gdk.KEY_F2) && !desktop._renameWindow, 'F2 does not act on a Shift selection');

    startNavigation();
    desktop.onKeyRelease(key(Gdk.KEY_Right), null);
    desktop.selected(clicked, Selection.ALONE);
    check(!press(Gdk.KEY_F2) && !desktop._renameWindow, 'a new click invalidates the prior keyboard target');

    desktop.unselectAll();
    desktop.selected(clicked, Selection.ALONE);
    check(press(Gdk.KEY_F2) && desktop._renameWindow?._textArea.text === 'clicked.txt',
        'F2 keeps working for a single mouse selection');
    desktop._renameWindow._window.response(Gtk.ResponseType.CANCEL);

    desktop._setIconAsSelected(keyboard);
    check(press(Gdk.KEY_F2) && desktop._renameWindow?._textArea.text === 'keyboard.txt',
        'F2 keeps working for a single keyboard selection');
    desktop._renameWindow._window.response(Gtk.ResponseType.CANCEL);
}

try {
    const item = createItem('example.txt');
    let dialog = open(item);
    check(dialog._window instanceof Gtk.Dialog, 'independent GTK dialog');
    check(dialog._window.get_transient_for() === null, 'not attached to desktop');
    check(/[^ ] {3}$/.test(dialog._window.get_title()), 'DING foreground and focus restoration marker');
    check(dialog._window.get_focus() === dialog._textArea, 'entry is GTK focus target');
    settleWindow();
    const [shortWidth] = dialog._window.get_size();
    check(dialog._window.resizable, 'dialog can be resized');
    if (dialog._widthLimit > 650) {
        const [, height] = dialog._window.get_size();
        dialog._window.resize(shortWidth + 48, height);
        settleWindow();
        check(dialog._window.get_size()[0] > shortWidth, 'dialog can be widened within the limit');
    }
    const selection = dialog._textArea.get_selection_bounds();
    check(selection[0] && selection[2] === 7, 'filename selected without extension');
    check(!dialog._button.sensitive, 'unchanged name disabled');
    for (const name of ['', 'bad/name', '.', '..']) {
        dialog._textArea.text = name;
        check(!dialog._button.sensitive, `invalid name disabled: ${name}`);
    }

    const failedName = 'destination-created-during-rename.txt';
    const conflictingFile = temporaryDir.get_child(failedName);
    const originalMatches = dialog._matchesOriginal.bind(dialog);
    dialog._matchesOriginal = file => {
        dialog._matchesOriginal = originalMatches;
        const matches = originalMatches(file);
        GLib.file_set_contents(conflictingFile.get_path(), 'conflict');
        return matches;
    };
    dialog._textArea.text = failedName;
    dialog._textArea.emit('activate');
    check(dialog._nameCheck?.submit && !dialog._button.sensitive,
        'Enter waits for an in-flight name check');
    dialog._textArea.emit('activate');
    waitForRename(dialog);
    check(!dialog._closed && dialog._error.visible, 'actual filesystem failure shown');
    conflictingFile.delete(null);
    dialog.updateFileItem(null);
    dialog.closeWindow();
    waitForRename(dialog);
    check(!dialog._closed && dialog._error.visible && dialog._textArea.text === failedName,
        'a stale missing-file snapshot does not discard the error or its input');
    check(dialog._button.sensitive, 'retry stays enabled after a stale snapshot for a restored source');
    check(dialog._textArea.editable, 'failure keeps input editable');

    const newName = `renamed-${GLib.uuid_string_random()}.txt`;
    dialog._textArea.text = newName;
    dialog._textArea.select_region(2, 5);
    dialog.updateFileItem(null);
    check(!dialog._button.sensitive, 'cannot submit during icon refresh');
    dialog.updateFileItem({...item, file: temporaryDir.get_child('example.txt')});
    waitForRename(dialog);
    const restored = dialog._textArea.get_selection_bounds();
    check(dialog._textArea.text === newName && dialog._button.sensitive && restored[0] &&
        restored[1] === 2 && restored[2] === 5, 'input and selection survive same-file refresh');
    dialog._textArea.emit('activate');
    waitForRename(dialog);
    check(count === 0 && closed === 1, 'successful rename closes exactly once');
    check(!item.file.query_exists(null) && temporaryDir.get_child(newName).query_exists(null),
        'successful rename moves the actual file');
    dialog.closeWindow();
    check(closed === 1, 'repeated close safe');

    for (const redraw of [true, false]) {
        const original = createItem(`replaced-${redraw}.txt`);
        dialog = open(original);
        const target = `wrong-target-${redraw}.txt`;
        dialog._textArea.text = target;
        original.file.set_display_name(`original-${redraw}.txt`, null);
        const replacement = createItem(original.fileName);
        if (redraw) {
            dialog.updateFileItem(null);
            dialog.updateFileItem(replacement);
        }
        dialog._textArea.emit('activate');
        waitForRename(dialog);
        check(!dialog._pending && !dialog._button.sensitive && dialog._error.visible,
            'replacement at same path rejected with or without redraw');
        check(replacement.file.query_exists(null) && !temporaryDir.get_child(target).query_exists(null),
            'replacement file is untouched');
        dialog._window.response(Gtk.ResponseType.CANCEL);
    }

    const racedItem = createItem('audit-race.txt');
    dialog = open(racedItem);
    dialog._textArea.text = 'audit-race-result.txt';
    const matchesOriginal = dialog._matchesOriginal.bind(dialog);
    dialog._matchesOriginal = file => {
        dialog._matchesOriginal = matchesOriginal;
        const matched = matchesOriginal(file);
        file.set_display_name('audit-race-original.txt', null);
        GLib.file_set_contents(file.get_path(), 'replacement after check');
        return matched;
    };
    dialog._textArea.emit('activate');
    waitForRename(dialog);
    check(!dialog._closed && dialog._error.visible, 'replacement after the last UI check is rejected');
    const [loaded, bytes] = racedItem.file.load_contents(null);
    check(loaded && imports.byteArray.toString(bytes) === 'replacement after check' &&
        !temporaryDir.get_child('audit-race-result.txt').query_exists(null),
        'replacement is restored under its own name instead of being renamed');
    dialog._window.response(Gtk.ResponseType.CANCEL);

    const collisionItem = createItem('collision-source.txt');
    dialog = open(collisionItem);
    dialog._textArea.text = 'collision-target.txt';
    const matchesBeforeCollision = dialog._matchesOriginal.bind(dialog);
    dialog._matchesOriginal = file => {
        dialog._matchesOriginal = matchesBeforeCollision;
        const matched = matchesBeforeCollision(file);
        GLib.file_set_contents(temporaryDir.get_child('collision-target.txt').get_path(), 'existing destination');
        return matched;
    };
    dialog._textArea.emit('activate');
    waitForRename(dialog);
    check(!dialog._closed && dialog._error.visible && collisionItem.file.query_exists(null),
        'a destination created after validation is preserved and the source is restored');
    const [, destinationBytes] = temporaryDir.get_child('collision-target.txt').load_contents(null);
    check(imports.byteArray.toString(destinationBytes) === 'existing destination', 'destination is not overwritten');
    dialog._window.response(Gtk.ResponseType.CANCEL);

    const recoveryItem = createItem('needs-recovery.txt');
    dialog = open(recoveryItem);
    dialog._textArea.text = 'occupied-destination.txt';
    const filePrototype = Object.getPrototypeOf(recoveryItem.file);
    const move = filePrototype.move_async;
    let stagedFile;
    filePrototype.move_async = function (destination, ...args) {
        if (destination.get_basename() === 'occupied-destination.txt') {
            stagedFile = this;
            GLib.file_set_contents(destination.get_path(), 'concurrent destination');
            GLib.file_set_contents(recoveryItem.file.get_path(), 'concurrent source');
        }
        return move.call(this, destination, ...args);
    };
    try {
        dialog._textArea.emit('activate');
        waitForRename(dialog);
        const message = dialog._error.label;
        check(stagedFile?.query_exists(null) && message.includes(stagedFile.get_parse_name()),
            'a restore conflict shows the location of the staged file');
        const stagingInfo = stagedFile.get_parent().query_info('unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        check((stagingInfo.get_attribute_uint32('unix::mode') & 0o777) === 0o700,
            'staging directory is private');
        dialog.updateFileItem(null);
        dialog.updateFileItem(recoveryItem);
        dialog.updateFileItem(null);
        dialog.closeWindow();
        check(!dialog._closed && dialog._error.visible && dialog._error.label === message,
            'a replacement or missing item in the redraw leaves the recovery location visible');
        check(dialog._error.selectable && !dialog._button.sensitive,
            'the user can copy the recovery path and cannot accidentally rename another file');
        dialog._window.response(Gtk.ResponseType.CANCEL);
        check(dialog._closed, 'the user can dismiss the recovery message');
    } finally {
        filePrototype.move_async = move;
        if (stagedFile?.query_exists(null)) {
            stagedFile.delete(null);
            stagedFile.get_parent().delete(null);
        }
    }

    for (const attribute of ['time::created', 'time::created-nsec']) {
        const unverifiedItem = createItem(`missing-${attribute}.txt`);
        const queryInfo = unverifiedItem.file.query_info.bind(unverifiedItem.file);
        unverifiedItem.file.query_info = (...args) => {
            const info = queryInfo(...args);
            info.remove_attribute(attribute);
            return info;
        };
        dialog = open(unverifiedItem);
        dialog._textArea.text = 'unverified-result.txt';
        dialog._textArea.emit('activate');
        check(!dialog._pending && !dialog._button.sensitive && dialog._error.visible &&
            dialog._error.label.includes('creation timestamp'), `rename blocked without ${attribute}`);
        check(unverifiedItem.file.query_exists(null) && !temporaryDir.get_child('unverified-result.txt').query_exists(null),
            'missing identity metadata leaves the original file untouched');
        dialog._window.response(Gtk.ResponseType.CANCEL);
    }

    const shared = temporaryDir.get_child('shared');
    shared.make_directory(null);
    shared.set_attribute_uint32('unix::mode', 0o770, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    const nested = shared.get_child('nested');
    nested.make_directory(null);
    nested.set_attribute_uint32('unix::mode', 0o700, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    try {
        for (const dir of [shared, nested]) {
            const file = dir.get_child('shared-source.txt');
            GLib.file_set_contents(file.get_path(), 'shared fixture');
            try {
                dialog = open({file, fileName: 'shared-source.txt', isDirectory: false});
                dialog._textArea.text = 'shared-result.txt';
                dialog._textArea.emit('activate');
                waitForRename(dialog);
                check(!dialog._closed && dialog._error.visible && dialog._error.label.includes('other users'),
                    'rename blocked when a folder in its path is writable by other users');
                check(file.query_exists(null) && !dir.get_child('shared-result.txt').query_exists(null),
                    'refusing a shared path leaves the original file untouched');
                dialog._window.response(Gtk.ResponseType.CANCEL);
            } finally {
                file.delete(null);
            }
        }
    } finally {
        nested.delete(null);
        shared.delete(null);
    }

    const mountedItem = createItem('mounted-source.txt');
    const fileInfoPrototype = Object.getPrototypeOf(temporaryDir);
    const queryFilesystem = fileInfoPrototype.query_filesystem_info;
    try {
        for (const [type, remote] of [['nfs', false], ['fuse.sshfs', false], ['ext4', true], ['unknown', false]]) {
            fileInfoPrototype.query_filesystem_info = function (...args) {
                if (!this.equal(temporaryDir))
                    return queryFilesystem.apply(this, args);
                const info = new Gio.FileInfo();
                info.set_attribute_string('filesystem::type', type);
                info.set_attribute_boolean('filesystem::remote', remote);
                return info;
            };
            dialog = open(mountedItem);
            dialog._textArea.text = 'mounted-result.txt';
            dialog._textArea.emit('activate');
            waitForRename(dialog);
            check(!dialog._closed && dialog._error.visible && dialog._error.label.includes('local filesystem'),
                `native mount rejected for filesystem type ${type} and remote flag ${remote}`);
            check(mountedItem.file.query_exists(null) && !temporaryDir.get_child('mounted-result.txt').query_exists(null),
                'refusing the mount leaves the source untouched');
            dialog._window.response(Gtk.ResponseType.CANCEL);
        }
    } finally {
        fileInfoPrototype.query_filesystem_info = queryFilesystem;
    }

    const privateFolder = createItem('private-path', true).file;
    const folderAlias = temporaryDir.get_child('folder-alias');
    folderAlias.make_symbolic_link(privateFolder.get_path(), null);
    const nestedPrivate = privateFolder.get_child('nested');
    nestedPrivate.make_directory(null);
    const nestedAlias = folderAlias.get_child('nested');
    const fileViaAlias = nestedAlias.get_child('linked-path-source.txt');
    GLib.file_set_contents(fileViaAlias.get_path(), 'linked path fixture');
    try {
        dialog = open({file: fileViaAlias, fileName: fileViaAlias.get_basename(), isDirectory: false});
        dialog._textArea.text = 'linked-path-result.txt';
        dialog._textArea.emit('activate');
        waitForRename(dialog);
        check(!dialog._closed && dialog._error.visible && dialog._error.label.includes('symbolic link'),
            'a symbolic link in the folder path gets a specific error');
        check(fileViaAlias.query_exists(null) && !nestedAlias.get_child('linked-path-result.txt').query_exists(null),
            'the file in the linked folder remains untouched');
        dialog._window.response(Gtk.ResponseType.CANCEL);
    } finally {
        fileViaAlias.delete(null);
        folderAlias.delete(null);
        nestedPrivate.delete(null);
        privateFolder.delete(null);
    }

    const folder = createItem('folder.name', true);
    dialog = open(folder, true);
    check(dialog._button.sensitive, 'new-folder unchanged name accepted');
    dialog._window.response(Gtk.ResponseType.OK);
    check(count === 0 && folder.file.query_exists(null), 'unchanged name closes without renaming');
    dialog = open(folder);
    const folderSelection = dialog._textArea.get_selection_bounds();
    check(folderSelection[0] && folderSelection[2] === 11, 'entire folder name selected');
    dialog._window.emit('close');
    while (Gtk.events_pending())
        Gtk.main_iteration();
    check(count === 0, 'Escape close action cleans up');

    dialog = open(createItem('📄写真.txt'));
    const unicodeSelection = dialog._textArea.get_selection_bounds();
    check(unicodeSelection[0] && unicodeSelection[2] === 3, 'Unicode filename selected without extension');
    dialog._window.response(Gtk.ResponseType.CANCEL);
    check(count === 0, 'cancel cleans up');
    const wideName = `${'W'.repeat(235)}.txt`;
    dialog = open(createItem(wideName));
    settleWindow();
    const display = dialog._window.get_display();
    const monitor = display.get_monitor_at_window(dialog._window.get_window()) ?? display.get_monitor(0);
    const {width: workWidth} = monitor.get_workarea();
    const [wideWidth] = dialog._window.get_size();
    check(wideWidth >= shortWidth && wideWidth <= workWidth - 32,
        `initial width fits work area: ${wideWidth} within ${workWidth}`);
    if (workWidth > 650)
        check(wideWidth > shortWidth, 'long filenames get a wider dialog where there is room');
    dialog._textArea.set_position(-1);
    check(dialog._textArea.text === wideName && dialog._textArea.get_position() === wideName.length,
        'the entire filename is retained and editable at the end');
    dialog._window.resize(workWidth * 2, 180);
    settleWindow();
    check(dialog._window.get_size()[0] <= workWidth - 32, 'window cannot grow past the width limit');
    if (workWidth > 650) {
        // DING supplies work area geometry separately from the Wayland monitor.
        const dockArea = {width: workWidth - 140, height: monitor.get_workarea().height};
        manager._desktops = [{_window: dialog._window, gridGlobalRectangle: dockArea}];
        settleWindow();
        settleWindow();
        check(dialog._widthLimit === dockArea.width - 64 && dialog._window.get_size()[0] <= dockArea.width,
            'the open dialog shrinks to DING work area when a wide dock reserves space');
        delete manager._desktops;
    }
    dialog._window.response(Gtk.ResponseType.CANCEL);
    checkKeyboardRename();

    const delayedItem = createItem('delayed-source.txt');
    const takenName = createItem('delayed-taken.txt').fileName;
    const filePrototypeForCheck = Object.getPrototypeOf(delayedItem.file);
    const queryAsync = filePrototypeForCheck.query_info_async;
    const queryExists = filePrototypeForCheck.query_exists;
    const delayedChecks = new Map();
    let completed = 0;
    filePrototypeForCheck.query_exists = function () {
        throw new Error('Destination validation must not call query_exists synchronously');
    };
    filePrototypeForCheck.query_info_async = function (attributes, flags, priority, cancellable, callback) {
        delayedChecks.set(this.get_basename(), {
            cancellable,
            release: () => {
                // Deliver canceled requests too, to cover backends that
                // completed their work just before receiving cancellation.
                queryAsync.call(this, attributes, flags, priority, null, (file, result) => {
                    callback(file, result);
                    completed++;
                });
            },
        });
    };
    try {
        dialog = open(delayedItem);
        dialog._textArea.text = 'delayed-available.txt';
        dialog._textArea.emit('activate');
        dialog._textArea.text = takenName;
        check(delayedChecks.get('delayed-available.txt').cancellable.is_cancelled(),
            'typing a new name cancels the old check');
        delayedChecks.get(takenName).release();
        waitWhile(() => completed < 1);
        check(!dialog._button.sensitive, 'current name is taken');
        delayedChecks.get('delayed-available.txt').release();
        waitWhile(() => completed < 2);
        check(!dialog._button.sensitive && !dialog._pending && !dialog._closed,
            'a late successful check cannot enable Rename or submit old input');

        dialog._textArea.text = 'delayed-close.txt';
        dialog._textArea.emit('activate');
        dialog._window.response(Gtk.ResponseType.CANCEL);
        check(delayedChecks.get('delayed-close.txt').cancellable.is_cancelled(),
            'dismissing the window cancels the pending check');
        delayedChecks.get('delayed-close.txt').release();
        waitWhile(() => completed < 3);
        check(dialog._closed && !dialog._pending, 'a callback after close cannot rename the file');
    } finally {
        filePrototypeForCheck.query_info_async = queryAsync;
        filePrototypeForCheck.query_exists = queryExists;
    }
    check(delayedItem.file.query_exists(null) && !temporaryDir.get_child('delayed-available.txt').query_exists(null) &&
        !temporaryDir.get_child('delayed-close.txt').query_exists(null),
        'stale and canceled checks leave the source untouched');

    const shutdownItem = createItem('before-shutdown.txt');
    dialog = open(shutdownItem);
    dialog._textArea.text = 'after-shutdown.txt';
    waitForRename(dialog);
    dialog._textArea.emit('activate');
    let stopped = 0;
    requestShutdown(() => stopped++);
    requestShutdown(() => stopped++);
    check(stopped === 0 && dialog._pending, 'restart waits for the active filesystem operation');
    waitForRename(dialog);
    check(stopped === 1 && dialog._closed && temporaryDir.get_child('after-shutdown.txt').query_exists(null),
        'restart completes once, after the pending rename');

    print('PASS: rename and recovery, stale redraw, identity, mount and folder guards, async name checks, bounded width, keyboard F2, deferred shutdown');
} finally {
    const entries = temporaryDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let entry;
    while ((entry = entries.next_file(null)))
        temporaryDir.get_child(entry.get_name()).delete(null);
    entries.close(null);
    temporaryDir.delete(null);
}
