function graphIdLookup(value) {
  const raw = String(value ?? '').trim();
  if (/^(investor|founder)-/i.test(raw)) return { aliases: [], elementId: '' };
  if (raw.startsWith('neo4j:')) return { aliases: [], elementId: raw.slice('neo4j:'.length) };
  const aliases = new Set(raw ? [raw] : []);
  if (/^[+-]?\\d+(?:\\.0+)?$/.test(raw)) {
    const numeric = Number(raw);
    if (Number.isSafeInteger(numeric)) {
      aliases.add(String(numeric));
      aliases.add(`${numeric}.0`);
    }
  }
  return { aliases: [...aliases], elementId: raw };
}

function sameGraphId(left, right) {
  const a = graphIdLookup(left);
  const b = graphIdLookup(right);
  return a.elementId === b.elementId || a.aliases.some(value => b.aliases.includes(value));
}

module.exports = { graphIdLookup, sameGraphId };
