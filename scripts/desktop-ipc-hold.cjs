// Test an in-flight operation and control when its real IPC response arrives.
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');

function hold(ipcMain, name) {
  const pending = [];
  ipcMain.removeHandler(name);
  ipcMain.handle(name, (_event, ...args) => new Promise(resolve => pending.push({args, resolve})));
  return pending;
}

// The browser's DOM commit and its IPC message arrive on separate queues.
async function take(pending) {
  for (let i = 0; i < 150 && !pending.length; i++) await wait(20);
  assert.ok(pending.length, 'Expected a pending IPC request');
  return pending.shift();
}

module.exports = {hold, take};
