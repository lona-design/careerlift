// Strip paired emphasis only. Keep literal operators, identifiers, code and
// unmatched markers. Never trim, reflow or interpret the enclosed text.
export function plainAssistantText(text: string) {
  const parts = text.split(/(\\[\\*_`]|`+|\*+|_+|\r?\n[ \t]*\r?\n)/);
  const open: number[] = [];
  let code = "";
  let offset = 0;
  for (let i = 1; i < parts.length; i += 2) {
    const marker = parts[i];
    const start = offset + parts[i - 1].length;
    offset = start + marker.length;
    if (marker.startsWith("`")) {
      if (!code) code = marker;
      else if (code === marker) code = "";
      continue;
    }
    if (code || marker.startsWith("\\")) continue;
    if (marker.includes("\n")) {
      open.length = 0;
      continue;
    }
    if (marker.length > 3) continue;

    const before = text[start - 1] ?? "";
    const after = text[offset] ?? "";
    const opening = open.at(-1);
    if (opening !== undefined && parts[opening] === marker &&
        /\S/.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
      parts[opening] = parts[i] = "";
      open.pop();
    } else if (!/[\p{L}\p{N}]/u.test(before) && /\S/.test(after)) {
      open.push(i);
    }
  }
  return parts.join("");
}
