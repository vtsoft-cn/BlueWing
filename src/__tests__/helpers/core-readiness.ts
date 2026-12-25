import type { ChildProcess } from 'node:child_process';

// The first launch can take several seconds on Windows. Wait for the actual
// listener startup message and report early exits separately from timeouts.
export function waitForCore(child: ChildProcess, readLog: () => string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('No sing-box startup message after 8 s\n' + readLog())), 8000);
    function finish(error?: Error) {
      clearTimeout(timer);
      child.stdout!.off('data', check);
      child.stderr!.off('data', check);
      child.off('error', finish);
      child.off('close', closed);
      if (error) reject(error);
      else resolve();
    }
    function closed(code: number | null, signal: NodeJS.Signals | null) {
      finish(new Error(`sing-box exited before startup (${signal ?? code})\n${readLog()}`));
    }
    function check() {
      if (readLog().includes('sing-box started') && child.exitCode === null) finish();
    }
    child.stdout!.on('data', check);
    child.stderr!.on('data', check);
    child.once('error', finish);
    child.once('close', closed);
    check();
  });
}
