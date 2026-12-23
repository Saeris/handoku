/**
 * The two-character spelling Code 39 and Code 93 share for the characters neither has.
 *
 * Both hold digits, capitals and a few marks. Everything else in ASCII is one of four shift characters and a letter: `+A` is `a`, `$A` is control-A. In Code 93 the shifts are characters of their own, so there is no doubt when one is meant. In Code 39 they are the ordinary `$`, `%`, `/` and `+`, so only the caller can know.
 */

/** What `%` followed by A to Z stands for. */
const PERCENT = `\u001B\u001C\u001D\u001E\u001F;<=>?[\\]^_{|}~\u007F\u0000@\`\u007F\u007F\u007F`;

/**
 * Expand a text, given which characters are the shifts for `$`, `%`, `/` and `+` in that order.
 *
 * `null` where a shift is followed by something it cannot shift, which means the text was not written this way.
 */
export const expandAscii = (text: string, shifts: string): string | null => {
  let out = ``;
  for (let i = 0; i < text.length; i++) {
    const shift = shifts.indexOf(text[i]);
    if (shift === -1) {
      out += text[i];
      continue;
    }
    i++;
    const letter = i < text.length ? text.charCodeAt(i) : 0;
    if (letter < 65 || letter > 90) return null;
    out +=
      shift === 1
        ? PERCENT[letter - 65]
        : String.fromCharCode(letter + [-64, 0, -32, 32][shift]);
  }
  return out;
};
