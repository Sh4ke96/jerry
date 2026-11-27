import { countLines, isDigit, isIdentPart, isIdentStart, TokenSink, type LexResult } from './tokens.js';

/**
 * A PHP lexer for structure: names (qualified with backslashes), variables, strings with their
 * value, numbers and punctuation. Comments, inline HTML outside <?php ... ?>, heredoc and nowdoc
 * bodies are skipped; line numbers are kept. One pass over the text, no backtracking.
 */

const PUNCT3 = new Set(['?->', '...', '<=>', '===', '!==', '**=', '??=', '<<=', '>>=']);
const PUNCT2 = new Set(['::', '->', '=>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '.=', '%=', '??', '<<', '>>', '**', '|=', '&=', '^=']);

export function lexPhp(text: string, maxDepth = 200): LexResult {
  const sink = new TokenSink(maxDepth);
  const length = text.length;
  let line = 1;
  let index = 0;

  // Inline HTML until the first open tag.
  const skipHtml = (): void => {
    const open = text.indexOf('<?', index);
    const end = open === -1 ? length : open;
    line += countLines(text, index, end);
    if (open === -1) {
      index = length;
      return;
    }
    index = text.startsWith('<?php', open) ? open + 5 : text.startsWith('<?=', open) ? open + 3 : open + 2;
  };
  skipHtml();

  while (index < length && !sink.stopped) {
    const code = text.charCodeAt(index);
    const char = text[index]!;
    if (char === '\n') {
      line += 1;
      index += 1;
      continue;
    }
    if (code === 32 || code === 9 || code === 13 || code === 12 || code === 11) {
      index += 1;
      continue;
    }
    if (char === '?' && text[index + 1] === '>') {
      index += 2;
      skipHtml();
      continue;
    }
    // Comments: //, # (but not #[ attributes), /* */.
    if ((char === '/' && text[index + 1] === '/') || (char === '#' && text[index + 1] !== '[')) {
      let end = text.indexOf('\n', index);
      if (end === -1) end = length;
      // A line comment also ends at a closing tag (searched within the line only: linear time).
      const close = text.slice(index, end).indexOf('?>');
      if (close !== -1) {
        index += close;
        continue;
      }
      index = end;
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
    if (char === '#' && text[index + 1] === '[') {
      sink.push('punct', '[', line);
      index += 2;
      continue;
    }
    if (char === '$' && index + 1 < length && isIdentStart(text.charCodeAt(index + 1))) {
      let end = index + 2;
      while (end < length && isIdentPart(text.charCodeAt(end))) end += 1;
      sink.push('var', text.slice(index + 1, end), line);
      index = end;
      continue;
    }
    if (char === "'") {
      const startLine = line;
      let value = '';
      let at = index + 1;
      let closed = false;
      while (at < length) {
        const current = text[at]!;
        if (current === '\\' && (text[at + 1] === "'" || text[at + 1] === '\\')) {
          value += text[at + 1];
          at += 2;
          continue;
        }
        if (current === "'") {
          closed = true;
          break;
        }
        if (current === '\n') line += 1;
        value += current;
        at += 1;
      }
      if (!closed) sink.errors.push({ line: startLine, message: 'unterminated string' });
      sink.push('string', value, startLine);
      index = at + 1;
      continue;
    }
    if (char === '"' || char === '`') {
      const startLine = line;
      let value = '';
      let dynamic = char === '`';
      let at = index + 1;
      let closed = false;
      while (at < length) {
        const current = text[at]!;
        if (current === '\\' && at + 1 < length) {
          const next = text[at + 1]!;
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          if (next === '\n') line += 1;
          at += 2;
          continue;
        }
        if (current === char) {
          closed = true;
          break;
        }
        if (current === '$' && at + 1 < length && (isIdentStart(text.charCodeAt(at + 1)) || text[at + 1] === '{')) dynamic = true;
        if (current === '{' && text[at + 1] === '$') dynamic = true;
        if (current === '\n') line += 1;
        value += current;
        at += 1;
      }
      if (!closed) sink.errors.push({ line: startLine, message: 'unterminated string' });
      sink.push('string', value, startLine, dynamic);
      index = at + 1;
      continue;
    }
    if (char === '<' && text.startsWith('<<<', index)) {
      // Heredoc / nowdoc: <<<ID, <<<"ID" or <<<'ID', closed by a line starting (after indentation) with ID.
      let at = index + 3;
      while (text[at] === ' ' || text[at] === '\t') at += 1;
      const quote = text[at] === "'" || text[at] === '"' ? text[at]! : '';
      if (quote !== '') at += 1;
      const idStart = at;
      while (at < length && isIdentPart(text.charCodeAt(at))) at += 1;
      const id = text.slice(idStart, at);
      if (id !== '' && isIdentStart(text.charCodeAt(idStart))) {
        const startLine = line;
        let lineStart = text.indexOf('\n', at);
        let end = -1;
        while (lineStart !== -1) {
          line += 1;
          let probe = lineStart + 1;
          while (text[probe] === ' ' || text[probe] === '\t') probe += 1;
          if (text.startsWith(id, probe) && !isIdentPart(text.charCodeAt(probe + id.length))) {
            end = probe + id.length;
            break;
          }
          lineStart = text.indexOf('\n', lineStart + 1);
        }
        if (end === -1) {
          sink.errors.push({ line: startLine, message: 'unterminated heredoc' });
          end = length;
        }
        sink.push('string', '', startLine, quote !== "'");
        index = end;
        continue;
      }
    }
    if (isIdentStart(code) || (char === '\\' && index + 1 < length && isIdentStart(text.charCodeAt(index + 1)))) {
      let end = index + (char === '\\' ? 1 : 0);
      for (;;) {
        while (end < length && isIdentPart(text.charCodeAt(end))) end += 1;
        if (text[end] === '\\' && end + 1 < length && isIdentStart(text.charCodeAt(end + 1))) {
          end += 1;
          continue;
        }
        break;
      }
      sink.push('name', text.slice(index, end), line);
      index = end;
      continue;
    }
    if (isDigit(code)) {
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
