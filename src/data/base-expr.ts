/* ============================================================
 * bz-reader · .base 表达式求值器（data/base-expr.ts）
 *
 * 社区目录的官方 lint 禁止 new Function / eval，所以 .base 的过滤、公式
 * 表达式改由本文件里的小型词法 + 递归下降解释器求值。只支持 Bases 常
 * 用子集：字面量、成员访问、下标、函数调用、if 惰性求值、布尔/比较/
 * 算术运算、正则字面量，以及 Obsidian Bases 的 contains/containsAny/
 * matches/format 方法。
 * ============================================================ */

export interface BaseExprHelpers {
  formatDate(value: string, pattern: string): string;
  containsValue(receiver: unknown, needle: unknown): boolean;
  containsAnyValue(receiver: unknown, needles: unknown[]): boolean;
  matchesPattern(receiver: unknown, pattern: unknown): boolean;
  textOf(value: unknown): string;
}

type TokenKind = 'num' | 'str' | 'regex' | 'ident' | 'punct' | 'eof';

interface Token {
  kind: TokenKind;
  text: string;
  pos: number;
  num?: number;
  regex?: RegExp;
}

type Expr =
  | { kind: 'lit'; value: unknown }
  | { kind: 'ident'; name: string }
  | { kind: 'member'; object: Expr; property: Expr; computed: boolean; optional: boolean }
  | { kind: 'call'; callee: Expr; args: Expr[]; optional: boolean }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'logical'; op: string; left: Expr; right: Expr }
  | { kind: 'cond'; test: Expr; consequent: Expr; alternate: Expr }
  | { kind: 'array'; items: Expr[] };

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$\u0080-\uffff]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$\u0080-\uffff]/.test(ch);
}

function readQuoted(expr: string, start: number): { value: string; end: number } {
  const quote = expr[start];
  let i = start + 1;
  let out = '';
  const simple: Record<string, string> = {
    n: '\n',
    r: '\r',
    t: '\t',
    b: '\b',
    f: '\f',
    v: '\v',
    '0': '\0',
    '\\': '\\',
    "'": "'",
    '"': '"',
    '`': '`',
  };
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === '\\') {
      const next = expr[i + 1] ?? '';
      if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(expr.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(expr.slice(i + 2, i + 6), 16));
        i += 6;
        continue;
      }
      if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(expr.slice(i + 2, i + 4))) {
        out += String.fromCharCode(parseInt(expr.slice(i + 2, i + 4), 16));
        i += 4;
        continue;
      }
      out += simple[next] ?? next;
      i += 2;
      continue;
    }
    if (ch === quote) return { value: out, end: i + 1 };
    out += ch;
    i += 1;
  }
  throw new Error('unterminated string literal');
}

function readRegex(expr: string, start: number): { regex: RegExp; end: number } {
  let i = start + 1;
  let inClass = false;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      const pattern = expr.slice(start + 1, i);
      i += 1;
      let flags = '';
      while (i < expr.length && /[a-z]/i.test(expr[i])) {
        flags += expr[i];
        i += 1;
      }
      return { regex: new RegExp(pattern, flags), end: i };
    }
    i += 1;
  }
  throw new Error('unterminated regular expression');
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  const three = ['===', '!=='];
  const two = ['==', '!=', '<=', '>=', '&&', '||', '??', '?.', '**'];
  let prevCanRegex = true;
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && expr[i + 1] === '*') {
      const end = expr.indexOf('*/', i + 2);
      if (end < 0) throw new Error('unterminated block comment');
      i = end + 2;
      continue;
    }
    if (ch === '/' && expr[i + 1] === '/') {
      const end = expr.indexOf('\n', i + 2);
      i = end < 0 ? expr.length : end;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const read = readQuoted(expr, i);
      tokens.push({ kind: 'str', text: read.value, pos: i });
      i = read.end;
      prevCanRegex = false;
      continue;
    }
    if (ch === '/' && prevCanRegex) {
      const read = readRegex(expr, i);
      tokens.push({ kind: 'regex', text: read.regex.source, pos: i, regex: read.regex });
      i = read.end;
      prevCanRegex = false;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(expr[i + 1] ?? ''))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(expr.slice(i));
      if (!match) throw new Error(`invalid number at ${i}`);
      tokens.push({ kind: 'num', text: match[0], pos: i, num: Number(match[0]) });
      i += match[0].length;
      prevCanRegex = false;
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < expr.length && isIdentPart(expr[j])) j += 1;
      tokens.push({ kind: 'ident', text: expr.slice(i, j), pos: i });
      i = j;
      prevCanRegex = false;
      continue;
    }
    const threeText = expr.slice(i, i + 3);
    if (three.includes(threeText)) {
      tokens.push({ kind: 'punct', text: threeText, pos: i });
      i += 3;
      prevCanRegex = true;
      continue;
    }
    const twoText = expr.slice(i, i + 2);
    if (two.includes(twoText)) {
      tokens.push({ kind: 'punct', text: twoText, pos: i });
      i += 2;
      prevCanRegex = twoText !== '?.';
      continue;
    }
    tokens.push({ kind: 'punct', text: ch, pos: i });
    i += 1;
    prevCanRegex = ch !== ')' && ch !== ']' && ch !== '}' && ch !== '.';
  }
  tokens.push({ kind: 'eof', text: '', pos: expr.length });
  return tokens;
}

