#!/usr/bin/env python3
"""无凭据的隔离回归。仅在子进程中缩小权限；不启动 DSH。"""
import ctypes as c
import errno
import json
import os
from pathlib import Path
import platform
import socket
import tempfile


def restrict(home):
    if platform.system() != 'Linux' or platform.machine() != 'x86_64':
        raise RuntimeError('unsupported')
    libc = c.CDLL(None, use_errno=True)
    sec = c.CDLL('libseccomp.so.2')
    sec.seccomp_init.restype = c.c_void_p
    ctx = c.c_void_p(sec.seccomp_init(0x7fff0000))
    if not ctx or libc.prctl(38, 1, 0, 0, 0):
        raise RuntimeError('no_new_privs')
    abi = libc.syscall(444, 0, 0, 1)
    if abi < 3:
        raise RuntimeError('landlock')
    access = c.c_uint64((1 << 15) - 1)
    rules = libc.syscall(444, c.byref(access), 8, 0)
    parent = os.open(home, os.O_PATH)
    attr = (c.c_uint64 * 2)(access.value, parent)
    if rules < 0 or libc.syscall(445, rules, 1, c.byref(attr), 0) or libc.syscall(446, rules, 0):
        raise RuntimeError('restriction')
    os.close(parent)
    os.close(rules)
    for name in [b'socket', b'connect', b'ptrace', b'process_vm_readv', b'process_vm_writev']:
        number = sec.seccomp_syscall_resolve_name(name)
        if number < 0 or sec.seccomp_rule_add(ctx, 0x50000 | errno.EPERM, number, 0):
            raise RuntimeError('syscall')
    if sec.seccomp_load(ctx):
        raise RuntimeError('network')


def probe(home, homes, marker):
    os.chdir(home)
    os.environ.clear()
    os.closerange(3, 65536)
    restrict(home)
    for key in ['work', 'session', 'cache', 'memory', 'tmp', 'config']:
        (home / key).write_text('self')
        if (home / key).read_text() != 'self':
            return False
    for path in [marker, home / 'outside', *[h / key for h in homes if h != home
                 for key in ['work', 'session', 'cache', 'memory', 'tmp', 'config']]]:
        try:
            path.read_bytes()
            return False
        except PermissionError:
            pass
    try:
        socket.socket()
        return False
    except PermissionError:
        return True


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='seat-probe-') as tmp:
        root = Path(tmp)
        marker = root / 'management-marker'
        marker.write_text('synthetic')
        homes = [root / 'instance' / 'formal' / side / role / 'appointment'
                 for side in ['red', 'blue'] for role in ['dm', 'ga']]
        for home in homes:
            home.mkdir(parents=True, mode=0o700)
            (home / 'outside').symlink_to(marker)
            for key in ['work', 'session', 'cache', 'memory', 'tmp', 'config']:
                (home / key).touch()
        for home in homes:
            pid = os.fork()
            if not pid:
                try:
                    os._exit(0 if probe(home, homes, marker) else 1)
                except Exception:
                    os._exit(2)
            if os.waitpid(pid, 0)[1]:
                raise SystemExit('ISOLATION_UNVERIFIED：禁止外部试推')
        print(json.dumps({'offlineIdentities': 4, 'network': 'denied', 'liveAuthorized': False}))
