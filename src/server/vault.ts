import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Secret storage for a local, single-user tool.
 * Windows: DPAPI (CurrentUser scope) via PowerShell — no key file to manage.
 * Fallback: AES-256-GCM with a machine-local key file restricted to the current user.
 */

// Keep the legacy folder name on Windows so existing encrypted secrets keep working.
const APPDATA_DIR = process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'e2e-tester')
  : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'e2e-tester');

function powershell(script: string, input: string): string {
  const res = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
  ], { input, encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`DPAPI failed: ${res.stderr.trim() || res.error?.message || 'unknown error'}`);
  }
  return res.stdout.trim();
}

const PROTECT_SCRIPT = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $p=[System.Security.Cryptography.ProtectedData]::Protect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Convert]::ToBase64String($p)`;
const UNPROTECT_SCRIPT = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $p=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Convert]::ToBase64String($p)`;

function getFallbackKey(): Buffer {
  fs.mkdirSync(APPDATA_DIR, { recursive: true });
  const keyPath = path.join(APPDATA_DIR, 'vault.key');
  if (fs.existsSync(keyPath)) {
    return Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('base64'), { mode: 0o600 });
  if (process.platform === 'win32') {
    const user = `${process.env.USERDOMAIN || process.env.COMPUTERNAME}\\${process.env.USERNAME}`;
    spawnSync('icacls', [keyPath, '/inheritance:r', '/grant:r', `"${user}:(F)"`], { windowsHide: true });
  }
  return key;
}

export function encrypt(plain: string): string {
  if (process.platform === 'win32') {
    try {
      return 'dpapi:' + powershell(PROTECT_SCRIPT, Buffer.from(plain, 'utf8').toString('base64'));
    } catch {
      // fall through to AES fallback
    }
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getFallbackKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `aes:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function decrypt(stored: string): string {
  if (stored.startsWith('dpapi:')) {
    return Buffer.from(powershell(UNPROTECT_SCRIPT, stored.slice(6)), 'base64').toString('utf8');
  }
  if (stored.startsWith('aes:')) {
    const [, ivB64, tagB64, dataB64] = stored.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getFallbackKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  }
  throw new Error('Unknown encrypted value format');
}