interface ParserState {
  tokens: Token[];
  index: number;
}

function peek(p: ParserState): Token {
  return p.tokens[p.index];
}

function matchPunct(p: ParserState, text: string): boolean {
  const token = peek(p);
  if (token.kind === 'punct' && token.text === text) {
    p.index += 1;
    return true;
  }
  return false;
}

function expectPunct(p: ParserState, text: string): void {
  if (!matchPunct(p, text)) {
    throw new Error(`expected "${text}" but found "${peek(p).text}"`);
  }
}

function parseArgs(p: ParserState): Expr[] {
  const args: Expr[] = [];
  if (matchPunct(p, ')')) return args;
  for (;;) {
    args.push(parseExpression(p));
    if (matchPunct(p, ')')) return args;
    expectPunct(p, ',');
  }
}

function parsePrimary(p: ParserState): Expr {
  const token = peek(p);
  if (token.kind === 'num') {
    p.index += 1;
    return { kind: 'lit', value: token.num ?? 0 };
  }
  if (token.kind === 'str') {
    p.index += 1;
    return { kind: 'lit', value: token.text };
  }
  if (token.kind === 'regex') {
    p.index += 1;
    if (!token.regex) throw new Error('invalid regular expression');
    return { kind: 'lit', value: token.regex };
  }
  if (token.kind === 'ident') {
    p.index += 1;
    if (token.text === 'true') return { kind: 'lit', value: true };
    if (token.text === 'false') return { kind: 'lit', value: false };
    if (token.text === 'null') return { kind: 'lit', value: null };
    if (token.text === 'undefined') return { kind: 'lit', value: undefined };
    return { kind: 'ident', name: token.text };
  }
  if (matchPunct(p, '(')) {
    const inner = parseExpression(p);
    expectPunct(p, ')');
    return inner;
  }
  if (matchPunct(p, '[')) {
    const items: Expr[] = [];
    if (!matchPunct(p, ']')) {
      for (;;) {
        items.push(parseExpression(p));
        if (matchPunct(p, ']')) break;
        expectPunct(p, ',');
      }
    }
    return { kind: 'array', items };
  }
  throw new Error(`unexpected token "${token.text}"`);
}

function parsePostfix(p: ParserState): Expr {
  let expr = parsePrimary(p);
  for (;;) {
    const token = peek(p);
    if (token.kind === 'punct' && (token.text === '.' || token.text === '?.')) {
      const optional = token.text === '?.';
      p.index += 1;
      const after = peek(p);
      if (after.kind === 'ident') {
        p.index += 1;
        expr = {
          kind: 'member',
          object: expr,
          property: { kind: 'lit', value: after.text },
          computed: false,
          optional,
        };
        continue;
      }
      if (optional && matchPunct(p, '(')) {
        expr = { kind: 'call', callee: expr, args: parseArgs(p), optional: true };
        continue;
      }
      if (optional && matchPunct(p, '[')) {
        const prop = parseExpression(p);
        expectPunct(p, ']');
        expr = { kind: 'member', object: expr, property: prop, computed: true, optional: true };
        continue;
      }
      throw new Error('expected property name');
    }
    if (matchPunct(p, '[')) {
      const prop = parseExpression(p);
      expectPunct(p, ']');
      expr = { kind: 'member', object: expr, property: prop, computed: true, optional: false };
      continue;
    }
    if (matchPunct(p, '(')) {
      expr = { kind: 'call', callee: expr, args: parseArgs(p), optional: false };
      continue;
    }
    break;
  }
  return expr;
}

function parseUnary(p: ParserState): Expr {
  const token = peek(p);
  if (token.kind === 'punct' && (token.text === '!' || token.text === '-' || token.text === '+')) {
    p.index += 1;
    return { kind: 'unary', op: token.text, arg: parseUnary(p) };
  }
  return parsePostfix(p);
}

function parseMultiplicative(p: ParserState): Expr {
  let left = parseUnary(p);
  for (;;) {
    const token = peek(p);
    if (token.kind !== 'punct' || !['*', '/', '%'].includes(token.text)) return left;
    p.index += 1;
    left = { kind: 'binary', op: token.text, left, right: parseUnary(p) };
  }
}

