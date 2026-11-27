/**
 * Text a model wrote (a change story, a finding's card, a title, a path) on its way to the terminal.
 * C0 and C1 control characters are removed, except newline and tab. That takes out ESC and the
 * one-byte CSI, so such text cannot move the cursor, recolour or clear the screen, set the window
 * title or overwrite what JERRY printed; carriage return and backspace go for the same reason.
 * JSON output needs none of this: JSON.stringify escapes control characters itself.
 */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

export function printable(text: string): string {
  return text.replace(CONTROL_CHARACTERS, '');
}
