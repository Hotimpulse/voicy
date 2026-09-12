export function cleanTranscript(input: string): string {
  const text = input
    .replace(
      /[\[(]\s*(?:speaks?\s+in\s+a\s+foreign\s+language|speaking\s+(?:in\s+a\s+)?foreign\s+language|foreign\s+language|inaudible|unintelligible|silence|music|noise|laughter|applause)\s*[\])]/gi,
      ' '
    )
    .replace(/\b(?:speaks?\s+in\s+a\s+foreign\s+language|speaking\s+(?:in\s+a\s+)?foreign\s+language)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([([{])\s+/g, '$1')
    .trim();

  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}
