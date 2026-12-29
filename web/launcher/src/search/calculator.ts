/** The calculator of the search pane (README R34). */


type Token = { readonly kind: 'number'; readonly value: number } | { readonly kind: 'op'; readonly op: string };

const OPERATORS = '+-*/^%()';
export const DIGITS = '0123456789.';

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === ' ') {
      index++;
    } else if (DIGITS.includes(char)) {
      let end = index;
      while (end < text.length && DIGITS.includes(text[end])) {
        end++;
      }
      const part = text.slice(index, end);
      // `Number('.')` and `Number('1.2.3')` are NaN; `Number('')` cannot happen here.
      const value = Number(part);
      if (!Number.isFinite(value)) {
        return null;
      }
      tokens.push({ kind: 'number', value });
      index = end;
    } else {
      const op = char === '×' || char === 'x' ? '*' : char === '÷' ? '/' : char === '−' ? '-' : char;
      if (!OPERATORS.includes(op)) {
        return null;
      }
      tokens.push({ kind: 'op', op });
      index++;
    }
  }
  return tokens;
}

/**
 * A recursive descent parser: `sum = product (('+' | '-') product)*`, `product = power (('*' | '/') power)*`,
 * `unary = ('-' | '+') unary | power`, `power = postfix ('^' unary)?`, `postfix = atom '%'?`, `atom = number | '(' sum ')'`.
 * So `-2^2` is -4 and `2^-1` is 0.5, as on a calculator.
 * Throws on a syntax problem.
 */
function evaluate(tokens: ReadonlyArray<Token>): number {
  let position = 0;
  const peek = (): Token | undefined => tokens[position];
  const takeOp = (ops: string): string | null => {
    const token = peek();
    if (token?.kind === 'op' && ops.includes(token.op)) {
      position++;
      return token.op;
    }
    return null;
  };
  const atom = (): number => {
    const token = peek();
    if (token === undefined) {
      throw new SyntaxError('The expression ends early');
    }
    position++;
    if (token.kind === 'number') {
      return token.value;
    }
    if (token.op !== '(') {
      throw new SyntaxError(`Unexpected ${token.op}`);
    }
    const value = sum();
    if (takeOp(')') === null) {
      throw new SyntaxError('A bracket is not closed');
    }
    return value;
  };
  const postfix = (): number => {
    const value = atom();
    return takeOp('%') === null ? value : value / 100;
  };
  const power = (): number => {
    const base = postfix();
    return takeOp('^') === null ? base : base ** unary();
  };
  const unary = (): number => (takeOp('-') !== null ? -unary() : takeOp('+') !== null ? unary() : power());
  const product = (): number => {
    let value = unary();
    for (let op = takeOp('*/'); op !== null; op = takeOp('*/')) {
      const right = unary();
      value = op === '*' ? value * right : value / right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    for (let op = takeOp('+-'); op !== null; op = takeOp('+-')) {
      const right = product();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };
  const value = sum();
  if (position !== tokens.length) {
    throw new SyntaxError('Text after the expression');
  }
  return value;
}

/** A number for people: at most `digits` significant digits (12 for sums, 6 for units), no exponent below 1e21. */
export function formatNumber(value: number, digits = 12): string {
  const rounded = Number(value.toPrecision(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * The value of a sum such as `12*(3+4)`, `2^10`, `15% * 80` or `7 ÷ 2`. Null for text that is not a sum, for a single
 * number, and for a result that is not a finite number (`1/0`).
 */
export function calculate(query: string): { readonly expression: string; readonly value: string } | null {
  const trimmed = query.trim();
  // "2+2=" is the same sum.
  const expression = (trimmed.endsWith('=') ? trimmed.slice(0, -1) : trimmed).trim();
  const tokens = tokenize(expression);
  if (tokens === null || !tokens.some(token => token.kind === 'op' && token.op !== '(' && token.op !== ')')) {
    return null;
  }
  // "-5" alone is a number, not a sum.
  if (tokens.length === 2 && tokens[0].kind === 'op' && tokens[0].op === '-') {
    return null;
  }
  try {
    const value = evaluate(tokens);
    return Number.isFinite(value) ? { expression, value: formatNumber(value) } : null;
  } catch (problem) {
    if (problem instanceof SyntaxError) {
      return null;
    }
    throw problem;
  }
}
