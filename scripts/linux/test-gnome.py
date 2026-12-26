"""Tests the real Gio schemas with an isolated settings backend, never the desktop bus."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory() as directory:
    env = dict(os.environ, HOME=directory, XDG_CONFIG_HOME=directory, GSETTINGS_BACKEND='keyfile')
    command = ['/usr/bin/python3', '-I', str(Path(__file__).with_name('gnome-proxy.py'))]

    def settings(field, value=None):
        section, _, key = field.rpartition('.')
        schema = 'org.gnome.system.proxy' + ('.' + section if section else '')
        args = ['get', schema, key] if value is None else ['set', schema, key, value]
        return subprocess.check_output(['gsettings', *args], text=True, env=env).strip()

    def launch():
        return subprocess.Popen([*command, directory], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)

    def call(action, port=34567, **rest):
        p.stdin.write(json.dumps(dict(action=action, port=port, **rest)) + '\n')
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    subprocess.run([*command, '--probe'], env=env, check=True)
    settings('mode', 'auto')
    settings('http.host', 'old.example')
    settings('http.port', '8888')
    settings('http.use-authentication', 'true')
    settings('http.authentication-password', 'never-read-this')
    p = launch()
    assert call('inspect')['condition'] == 'automatic'
    assert call('enable', lan=True, exclusions=['internal.example'])
    assert call('inspect')['condition'] == 'ok'
    assert 'internal.example' in settings('ignore-hosts')
    assert '192.168.0.0/16' in settings('ignore-hosts')
    assert 'never-read-this' not in Path(directory, 'gnome-proxy.json').read_text()
    assert call('enable', port=34568, respectExternal=True)
    assert call('restore')
    assert settings('mode') == "'auto'"
    assert settings('http.host') == "'old.example'"
    assert settings('http.port') == '8888'
    assert settings('http.use-authentication') == 'true'
    assert call('enable')
    settings('http.host', 'other.example')
    settings('http.port', '9999')
    assert call('inspect')['condition'] == 'partial'
    assert not call('enable', port=34569, respectExternal=True)
    assert call('restore')
    assert settings('http.host') == "'other.example'"
    assert settings('http.port') == '9999'
    assert settings('mode') == "'manual'"
    assert call('enable')
    p.stdin.close()
    assert p.wait(timeout=5) == 0
    assert settings('http.port') == '9999'
    p = launch()
    assert call('enable')
    p.kill()
    p.wait(timeout=5)
    p = launch()
    assert call('ready')
    assert settings('http.port') == '9999'
    assert not Path(directory, 'gnome-proxy.json').exists()
    p.stdin.close()
    assert p.wait(timeout=5) == 0
    print('GNOME proxy checks passed: restore, external takeover, EOF and crash recovery')
