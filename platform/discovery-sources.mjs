import { isIP } from 'node:net';

const MAX_SOURCES = 8;
const MAX_TITLE_LENGTH = 160;
const MAX_URL_LENGTH = 2048;
const PROVENANCE = 'owner-supplied';
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

export function normalizeDiscoverySources(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SOURCES) {
    throw new TypeError(`Provide an array of up to ${MAX_SOURCES} source references.`);
  }

  const seen = new Set();
  return value.map((source, index) => {
    const label = `Source ${index + 1}`;
    if (
      !source || typeof source !== 'object' || Array.isArray(source) ||
      (source.provenance !== undefined && source.provenance !== PROVENANCE)
    ) {
      throw new TypeError(`${label} must be an owner-supplied reference.`);
    }

    const { title, url } = source;
    if (
      typeof title !== 'string' || title.length > MAX_TITLE_LENGTH ||
      CONTROL_CHARACTERS.test(title) || !title.trim()
    ) {
      throw new TypeError(`${label} needs a title of 1–${MAX_TITLE_LENGTH} characters.`);
    }
    const badUrl = () => new TypeError(
      `${label} needs a public HTTPS URL without credentials (up to ${MAX_URL_LENGTH} characters).`,
    );
    if (
      typeof url !== 'string' || url.length > MAX_URL_LENGTH ||
      CONTROL_CHARACTERS.test(url) || /\s|\\/u.test(url.trim()) || !/^https:\/\/[^/]/iu.test(url.trim())
    ) {
      throw badUrl();
    }

    const parsed = URL.parse(url.trim());
    if (!parsed) throw badUrl();
    const host = parsed.hostname.replace(/\.$/u, '');
    const literal = host.startsWith('[') ? host.slice(1, -1) : host;
    if (
      !host.includes('.') || isIP(literal) || /\.(?:localhost|local|internal|test|invalid)$/u.test(host) ||
      parsed.username || parsed.password || parsed.href.length > MAX_URL_LENGTH
    ) {
      throw badUrl();
    }

    if (seen.has(parsed.href)) throw new TypeError(`${label} duplicates an earlier reference.`);
    seen.add(parsed.href);
    return { title: title.trim(), url: parsed.href, provenance: PROVENANCE };
  });
}
