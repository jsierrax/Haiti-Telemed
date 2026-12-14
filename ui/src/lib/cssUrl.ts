/**
 * Turns an imported asset address into a CSS url("...") value. Raw SVG data addresses can contain
 * quotes, spaces, line breaks and "#", which would make an unquoted url() invalid, so they are escaped.
 */
export function cssUrl(href: string): string {
  const safe = href.startsWith("data:")
    ? href.replace(/\\/g, "%5C").replace(/"/g, "%22").replace(/#/g, "%23").replace(/\r?\n/g, "%0A")
    : href;
  return `url("${safe}")`;
}
