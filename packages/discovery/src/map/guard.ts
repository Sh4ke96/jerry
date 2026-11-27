import { maskExcerpt, scanForInjection } from '../knowledge.js';
import { LIMITS } from './types.js';

/**
 * What may enter a map: names shaped like identifiers and path patterns, never values. Every
 * extracted string passes through here: token-like segments are masked the way maskExcerpt masks
 * excerpts, and text that matches JERRY's prompt-injection rules is withheld.
 */

const PHP_CLASS = /^\\?[A-Za-z_\x80-￿][A-Za-z0-9_\x80-￿]*(?:\\[A-Za-z_\x80-￿][A-Za-z0-9_\x80-￿]*)*$/;
const IDENTIFIER = /^[A-Za-z_$\x80-￿][A-Za-z0-9_$\x80-￿]*$/;
const TABLE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/;
/** Route names ("admin.users.index"), middleware ("auth:sanctum", "throttle:60,1"), environments. */
const LABEL = /^[A-Za-z0-9_][A-Za-z0-9_.:,\-]*$/;
/** A module specifier: no spaces, quotes, angle brackets or hashes. */
const SPECIFIER = /^[\p{L}\p{N}_\-.~{}/:?*@()[\]$+,=!&%]*$/u;
/** A URL path pattern: like a specifier, without query strings (? only in an optional {parameter?}) or assignments. */
const PATH = /^[\p{L}\p{N}_\-.~{}/:?*@()[\]$+,!%]*$/u;
/** Like maskExcerpt's pattern, per path segment: a long run that mixes letters and digits. */
const TOKEN_LIKE = /^[A-Za-z0-9_\-+]{24,}={0,2}$/;

const injectionCache = new Map<string, string | null>();

/** The injection rule a text matches, or null. Runs the rules of knowledge.ts over the text. */
export function injectionRule(text: string): string | null {
  const cached = injectionCache.get(text);
  if (cached !== undefined) return cached;
  const result = scanForInjection([{ path: 'map-text.txt', size: text.length, mtimeMs: 0 }], () => text);
  const rule = result.findings[0]?.rule ?? null;
  if (injectionCache.size > 50_000) injectionCache.clear();
  injectionCache.set(text, rule);
  return rule;
}

const fits = (text: string, max: number = LIMITS.nameLength): boolean => text.length > 0 && text.length <= max;

export const isPhpClassName = (text: string): boolean => fits(text, LIMITS.idLength - 40) && PHP_CLASS.test(text);
export const isIdentifier = (text: string): boolean => fits(text) && IDENTIFIER.test(text);
export const isTableName = (text: string): boolean => fits(text, 120) && TABLE.test(text);
export const isLabel = (text: string): boolean => fits(text, 120) && LABEL.test(text) && injectionRule(text) === null;

function tokenLike(segment: string): boolean {
  return TOKEN_LIKE.test(segment) && /\d/.test(segment) && /[A-Za-z]/.test(segment);
}

/**
 * A URL path pattern fit for a node ("/admin/recipes/{id}"), with token-like segments masked; null
 * when the text is not a path (a host, spaces, quotes...) or matches an injection rule.
 */
export function cleanPath(text: string): string | null {
  if (!fits(text) || text.includes('://') || text.startsWith('//') || !PATH.test(text) || /\?(?!\})/.test(text)) return null;
  if (injectionRule(text) !== null) return null;
  const masked = text
    .split('/')
    .map((segment) => (tokenLike(segment) ? '…' : segment))
    .join('/');
  return masked;
}

/** A module specifier ("components/Cart", "./x", "@/lib/a") fit to keep in facts, or null. */
export function cleanSpecifier(text: string): string | null {
  if (!fits(text, 300) || text.includes('://') || !SPECIFIER.test(text)) return null;
  return injectionRule(text) === null ? text : null;
}

/** Whether a string literal may be quoted in an unresolved item's text: a name or a path pattern, nothing else. */
export const shownString = (text: string): boolean => isIdentifier(text) || isLabel(text) || cleanPath(text) !== null;

/** Text of an unresolved item: shortened, token-like strings masked, withheld when it reads like an instruction. */
export function unresolvedText(text: string): string {
  const masked = maskExcerpt(text.replace(/\s+/g, ' '));
  const rule = injectionRule(masked);
  if (rule !== null) return `[withheld: matches the ${rule} rule]`;
  const short = masked.length > LIMITS.nameLength ? `${masked.slice(0, LIMITS.nameLength - 1)}…` : masked;
  return short === '' ? '(empty)' : short;
}

/** Cuts a reason to the contract's length. */
export const reasonText = (text: string): string => (text.length > LIMITS.reasonLength ? `${text.slice(0, LIMITS.reasonLength - 1)}…` : text);

/** Files a scan never opens, whatever an extractor wants: environment files, keys, framework config values. */
export function isForbiddenFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (name.startsWith('.env') || /^env.*\.json$/.test(name) || name.endsWith('.env')) return true;
  if (/\.(pem|key|p12|pfx|crt|cer|der|jks|keystore|kdbx)$/.test(name)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)/.test(name) || name === '.npmrc' || name === '.netrc' || name === 'auth.json') return true;
  if (/^config\/.*\.php$/i.test(path)) return true;
  if (/(^|\/)(secrets?|credentials?)(\/|\.)/i.test(path)) return true;
  return false;
}
