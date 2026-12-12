/** Bound each chunk without cutting UTF-16 surrogate pairs. */
export function chunkText(text: string, limit = 3800): string[] {
  const chunks: string[] = [];
  while (text.length > limit) {
    let end = limit;
    for (const boundary of ["\n", "。", ". ", " "]) {
      const cut = text.lastIndexOf(boundary, limit - 1);
      if (cut >= limit / 2) { end = cut + 1; break; }
    }
    if (/[\uD800-\uDBFF]/.test(text.charAt(end-1))) end--;
    if (end <= 0) throw new Error("分段长度过小");
    chunks.push(text.slice(0,end));
    text = text.slice(end);
  }
  if (text) chunks.push(text);
  return chunks;
}