function parseAdditive(p: ParserState): Expr {
  let left = parseMultiplicative(p);
  for (;;) {
    const token = peek(p);
    if (token.kind !== 'punct' || (token.text !== '+' && token.text !== '-')) return left;
    p.index += 1;
    left = { kind: 'binary', op: token.text, left, right: parseMultiplicative(p) };
  }
}

function parseRelational(p: ParserState): Expr {
  let left = parseAdditive(p);
  for (;;) {
    const token = peek(p);
    if (token.kind !== 'punct' || !['<', '>', '<=', '>='].includes(token.text)) return left;
    p.index += 1;
    left = { kind: 'binary', op: token.text, left, right: parseAdditive(p) };
  }
}

function parseEquality(p: ParserState): Expr {
  let left = parseRelational(p);
  for (;;) {
    const token = peek(p);
    if (token.kind !== 'punct' || !['==', '!=', '===', '!=='].includes(token.text)) return left;
    p.index += 1;
    left = { kind: 'binary', op: token.text, left, right: parseRelational(p) };
  }
}

function parseLogicalAnd(p: ParserState): Expr {
  let left = parseEquality(p);
  for (;;) {
    if (!matchPunct(p, '&&')) return left;
    left = { kind: 'logical', op: '&&', left, right: parseEquality(p) };
  }
}

function parseLogicalOr(p: ParserState): Expr {
  let left = parseLogicalAnd(p);
  for (;;) {
    if (!matchPunct(p, '||')) return left;
    left = { kind: 'logical', op: '||', left, right: parseLogicalAnd(p) };
  }
}

function parseNullish(p: ParserState): Expr {
  let left = parseLogicalOr(p);
  for (;;) {
    if (!matchPunct(p, '??')) return left;
    left = { kind: 'logical', op: '??', left, right: parseLogicalOr(p) };
  }
}

function parseConditional(p: ParserState): Expr {
  const test = parseNullish(p);
  if (!matchPunct(p, '?')) return test;
  const consequent = parseConditional(p);
  expectPunct(p, ':');
  const alternate = parseConditional(p);
  return { kind: 'cond', test, consequent, alternate };
}

function parseExpression(p: ParserState): Expr {
  return parseConditional(p);
}

function parseWhole(expr: string): Expr {
  const state: ParserState = { tokens: tokenize(expr), index: 0 };
  const node = parseExpression(state);
  const rest = peek(state);
  if (rest.kind !== 'eof') throw new Error(`unexpected token "${rest.text}"`);
  return node;
}

function toNumberValue(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null) return 0;
  if (value === undefined) return NaN;
  if (typeof value === 'string') return Number(value);
  if (value instanceof Date) return value.getTime();
  return NaN;
}

function arithmeticText(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  return '';
}

function addValues(left: unknown, right: unknown): unknown {
  if (typeof left === 'number' && typeof right === 'number') return left + right;
  if (typeof left === 'string' || typeof right === 'string') {
    return arithmeticText(left) + arithmeticText(right);
  }
  if (
    typeof left === 'boolean' ||
    typeof right === 'boolean' ||
    typeof left === 'number' ||
    typeof right === 'number'
  ) {
    return toNumberValue(left) + toNumberValue(right);
  }
  return NaN;
}

function looseEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if ((left === null || left === undefined) && (right === null || right === undefined)) return true;
  if (typeof left === 'number' && typeof right === 'string') return left === Number(right);
  if (typeof left === 'string' && typeof right === 'number') return Number(left) === right;
  if (typeof left === 'boolean') return looseEqual(left ? 1 : 0, right);
  if (typeof right === 'boolean') return looseEqual(left, right ? 1 : 0);
  return false;
}

function applyBinary(op: string, left: unknown, right: unknown): unknown {
  if (op === '==') return looseEqual(left, right);
  if (op === '!=') return !looseEqual(left, right);
  if (op === '===') return left === right;
  if (op === '!==') return left !== right;
  if (op === '+' ) return addValues(left, right);
  if (op === '-') return toNumberValue(left) - toNumberValue(right);
  if (op === '*') return toNumberValue(left) * toNumberValue(right);
  if (op === '/') return toNumberValue(left) / toNumberValue(right);
  if (op === '%') return toNumberValue(left) % toNumberValue(right);
  if (op === '<' || op === '>' || op === '<=' || op === '>=') {
    if (typeof left === 'string' && typeof right === 'string') {
      if (op === '<') return left < right;
      if (op === '>') return left > right;
      if (op === '<=') return left <= right;
      return left >= right;
    }
    const a = toNumberValue(left);
    const b = toNumberValue(right);
    if (op === '<') return a < b;
    if (op === '>') return a > b;
    if (op === '<=') return a <= b;
    return a >= b;
  }
  throw new Error(`unsupported operator "${op}"`);
}

