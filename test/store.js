export function memory() {
  const data = new Map();
  const held = new Set();
  const secrets = new Map();
  return {
    secret: { get: async key => secrets.get(key), set: async (key, value) => { secrets.set(key, value); },
      delete: async key => { secrets.delete(key); } },
    get: async key => structuredClone(data.get(key)),
    put: async (key, value) => data.set(key, structuredClone(value)),
    delete: async key => data.delete(key),
    list: async prefix => [...data].filter(([key]) => key.startsWith(prefix)).map(([, s]) => structuredClone(s)),
    async lock(key, work) {
      if (held.has(key)) throw new Error('Space busy');
      held.add(key);
      try { return await work(); } finally { held.delete(key); }
    },
  };
}
