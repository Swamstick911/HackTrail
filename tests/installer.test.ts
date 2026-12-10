import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extensionDigest, powerShellInstaller, shellInstaller } from '../src/platform/installer.js';

const digest = 'a'.repeat(64);
let directory: string | undefined;
afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('one-line installers', () => {
  it('embed this server and the checksum of the extension it serves', () => {
    const shell = shellInstaller('https://trail.example.org', digest);
    expect(shell).toContain("origin='https://trail.example.org'");
    expect(shell).toContain(`expected='${digest}'`);
    expect(shell).toContain(
      'swamstick911.hacktrail/account?origin=https%3A%2F%2Ftrail.example.org',
    );
    const power = powerShellInstaller('https://trail.example.org', digest);
    expect(power).toContain("$expected = '" + digest + "'");
    expect(power).toContain('Get-FileHash -Algorithm SHA256');
    // A piped PowerShell script must not exit the user's shell.
    expect(power).not.toMatch(/\bexit\b/);
  });
  it('produce valid POSIX shell', () => {
    if (process.platform === 'win32') return;
    directory = mkdtempSync(join(tmpdir(), 'hacktrail-installer-'));
    const file = join(directory, 'install.sh');
    writeFileSync(file, shellInstaller('http://127.0.0.1:47657', digest));
    expect(() => execFileSync('sh', ['-n', file])).not.toThrow();
  });
  it('refuse origins that could break out of the script', () => {
    expect(() => shellInstaller("https://x.org'; rm -rf ~; '", digest)).toThrow();
    expect(() => powerShellInstaller('https://x.org$(whoami)', digest)).toThrow();
  });
  it('explain when the server has no extension package', () => {
    expect(shellInstaller('https://trail.example.org', null)).toContain('exit 1');
    expect(powerShellInstaller('https://trail.example.org', null)).toContain('Write-Error');
  });
  it('hash the extension file', () => {
    directory = mkdtempSync(join(tmpdir(), 'hacktrail-installer-'));
    const file = join(directory, 'x.vsix');
    writeFileSync(file, 'hello');
    expect(extensionDigest(file)).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
  });
});
