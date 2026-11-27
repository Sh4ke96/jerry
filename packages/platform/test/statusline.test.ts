import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { jerryPaths, lastKnownWindows, readStatuslineLimits, rememberStatuslineLimits } from '../src/index.js';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jerry-statusline-limits-'));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

let counter = 0;
function freshHome(): string {
  counter += 1;
  return path.join(base, `home-${counter}`);
}

const READ_AT = '2026-11-07T12:00:00.000Z';
const FIVE_HOUR_RESET = '2026-11-07T15:00:00.000Z';
const WEEK_RESET = '2026-11-12T00:00:00.000Z';

function later(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}

function modifiedAt(home: string): number {
  return fs.statSync(jerryPaths(home).statuslineLimitsFile).mtimeMs;
}

describe('JERRY_HOME/run/statusline-limits.json', () => {
  it('remembers the windows of a snapshot with when they were read, and nothing else', () => {
    const home = freshHome();
    expect(readStatuslineLimits(home)).toEqual({});
    const snapshot = { sessionId: 'session-1', cwd: 'D:/Work/shop', model: 'Opus', costUsd: 1.2, fiveHour: { pct: 23.4, resetsAt: FIVE_HOUR_RESET }, sevenDay: { pct: 41.2, resetsAt: WEEK_RESET }, at: READ_AT };
    expect(rememberStatuslineLimits(home, snapshot)).toBe('remembered');
    const expected = { fiveHour: { pct: 23.4, resetsAt: FIVE_HOUR_RESET, readAt: READ_AT }, sevenDay: { pct: 41.2, resetsAt: WEEK_RESET, readAt: READ_AT } };
    expect(readStatuslineLimits(home)).toEqual(expected);
    expect(JSON.parse(fs.readFileSync(jerryPaths(home).statuslineLimitsFile, 'utf8'))).toEqual(expected);
  });

  it('keeps the earlier reading of a window the snapshot lacks', () => {
    const home = freshHome();
    rememberStatuslineLimits(home, { fiveHour: { pct: 23, resetsAt: FIVE_HOUR_RESET }, sevenDay: { pct: 41, resetsAt: WEEK_RESET }, at: READ_AT });
    const next = later(READ_AT, 5 * 60_000);
    expect(rememberStatuslineLimits(home, { fiveHour: { pct: 30, resetsAt: null }, at: next })).toBe('remembered');
    expect(readStatuslineLimits(home)).toEqual({ fiveHour: { pct: 30, resetsAt: null, readAt: next }, sevenDay: { pct: 41, resetsAt: WEEK_RESET, readAt: READ_AT } });
  });

  it('does not write an unchanged reading again within a minute, and refreshes its time after that', () => {
    const home = freshHome();
    const windows = { fiveHour: { pct: 23, resetsAt: FIVE_HOUR_RESET }, sevenDay: { pct: 41, resetsAt: WEEK_RESET } };
    rememberStatuslineLimits(home, { ...windows, at: READ_AT });
    const written = modifiedAt(home);
    expect(rememberStatuslineLimits(home, { ...windows, at: later(READ_AT, 30_000) })).toBe('unchanged');
    expect(modifiedAt(home)).toBe(written);
    expect(readStatuslineLimits(home).fiveHour?.readAt).toBe(READ_AT);
    const afterAMinute = later(READ_AT, 61_000);
    expect(rememberStatuslineLimits(home, { ...windows, at: afterAMinute })).toBe('remembered');
    expect(readStatuslineLimits(home)).toMatchObject({ fiveHour: { readAt: afterAMinute }, sevenDay: { readAt: afterAMinute } });
  });

  it('never replaces a newer reading with an older snapshot, and ignores a snapshot without windows or a readable time', () => {
    const home = freshHome();
    rememberStatuslineLimits(home, { fiveHour: { pct: 50, resetsAt: FIVE_HOUR_RESET }, at: READ_AT });
    expect(rememberStatuslineLimits(home, { fiveHour: { pct: 10, resetsAt: FIVE_HOUR_RESET }, at: later(READ_AT, -60_000) })).toBe('unchanged');
    expect(rememberStatuslineLimits(home, { at: later(READ_AT, 60_000) })).toBe('unchanged');
    expect(rememberStatuslineLimits(home, { fiveHour: { pct: 10, resetsAt: FIVE_HOUR_RESET }, at: 'not a time' })).toBe('unchanged');
    expect(readStatuslineLimits(home)).toEqual({ fiveHour: { pct: 50, resetsAt: FIVE_HOUR_RESET, readAt: READ_AT } });
  });

  it('keeps nothing while the user has paused JERRY', () => {
    const home = freshHome();
    fs.mkdirSync(jerryPaths(home).runDir, { recursive: true });
    fs.writeFileSync(jerryPaths(home).autostartDisabledFile, '');
    expect(rememberStatuslineLimits(home, { fiveHour: { pct: 23, resetsAt: FIVE_HOUR_RESET }, at: READ_AT })).toBe('paused');
    expect(fs.existsSync(jerryPaths(home).statuslineLimitsFile)).toBe(false);
  });

  it('reads nothing from a missing, corrupt or wrongly shaped file, window by window', () => {
    const home = freshHome();
    fs.mkdirSync(jerryPaths(home).runDir, { recursive: true });
    for (const content of ['', 'not json', '[]', 'null', '{"fiveHour":"full"}', '{"fiveHour":{"pct":"23","readAt":"2026-11-07T12:00:00.000Z"}}', '{"fiveHour":{"pct":23}}', '{"fiveHour":{"pct":-1,"readAt":"2026-11-07T12:00:00.000Z"}}', '{"fiveHour":{"pct":23,"readAt":"yesterday"}}']) {
      fs.writeFileSync(jerryPaths(home).statuslineLimitsFile, content);
      expect(readStatuslineLimits(home), content).toEqual({});
    }
    fs.writeFileSync(jerryPaths(home).statuslineLimitsFile, JSON.stringify({ fiveHour: { pct: 23, resetsAt: 'soon', readAt: READ_AT }, sevenDay: { pct: Number.NaN, readAt: READ_AT }, other: 1 }));
    expect(readStatuslineLimits(home)).toEqual({ fiveHour: { pct: 23, resetsAt: null, readAt: READ_AT } });
    // A corrupt file is replaced by the next reading.
    fs.writeFileSync(jerryPaths(home).statuslineLimitsFile, 'not json');
    expect(rememberStatuslineLimits(home, { sevenDay: { pct: 41, resetsAt: WEEK_RESET }, at: READ_AT })).toBe('remembered');
    expect(readStatuslineLimits(home)).toEqual({ sevenDay: { pct: 41, resetsAt: WEEK_RESET, readAt: READ_AT } });
  });
});

