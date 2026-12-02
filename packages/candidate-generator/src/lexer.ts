// A conservative tokenizer for the JavaScript and JSON text of Candidate and reference files. It reads text only and
// never evaluates it. Constructs it cannot analyse safely are rejected rather than guessed:
//   - regular expression literals (their body could hide any text),
//   - template literals with substitutions,
//   - backslashes outside string literals (identifier escapes),
//   - non-ASCII characters outside strings and comments, private names (#x) and hashbangs.
import { GeneratorError } from './errors.ts';

export type TokenKind = 'id' | 'num' | 'str' | 'punct';

export interface Token {
  readonly kind: TokenKind;
  readonly value: string; // decoded value for strings, source text otherwise
  readonly line: number; // 1-based
}

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>',
  '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '?', ':', '=', '.', '@',
];

// After these tokens a "/" starts a regular expression literal, which this reader refuses.
const REGEX_AFTER_PUNCT = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^',
  '=>', '==', '===', '!=', '!==', '&&', '||', '??', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>', '>>>', '...']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

export const KEYWORDS = new Set(['async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete',
  'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new',
  'null', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while',
  'with', 'yield', 'as', 'get', 'set']);

const isIdStart = (c: string) => /[A-Za-z_$]/.test(c);
const isIdPart = (c: string) => /[A-Za-z0-9_$]/.test(c);

function decodeEscape(text: string, i: number, location: string): { value: string; next: number } {
  const c = text[i];
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
  if (c === undefined) throw new GeneratorError('unsupported_syntax', location);
  if (c in simple && !(c === '0' && /[0-9]/.test(text[i + 1] ?? ''))) return { value: simple[c]!, next: i + 1 };
  if (c === 'x') {
    const hex = text.slice(i + 1, i + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new GeneratorError('unsupported_syntax', location);
    return { value: String.fromCharCode(parseInt(hex, 16)), next: i + 3 };
  }
  if (c === 'u') {
    if (text[i + 1] === '{') {
      const end = text.indexOf('}', i + 2);
      const hex = end < 0 ? '' : text.slice(i + 2, end);
      if (!/^[0-9a-fA-F]{1,6}$/.test(hex) || parseInt(hex, 16) > 0x10ffff) throw new GeneratorError('unsupported_syntax', location);
      return { value: String.fromCodePoint(parseInt(hex, 16)), next: end + 1 };
    }
    const hex = text.slice(i + 1, i + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new GeneratorError('unsupported_syntax', location);
    return { value: String.fromCharCode(parseInt(hex, 16)), next: i + 5 };
  }
  if (c === '\n' || c === '\r' || /[1-9]/.test(c)) throw new GeneratorError('unsupported_syntax', location); // continuation / octal
  return { value: c, next: i + 1 };
}

export function tokenize(text: string, location: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const last = () => tokens.at(-1);
  if (text.startsWith('#!')) throw new GeneratorError('unsupported_syntax', `${location}:1`);
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    const at = `${location}:${line}`;
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new GeneratorError('unsupported_syntax', at);
      for (let k = i; k < end; k++) if (text[k] === '\n') line++;
      i = end + 2;
      continue;
    }
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < text.length && isIdPart(text[j]!)) j++;
      tokens.push({ kind: 'id', value: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < text.length && /[0-9A-Za-z_.]/.test(text[j]!)) j++;
      tokens.push({ kind: 'num', value: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let value = '';
      for (;;) {
        const d = text[j];
        if (d === undefined) throw new GeneratorError('unsupported_syntax', at);
        if (d === c) break;
        if (c === '`' && d === '$' && text[j + 1] === '{') throw new GeneratorError('unsupported_syntax', at);
        if (d === '\n') {
          if (c !== '`') throw new GeneratorError('unsupported_syntax', at);
          line++;
        }
        if (d === '\\') {
          const decoded = decodeEscape(text, j + 1, at);
          value += decoded.value;
          j = decoded.next;
          continue;
        }
        value += d;
        j++;
      }
      tokens.push({ kind: 'str', value, line });
      i = j + 1;
      continue;
    }
    if (c === '/') {
      // A "/" that is not a comment is either division or a regular expression literal. Telling them apart needs a
      // parser, and a wrong guess could hide text inside a fake string. Stage 1 refuses both.
      const prev = last();
      const startsRegex = prev === undefined || (prev.kind === 'punct' && REGEX_AFTER_PUNCT.has(prev.value)) ||
        (prev.kind === 'id' && REGEX_AFTER_WORD.has(prev.value));
      throw new GeneratorError('unsupported_syntax', startsRegex ? `${at}:regex` : `${at}:division`);
    }
    const punct = PUNCTUATORS.find((p) => text.startsWith(p, i));
    if (punct === undefined) throw new GeneratorError('unsupported_syntax', at); // '#', '\\', non-ASCII, control characters
    tokens.push({ kind: 'punct', value: punct, line });
    i += punct.length;
  }
  return tokens;
}

// Literal stream: kind and value of every token (comments and layout removed).
export function literalStream(tokens: readonly Token[]): string[] {
  return tokens.map((t) => `${t.kind}:${t.value}`);
}

// Structural stream: identifiers and literals are replaced by their kind, keywords and punctuation are kept. A copy
// with renamed identifiers, changed strings or numbers, new comments or new layout gives the same stream.
export function structuralStream(tokens: readonly Token[]): string[] {
  return tokens.map((t) => {
    if (t.kind === 'id') return KEYWORDS.has(t.value) ? `k:${t.value}` : 'I';
    if (t.kind === 'str') return 'S';
    if (t.kind === 'num') return 'N';
    return `p:${t.value}`;
  });
}
