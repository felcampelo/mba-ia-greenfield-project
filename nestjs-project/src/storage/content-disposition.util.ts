const UNSAFE_IN_QUOTED_STRING = /[^\x20-\x7e]|["\\%]/g;
const UNESCAPED_BY_ENCODE_URI = /['()*]/g;

/**
 * Builds an attachment header (RFC 6266) for a filename chosen by the user:
 * a plain ASCII fallback plus the exact name, percent-encoded in UTF-8.
 */
export function attachmentDisposition(filename: string): string {
  const fallback = filename.replace(UNSAFE_IN_QUOTED_STRING, '_');
  const encoded = encodeURIComponent(filename).replace(
    UNESCAPED_BY_ENCODE_URI,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
