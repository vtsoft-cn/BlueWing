import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveDataDir } from '../main/system/DataDirResolver';

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bluewing-datadir-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const portable = path.join(root, 'portable');
  const user = path.join(root, 'user');
  const write = (dir: string, text: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bluewing.json'), text);
  };
  const read = (dir: string) => fs.readFileSync(path.join(dir, 'bluewing.json'), 'utf8');
  const resolve = (elevated = false) => resolveDataDir(portable, user, elevated);
  return { portable, user, write, read, resolve };
}

describe('DataDirResolver', () => {
  test('a new writable installation marks its portable home without a second data tree', t => {
    const { portable, user, resolve } = fixture(t);
    assert.equal(resolve(), portable);
    assert.deepEqual(fs.readdirSync(portable), ['.portable-mode']);
    assert.equal(fs.existsSync(user), false);
    assert.equal(resolve(true), portable);
  });

  test('the selected portable directory remains stable after elevation or a second installation', t => {
    const { portable, user, resolve, write, read } = fixture(t);
    assert.equal(resolve(), portable);
    write(portable, 'local');
    write(user, 'other');
    assert.equal(resolve(true), portable);
    assert.equal(resolve(), portable);
    assert.equal(read(portable), 'local');
    assert.equal(read(user), 'other');
  });

  test('an existing user directory is never moved, merged or removed', t => {
    const { portable, user, resolve, write, read } = fixture(t);
    write(user, 'current');
    fs.writeFileSync(path.join(user, 'vpn-profiles.json'), 'user settings');
    assert.equal(resolve(), user);
    assert.equal(fs.existsSync(portable), false);
    assert.deepEqual(fs.readdirSync(user).sort(), ['bluewing.json', 'vpn-profiles.json']);
    assert.equal(read(user), 'current');
  });

  test('a user store takes priority over an unmarked directory in either launch mode', t => {
    const { portable, user, resolve, write, read } = fixture(t);
    write(user, 'current');
    write(portable, 'unmarked');
    assert.equal(resolve(), user);
    assert.equal(resolve(true), user);
    assert.equal(read(portable), 'unmarked');
    assert.equal(read(user), 'current');
    assert.equal(fs.existsSync(path.join(portable, '.portable-mode')), false);
  });

  test('an administrator launch never imports stranded data into an empty user directory', t => {
    const { portable, user, resolve, write, read } = fixture(t);
    write(portable, 'unmarked');
    assert.equal(resolve(true), user);
    assert.deepEqual(fs.readdirSync(user), []);
    assert.equal(read(portable), 'unmarked');
  });

  test('an unwritable installation uses the user directory without copying files', t => {
    const { portable, user, resolve } = fixture(t);
    fs.writeFileSync(portable, 'not a directory');
    assert.equal(resolve(), user);
    assert.deepEqual(fs.readdirSync(user), []);
    assert.equal(fs.readFileSync(portable, 'utf8'), 'not a directory');
  });

  test('a writable portable-only installation does not need a migration step', t => {
    const { portable, user, resolve, write, read } = fixture(t);
    write(portable, 'local');
    assert.equal(resolve(), portable);
    assert.equal(resolve(true), portable);
    assert.equal(read(portable), 'local');
    assert.equal(fs.existsSync(user), false);
  });
});
