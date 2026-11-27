/**
 * Tokens shared by the PHP and TypeScript lexers of the map engine. A lexer skips comments and
 * keeps strings as single tokens, so a route written inside a comment or a string is never seen as
 * code. Brackets are paired while lexing (each opening and closing bracket knows its partner), so
 * the extractors walk structure without any regular expression over a whole file.
 */

export type TokenKind = 'name' | 'var' | 'string' | 'template' | 'number' | 'punct';

export interface Token {
  kind: TokenKind;
  /** name: the identifier (PHP: a qualified name with backslashes); var: the PHP variable without $; string: the cooked value; punct: the symbol. */
  value: string;
  /** 1-based line where the token starts. */
  line: number;
  /** For a bracket: the index of its partner, -1 when it has none. */
  pair: number;
  /** A string with interpolation (PHP "$x", heredoc, a template literal with ${}): its value is not a literal. */
  dynamic?: boolean;
  /** A template literal: the index after the last token of its ${...} expressions (they follow it in the list). */
  extent?: number;
}

export interface LexResult {
  tokens: Token[];
  /** Problems the lexer recovered from (unbalanced brackets, an unterminated comment or string, nesting too deep). */
  errors: Array<{ line: number; message: string }>;
  /** The nesting cap stopped the lexer: the tokens end early. */
  stopped: boolean;
}

const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Pairs brackets as tokens are pushed; recovers from a stray closer by ignoring it. */
export class TokenSink {
  readonly tokens: Token[] = [];
  readonly errors: Array<{ line: number; message: string }> = [];
  stopped = false;
  private readonly stack: number[] = [];

  constructor(private readonly maxDepth: number) {}

  get depth(): number {
    return this.stack.length;
  }

  push(kind: TokenKind, value: string, line: number, dynamic = false): number {
    const index = this.tokens.length;
    const token: Token = { kind, value, line, pair: -1 };
    if (dynamic) token.dynamic = true;
    this.tokens.push(token);
    if (kind !== 'punct') return index;
    if (OPENERS[value] !== undefined) {
      if (this.stack.length >= this.maxDepth) {
        this.errors.push({ line, message: `brackets nested deeper than ${this.maxDepth}` });
        this.stopped = true;
        return index;
      }
      this.stack.push(index);
    } else if (CLOSERS[value] !== undefined) {
      const wanted = CLOSERS[value];
      // Find the nearest matching opener; openers left above it were never closed.
      let at = this.stack.length - 1;
      while (at >= 0 && this.tokens[this.stack[at]!]!.value !== wanted) at -= 1;
      if (at < 0) {
        this.errors.push({ line, message: `unmatched "${value}"` });
        return index;
      }
      if (at !== this.stack.length - 1) this.errors.push({ line, message: `unclosed bracket before "${value}"` });
      const opener = this.stack[at]!;
      this.stack.length = at;
      this.tokens[opener]!.pair = index;
      token.pair = opener;
    }
    return index;
  }

  finish(lastLine: number): LexResult {
    // Reported where the outermost unclosed bracket opens: everything after it may be misread.
    if (this.stack.length > 0 && !this.stopped) this.errors.push({ line: this.tokens[this.stack[0]!]?.line ?? lastLine, message: `${this.stack.length} bracket(s) never closed` });
    return { tokens: this.tokens, errors: this.errors, stopped: this.stopped };
  }
}

export const isIdentStart = (code: number): boolean => (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code >= 0x80;
export const isIdentPart = (code: number): boolean => isIdentStart(code) || (code >= 48 && code <= 57);
export const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/** Counts newlines in text[from, to) — used when a skipped region spans lines. */
export function countLines(text: string, from: number, to: number): number {
  let lines = 0;
  for (let index = text.indexOf('\n', from); index !== -1 && index < to; index = text.indexOf('\n', index + 1)) lines += 1;
  return lines;
}

// ---------------------------------------------------------------------------
// Token-walking helpers used by both extractors
// ---------------------------------------------------------------------------

export const isPunct = (token: Token | undefined, value: string): boolean => token !== undefined && token.kind === 'punct' && token.value === value;
export const isName = (token: Token | undefined, value?: string): boolean => token !== undefined && token.kind === 'name' && (value === undefined || token.value === value);
export const isNameCI = (token: Token | undefined, value: string): boolean => token !== undefined && token.kind === 'name' && token.value.toLowerCase() === value;

/** The arguments between an opening bracket and its partner, split at top-level commas: [start, end) ranges. */
export function splitArgs(tokens: readonly Token[], open: number): Array<[number, number]> {
  const close = tokens[open]?.pair ?? -1;
  if (close < 0) return [];
  const args: Array<[number, number]> = [];
  let start = open + 1;
  let index = open + 1;
  while (index < close) {
    const token = tokens[index]!;
    if (token.kind === 'punct' && OPENERS[token.value] !== undefined && token.pair > index) {
      index = token.pair + 1;
      continue;
    }
    if (token.kind === 'punct' && token.value === ',') {
      if (index > start) args.push([start, index]);
      start = index + 1;
    }
    index += 1;
  }
  if (close > start) args.push([start, close]);
  return args;
}

/** A plain string literal when the range is exactly one non-interpolated string token. */
export function literalOf(tokens: readonly Token[], range: [number, number] | undefined): string | null {
  if (range === undefined || range[1] - range[0] !== 1) return null;
  const token = tokens[range[0]]!;
  return token.kind === 'string' && token.dynamic !== true ? token.value : null;
}

export const isOpener = (token: Token | undefined): boolean => token !== undefined && token.kind === 'punct' && OPENERS[token.value] !== undefined;
