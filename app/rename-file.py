# SPDX-License-Identifier: GPL-3.0-only

import ctypes
import os
import sys
import uuid


RENAME_NOREPLACE = 1
DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC
renameat2 = ctypes.CDLL(None, use_errno=True).renameat2
renameat2.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int,
                      ctypes.c_char_p, ctypes.c_uint)
renameat2.restype = ctypes.c_int


def move_without_replacing(source_fd, source, target_fd, target):
    if renameat2(source_fd, os.fsencode(source), target_fd,
                 os.fsencode(target), RENAME_NOREPLACE) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), target)


def rename_verified(source_path, target, expected_device, expected_inode):
    if not target or target in ('.', '..') or '/' in target:
        raise ValueError('Invalid new name')

    parent, source = os.path.split(source_path)
    parent_fd = os.open(parent, DIRECTORY_FLAGS)
    try:
        staging_name = f'.ding-rename-{uuid.uuid4().hex}'
        recovery_path = os.path.join(parent, staging_name, source)
        os.mkdir(staging_name, 0o700, dir_fd=parent_fd)
        staging_fd = None
        staged = False
        try:
            staging_fd = os.open(staging_name, DIRECTORY_FLAGS | os.O_NOFOLLOW,
                                 dir_fd=parent_fd)
            move_without_replacing(parent_fd, source, staging_fd, source)
            staged = True
            identity = os.stat(source, dir_fd=staging_fd, follow_symlinks=False)
            if (identity.st_dev, identity.st_ino) != (expected_device, expected_inode):
                raise ValueError('The original item has been replaced')
            move_without_replacing(staging_fd, source, parent_fd, target)
            staged = False
        except (OSError, ValueError):
            if staged:
                try:
                    move_without_replacing(staging_fd, source, parent_fd, source)
                    staged = False
                except OSError as error:
                    raise RuntimeError(
                        f'Could not restore the item. It is preserved at {recovery_path!r}'
                    ) from error
            raise
        finally:
            if staging_fd is not None:
                os.close(staging_fd)
            if not staged:
                try:
                    os.rmdir(staging_name, dir_fd=parent_fd)
                except OSError:
                    # A leftover empty directory must not turn a completed
                    # rename into an apparent failure.
                    pass
    finally:
        os.close(parent_fd)


if __name__ == '__main__':
    try:
        old_path, new_name, device, inode = sys.argv[1:]
        rename_verified(old_path, new_name, int(device), int(inode))
    except (OSError, RuntimeError, ValueError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