function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function resolveIdentifier(name: string, scope: Record<string, unknown>): unknown {
  if (name === 'this') return hasOwn(scope, '__this') ? scope.__this : scope.this;
  return hasOwn(scope, name) ? scope[name] : undefined;
}

function propertyKey(node: Expr, scope: Record<string, unknown>, helpers: BaseExprHelpers): string {
  const raw = evalNode(node, scope, helpers);
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'bigint') {
    return String(raw);
  }
  throw new Error('property key must be a string or number');
}

function getMember(
  receiver: unknown,
  key: string,
  helpers: BaseExprHelpers,
): unknown {
  if (receiver === null || receiver === undefined) return undefined;
  if (key === 'contains') {
    return (needle: unknown): boolean => helpers.containsValue(receiver, needle);
  }
  if (key === 'containsAny') {
    return (...needles: unknown[]): boolean => helpers.containsAnyValue(receiver, needles);
  }
  if (key === 'matches') {
    return (value: unknown): boolean => helpers.matchesPattern(receiver, value);
  }
  if (key === 'format') {
    return (pattern: unknown): string =>
      helpers.formatDate(helpers.textOf(receiver), helpers.textOf(pattern));
  }
  const holder = receiver as Record<string, unknown>;
  return holder[key];
}

function invoke(
  fn: unknown,
  thisArg: unknown,
  args: unknown[],
  label: string,
): unknown {
  if (typeof fn !== 'function') throw new Error(`${label} is not a function`);
  const callable = fn as (...callArgs: unknown[]) => unknown;
  const result: unknown = callable.apply(thisArg, args);
  return result;
}

function evalNode(node: Expr, scope: Record<string, unknown>, helpers: BaseExprHelpers): unknown {
  if (node.kind === 'lit') return node.value;
  if (node.kind === 'array') {
    return node.items.map((item) => evalNode(item, scope, helpers));
  }
  if (node.kind === 'ident') return resolveIdentifier(node.name, scope);
  if (node.kind === 'member') {
    const receiver = evalNode(node.object, scope, helpers);
    if (receiver === null || receiver === undefined) {
      if (node.optional) return undefined;
      throw new Error('cannot read property of null');
    }
    const key = propertyKey(node.property, scope, helpers);
    return getMember(receiver, key, helpers);
  }
  if (node.kind === 'call') {
    if (node.callee.kind === 'ident' && node.callee.name === 'if') {
      const condition = node.args[0] ? evalNode(node.args[0], scope, helpers) : undefined;
      if (condition) return node.args[1] ? evalNode(node.args[1], scope, helpers) : undefined;
      return node.args[2] ? evalNode(node.args[2], scope, helpers) : undefined;
    }
    if (node.callee.kind === 'member') {
      const receiver = evalNode(node.callee.object, scope, helpers);
      if (receiver === null || receiver === undefined) {
        if (node.optional || node.callee.optional) return undefined;
        throw new Error('cannot call method of null');
      }
      const key = propertyKey(node.callee.property, scope, helpers);
      const fn = getMember(receiver, key, helpers);
      const args = node.args.map((arg) => evalNode(arg, scope, helpers));
      return invoke(fn, receiver, args, key);
    }
    const fn = evalNode(node.callee, scope, helpers);
    if (node.optional && (fn === null || fn === undefined)) return undefined;
    const args = node.args.map((arg) => evalNode(arg, scope, helpers));
    const label = node.callee.kind === 'ident' ? node.callee.name : 'expression';
    return invoke(fn, undefined, args, label);
  }
  if (node.kind === 'unary') {
    const value = evalNode(node.arg, scope, helpers);
    if (node.op === '!') return !value;
    if (node.op === '-') return -toNumberValue(value);
    return toNumberValue(value);
  }
  if (node.kind === 'logical') {
    const left = evalNode(node.left, scope, helpers);
    if (node.op === '&&') return left ? evalNode(node.right, scope, helpers) : left;
    if (node.op === '||') return left ? left : evalNode(node.right, scope, helpers);
    return left === null || left === undefined ? evalNode(node.right, scope, helpers) : left;
  }
  if (node.kind === 'binary') {
    const left = evalNode(node.left, scope, helpers);
    const right = evalNode(node.right, scope, helpers);
    return applyBinary(node.op, left, right);
  }
  const test = evalNode(node.test, scope, helpers);
  return test
    ? evalNode(node.consequent, scope, helpers)
    : evalNode(node.alternate, scope, helpers);
}

export function compileBaseExpression(
  expr: string,
  helpers: BaseExprHelpers,
): (scope: Record<string, unknown>) => unknown {
  const ast = parseWhole(expr);
  return (scope: Record<string, unknown>): unknown => evalNode(ast, scope, helpers);
}