describe('the last known plan windows', () => {
  const limits = { fiveHour: { pct: 23, resetsAt: FIVE_HOUR_RESET, readAt: READ_AT }, sevenDay: { pct: 41, resetsAt: WEEK_RESET, readAt: READ_AT } };

  it('count until their reset time passes, each on its own', () => {
    expect(lastKnownWindows(limits, new Date(later(FIVE_HOUR_RESET, -1)))).toEqual({ fiveHour: { pct: 23, resetsAt: FIVE_HOUR_RESET }, sevenDay: { pct: 41, resetsAt: WEEK_RESET } });
    expect(lastKnownWindows(limits, new Date(FIVE_HOUR_RESET))).toEqual({ sevenDay: { pct: 41, resetsAt: WEEK_RESET } });
    expect(lastKnownWindows(limits, new Date(WEEK_RESET))).toEqual({});
    expect(lastKnownWindows({}, new Date(READ_AT))).toEqual({});
  });

  it('count for the length of their window when the reset time is unknown', () => {
    const unknownReset = { fiveHour: { pct: 23, resetsAt: null, readAt: READ_AT }, sevenDay: { pct: 41, resetsAt: null, readAt: READ_AT } };
    const hour = 60 * 60_000;
    expect(lastKnownWindows(unknownReset, new Date(later(READ_AT, 5 * hour)))).toEqual({ fiveHour: { pct: 23, resetsAt: null }, sevenDay: { pct: 41, resetsAt: null } });
    expect(lastKnownWindows(unknownReset, new Date(later(READ_AT, 5 * hour + 1)))).toEqual({ sevenDay: { pct: 41, resetsAt: null } });
    expect(lastKnownWindows(unknownReset, new Date(later(READ_AT, 7 * 24 * hour + 1)))).toEqual({});
  });
});
