/**
 * The one rule for handoff text in a task file (QA 008 L3): spaces and tabs at line ends are not part of a value, and
 * line breaks are `\n`. The export, the parser and the comparison with the stored handoff all apply it, so a stored
 * value with trailing spaces survives the round trip database -> task.md -> database without counting as a change.
 */
export function normaliseHandoffText(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .trim();
}
