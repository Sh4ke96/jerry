import { countLines, isDigit, isIdentPart, isIdentStart, TokenSink, type LexResult } from './tokens.js';

/**
 * A TypeScript / JavaScript (and JSX) lexer for structure: identifiers, strings with their value,
 * template literals (literal parts kept, each ${...} expression lexed as code and shown as ${} in
 * the template's value), regular expression literals skipped, comments skipped, lines kept.
 * Strings end at a line break, so an apostrophe in JSX text costs at most the rest of its line.
 * One pass over the text, no backtracking.
 */

const PUNCT3 = new Set(['...', '===', '!==', '**=', '??=', '&&=', '||=', '>>>', '<<=', '>>=']);
const PUNCT2 = new Set(['=>', '?.', '??', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '**', '|=', '&=', '^=']);
/** After these words a slash starts a regular expression, not a division. */
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

interface TemplateFrame {
  /** Index of the template token being built. */
  token: number;
  value: string;
  /** Open braces inside the current ${...} expression. */
  braces: number;
}

export function lexTypeScript(text: string, maxDepth = 200): LexResult {
  const sink = new TokenSink(maxDepth);
  const length = text.length;
  const frames: TemplateFrame[] = [];
  let line = 1;
  let index = 0;

  const regexAllowed = (): boolean => {
    const previous = sink.tokens[sink.tokens.length - 1];
    if (previous === undefined) return true;
    if (previous.kind === 'name') return REGEX_AFTER_WORDS.has(previous.value);
    // After } a slash is more often JSX (<Item a={x} />) than a regular expression.
    if (previous.kind === 'punct') return previous.value !== ')' && previous.value !== ']' && previous.value !== '}';
    return false;
  };

  /** Scans template text from `at` (just after ` or after the } closing an expression); returns where it stopped. */
  const scanTemplate = (frame: TemplateFrame, at: number): number => {
    while (at < length) {
      const current = text[at]!;
      if (current === '\\' && at + 1 < length) {
        if (text[at + 1] === '\n') line += 1;
        frame.value += text[at + 1];
        at += 2;
        continue;
      }
      if (current === '`') {
        sink.tokens[frame.token]!.value = frame.value;
        sink.tokens[frame.token]!.extent = sink.tokens.length;
        frames.pop();
        return at + 1;
      }
      if (current === '$' && text[at + 1] === '{') {
        frame.value += '${}';
        sink.tokens[frame.token]!.dynamic = true;
        frame.braces = 0;
        return at + 2;
      }
      if (current === '\n') line += 1;
      frame.value += current;
      at += 1;
    }
    sink.errors.push({ line, message: 'unterminated template literal' });
    sink.tokens[frame.token]!.value = frame.value;
    sink.tokens[frame.token]!.extent = sink.tokens.length;
    frames.pop();
    return length;
  };

  while (index < length && !sink.stopped) {
    const code = text.charCodeAt(index);
    const char = text[index]!;
    if (char === '\n') {
      line += 1;
      index += 1;
      continue;
    }
    if (code === 32 || code === 9 || code === 13 || code === 12 || code === 11 || code === 0xfeff) {
      index += 1;
      continue;
    }
    if (char === '/' && text[index + 1] === '/') {
      const end = text.indexOf('\n', index);
      index = end === -1 ? length : end;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      const stop = end === -1 ? length : end + 2;
      if (end === -1) sink.errors.push({ line, message: 'unterminated comment' });
      line += countLines(text, index, stop);
      index = stop;
      continue;
    }
    // Inside a ${...} expression: braces count, and the closing one resumes the template.
    const frame = frames[frames.length - 1];
    if (frame !== undefined && char === '{') {
      frame.braces += 1;
    } else if (frame !== undefined && char === '}') {
      if (frame.braces === 0) {
        index = scanTemplate(frame, index + 1);
        continue;
      }
      frame.braces -= 1;
    }
    if (char === '`') {
      const token = sink.push('template', '', line);
      const created: TemplateFrame = { token, value: '', braces: 0 };
      frames.push(created);
      index = scanTemplate(created, index + 1);
      continue;
    }
    if (char === "'" || char === '"') {
      let value = '';
      let at = index + 1;
      let closed = false;
      while (at < length) {
        const current = text[at]!;
        if (current === '\\' && at + 1 < length) {
          const next = text[at + 1]!;
          if (next === '\n') line += 1;
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          at += 2;
          continue;
        }
        if (current === char) {
          closed = true;
          break;
        }
        if (current === '\n') break;
        value += current;
        at += 1;
      }
      sink.push('string', value, line);
      if (!closed) sink.errors.push({ line, message: 'unterminated string' });
      index = closed ? at + 1 : at;
      continue;
    }
    if (char === '/' && regexAllowed()) {
      // A regular expression literal: up to an unescaped / outside a [...] class, on one line.
      let at = index + 1;
      let inClass = false;
      let closed = false;
      while (at < length) {
        const current = text[at]!;
        if (current === '\n') break;
        if (current === '\\') {
          at += 2;
          continue;
        }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) {
          closed = true;
          break;
        }
        at += 1;
      }
      if (closed) {
        at += 1;
        while (at < length && isIdentPart(text.charCodeAt(at))) at += 1;
        sink.push('punct', 'regex', line);
        index = at;
        continue;
      }
      // Not a regular expression after all: a division.
    }
    if (isIdentStart(code) || char === '$') {
      let end = index + 1;
      while (end < length && (isIdentPart(text.charCodeAt(end)) || text[end] === '$')) end += 1;
      sink.push('name', text.slice(index, end), line);
      index = end;
      continue;
    }
    if (isDigit(code) || (char === '.' && isDigit(text.charCodeAt(index + 1)))) {
      let end = index + 1;
      while (end < length && (isIdentPart(text.charCodeAt(end)) || text[end] === '.')) end += 1;
      sink.push('number', text.slice(index, end), line);
      index = end;
      continue;
    }
    const three = text.slice(index, index + 3);
    if (PUNCT3.has(three)) {
      sink.push('punct', three, line);
      index += 3;
      continue;
    }
    const two = text.slice(index, index + 2);
    if (PUNCT2.has(two)) {
      sink.push('punct', two, line);
      index += 2;
      continue;
    }
    sink.push('punct', char, line);
    index += 1;
  }
  return sink.finish(line);
}
