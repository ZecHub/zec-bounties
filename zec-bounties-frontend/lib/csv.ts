export function escapeCsvValue(value: unknown): string {
  const text = value == null ? "" : String(value);
  const neutralized =
    /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;

  if (
    neutralized.includes(",") ||
    neutralized.includes('"') ||
    neutralized.includes("\n") ||
    neutralized.includes("\r")
  ) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}
