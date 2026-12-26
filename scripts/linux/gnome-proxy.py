"""Single-owner, unprivileged GNOME proxy guard. stdin EOF releases ownership."""
import fcntl
import json
import os
import socket
import sys
import tempfile
from pathlib import Path

from gi.repository import Gio, GLib

ROOT = 'org.gnome.system.proxy'
GROUPS = {
    'http': ('host', 'port', 'use-authentication'),
    'https': ('host', 'port'),
    'socks': ('host', 'port'),
    '': ('ignore-hosts', 'mode'),
}


def schemas():
    source = Gio.SettingsSchemaSource.get_default()
    result = {}
    for suffix, keys in GROUPS.items():
        name = ROOT + ('.' + suffix if suffix else '')
        schema = source.lookup(name, True) if source else None
        if not schema or not all(schema.has_key(k) for k in keys):
            raise RuntimeError('GNOME proxy schema missing')
        settings = Gio.Settings.new(name)
        for key in keys:
            if not settings.is_writable(key):
                raise RuntimeError('GNOME proxy is locked')
            result[(suffix + '.' + key).lstrip('.')] = (settings, key)
    return result


def drain():
    context = GLib.MainContext.default()
    while context.pending():
        context.iteration(False)


class Guard:
    def __init__(self, directory):
        self.settings = schemas()
        self.file = Path(directory, 'gnome-proxy.json')
        self.lock = open(Path(directory, 'gnome-proxy.lock'), 'a', encoding='utf-8')
        fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.state = None
        if self.file.exists():
            self.state = json.loads(self.file.read_text(encoding='utf-8'))
            self.restore()

    def read(self):
        drain()
        return {name: store.get_value(key).unpack() for name, (store, key) in self.settings.items()}

    def save(self, state):
        with tempfile.NamedTemporaryFile('w', dir=self.file.parent, delete=False) as tmp:
            json.dump(state, tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, self.file)
        self.state = state

    def apply(self, values, reset=()):
        for field, value in values.items():
            store, key = self.settings[field]
            if field in reset:
                store.reset(key)
            elif not store.set_value(key, GLib.Variant(store.get_value(key).get_type_string(), value)):
                raise RuntimeError('Proxy settings are not writable')
        Gio.Settings.sync()
        drain()

    def restore(self):
        if not self.state:
            return True
        current = self.read()
        original = self.state['original']
        target = self.state['target']
        before = self.state['before']
        # Keep any host/port pair taken over by another program. In particular
        # never put back our user's authentication setting on a different host.
        changed = {key for key in current if current[key] != target[key] and current[key] != before[key]}
        keep = set(changed)
        for proto in ['http', 'https', 'socks']:
            keys = {key for key in current if key.startswith(proto + '.')}
            if changed & keys:
                keep.update(keys)
                keep.add('mode')
        if current['mode'] != target['mode'] and current['mode'] != before['mode']:
            keep.add('mode')
        values = {k: original[k] for k in current if k not in keep and current[k] != original[k]}
        self.apply(values, self.state['unset'])
        self.file.unlink(missing_ok=True)
        self.state = None
        return True

    def enable(self, request):
        port = request['port']
        if not isinstance(port, int) or not 1 <= port <= 65535:
            return False
        previous = self.read()
        if self.state and previous != self.state['target']:
            if request.get('respectExternal'):
                return False
            self.restore()
            previous = self.read()
        bypass = ['localhost', '127.0.0.0/8', '::1']
        if request.get('lan'):
            bypass += ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7']
        bypass += [x for x in request.get('exclusions', []) if x and x not in bypass]
        target = {'http.use-authentication': False}
        for proto in ['http', 'https', 'socks']:
            target[proto + '.host'] = '127.0.0.1'
            target[proto + '.port'] = port
        target['ignore-hosts'] = bypass
        target['mode'] = 'manual'
        state = self.state or {
            'original': previous,
            'unset': [name for name, (store, key) in self.settings.items() if store.get_user_value(key) is None],
        }
        self.save(dict(state, before=previous, target=target))
        try:
            self.apply(target)
            if self.read() != target:
                raise RuntimeError('Proxy settings changed externally')
            self.save(dict(self.state, before=target))
        except Exception:
            self.restore()
            raise
        return True

    def handle(self, req):
        action = req['action']
        if action == 'enable':
            return self.enable(req)
        if action == 'restore':
            return self.restore()
        if action == 'recover' and self.state:
            try:
                with socket.create_connection(('127.0.0.1', self.state['target']['http.port']), timeout=0.4):
                    return True
            except OSError:
                return self.restore()
        if action == 'inspect':
            current = self.read()
            result = {'expectedPort': req['port']}
            if current['mode'] == 'none':
                condition = 'disabled'
            elif current['mode'] == 'auto':
                condition = 'automatic'
            else:
                ports = [current[p + '.port'] if current[p + '.host'] == '127.0.0.1' else None
                         for p in ['http', 'https', 'socks']]
                condition = 'ok' if ports.count(req['port']) == 3 else 'partial' if req['port'] in ports else 'other'
                if ports[0]:
                    result['localPort'] = ports[0]
            return dict(result, condition=condition)
        return action in ('ready', 'recover')


def main():
    os.umask(0o077)
    if sys.argv[1] == '--probe':
        schemas()
        return
    guard = Guard(sys.argv[1])
    try:
        for line in sys.stdin:
            try:
                reply = guard.handle(json.loads(line))
            except Exception as exc:
                print(str(exc), file=sys.stderr, flush=True)
                reply = False
            print(json.dumps(reply), flush=True)
    finally:
        guard.restore()


if __name__ == '__main__':
    main()
