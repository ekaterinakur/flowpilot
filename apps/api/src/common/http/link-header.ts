// Delimiters inside URI references and quoted parameters do not separate links.
function splitHeader(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  let uri = false;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (escaped) escaped = false;
    else if (quoted && character === '\\') escaped = true;
    else if (!uri && character === '"') quoted = !quoted;
    else if (!quoted && character === '<') {
      if (uri) throw new Error('Invalid Link header');
      uri = true;
    } else if (!quoted && character === '>') {
      if (!uri) throw new Error('Invalid Link header');
      uri = false;
    } else if (!quoted && !uri && character === delimiter) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (quoted || uri) throw new Error('Invalid Link header');
  parts.push(value.slice(start).trim());
  return parts;
}

export function getLinkTarget(header: string | undefined, relation: string): string | undefined {
  if (!header) return undefined;
  let target: string | undefined;
  for (const value of splitHeader(header, ',')) {
    const [reference, ...parameters] = splitHeader(value, ';');
    const uri = /^<([^<>]*)>$/.exec(reference);
    if (!uri) throw new Error('Invalid Link header');
    let relations: string[] | undefined;
    for (const parameter of parameters) {
      const match =
        /^([!#$%&'*+\-.^_`|~\w]+)\s*=\s*("(?:[^"\\]|\\.)*"|[!#$%&'*+\-.^_`|~\w]+)$/.exec(parameter);
      if (!match) throw new Error('Invalid Link header');
      // RFC 8288: use only the first rel parameter on a link.
      if (match[1].toLowerCase() === 'rel' && relations === undefined) {
        const raw = match[2];
        const decoded = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : raw;
        relations = decoded.split(/\s+/);
      }
    }
    if (
      target === undefined &&
      relations?.some((value) =>
        relation.includes(':')
          ? value === relation
          : value.toLowerCase() === relation.toLowerCase(),
      )
    )
      target = uri[1];
  }
  return target;
}
