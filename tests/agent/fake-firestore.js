'use strict';

/**
 * fake-firestore.js — Minimal in-memory subset of the Firestore Admin API.
 *
 * It supports exactly the operations the agent stores use, so conversations,
 * memory, approvals and usage can be exercised without the emulator or any
 * network. It is a test double, not a Firestore emulator: it does not model
 * security rules, indexes or real transaction isolation.
 */

function createFakeFirestore() {
  const collections = new Map(); // collectionPath -> Map(docId -> data)
  let autoId = 0;

  function coll(path) {
    if (!collections.has(path)) collections.set(path, new Map());
    return collections.get(path);
  }

  function snap(id, data) {
    return { id, exists: true, data: () => ({ ...data }) };
  }
  function missing(id) {
    return { id, exists: false, data: () => undefined };
  }

  class DocRef {
    constructor(path, id) {
      this.path = path;
      this.id = id;
    }
    get _store() { return coll(this.path); }
    collection(name) { return new CollectionRef(`${this.path}/${this.id}/${name}`); }
    async get() {
      const row = this._store.get(this.id);
      return row ? snap(this.id, row) : missing(this.id);
    }
    async set(data, opts) {
      const current = this._store.get(this.id);
      const next = opts && opts.merge && current ? { ...current, ...data } : { ...data };
      this._store.set(this.id, next);
    }
    async update(data) {
      const current = this._store.get(this.id);
      if (!current) throw new Error('NOT_FOUND');
      this._store.set(this.id, { ...current, ...data });
    }
    async create(data) {
      if (this._store.has(this.id)) throw new Error('ALREADY_EXISTS');
      this._store.set(this.id, { ...data });
    }
    async delete() { this._store.delete(this.id); }
  }

  class CollectionRef {
    constructor(path, opts = {}) {
      this.path = path;
      this._filters = opts.filters || [];
      this._orders = opts.orders || [];
      this._limit = opts.limit ?? null;
    }
    _clone(patch) {
      return new CollectionRef(this.path, {
        filters: patch.filters ?? this._filters,
        orders: patch.orders ?? this._orders,
        limit: patch.limit ?? this._limit
      });
    }
    where(field, op, value) {
      if (op !== '==') throw new Error(`fake-firestore: unsupported operator ${op}`);
      return this._clone({ filters: [...this._filters, { field, value }] });
    }
    orderBy(field, dir = 'asc') {
      return this._clone({ orders: [...this._orders, { field, dir }] });
    }
    limit(n) { return this._clone({ limit: n }); }
    doc(id) { return new DocRef(this.path, id || `auto_${++autoId}`); }
    async get() {
      let rows = Array.from(coll(this.path).entries()).map(([id, d]) => ({ id, ...d }));
      for (const f of this._filters) rows = rows.filter(r => r[f.field] === f.value);
      for (const o of [...this._orders].reverse()) {
        rows.sort((a, b) => {
          if (a[o.field] === b[o.field]) return 0;
          return (a[o.field] < b[o.field] ? -1 : 1) * (o.dir === 'desc' ? -1 : 1);
        });
      }
      if (this._limit != null) rows = rows.slice(0, this._limit);
      return {
        docs: rows.map(r => ({ ...snap(r.id, r), ref: new DocRef(this.path, r.id) }))
      };
    }
    count() {
      const self = this;
      return {
        get: async () => {
          const snap = await self.get();
          return { data: () => ({ count: snap.docs.length }) };
        }
      };
    }
  }

  return {
    collection: path => new CollectionRef(path),
    batch() {
      const ops = [];
      return {
        delete(ref) { ops.push(() => ref.delete()); },
        set(ref, data, opts) { ops.push(() => ref.set(data, opts)); },
        async commit() { for (const op of ops) await op(); }
      };
    },
    async runTransaction(fn) {
      const t = {
        get: ref => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
        update: (ref, data) => ref.update(data),
        delete: ref => ref.delete()
      };
      return fn(t);
    }
  };
}

module.exports = { createFakeFirestore };
