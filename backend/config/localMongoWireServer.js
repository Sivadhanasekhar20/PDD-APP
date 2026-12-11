/* ==========================================================================
   Dev/Test Helper: Pure-JS MongoDB Wire Protocol Server (OP_MSG / OP_QUERY)
   Used ONLY in non-production dev/test when mongod cannot be executed locally.
   ========================================================================== */

const net = require('net');
const fs = require('fs');
const path = require('path');
const { BSON, Long, ObjectId } = require('bson');

function cloneDoc(doc) {
  return BSON.deserialize(BSON.serialize(doc), { promoteLongs: false });
}

function normalizeComparable(val) {
  if (val instanceof ObjectId || (val && val._bsontype === 'ObjectId')) {
    return val.toString();
  }
  if (val instanceof Date) return val.getTime();
  if (val && typeof val === 'object' && val._bsontype === 'Long') {
    return Number(val.toString());
  }
  return val;
}

function valuesEqual(a, b) {
  const na = normalizeComparable(a);
  const nb = normalizeComparable(b);
  if (na === nb) return true;
  if (na instanceof RegExp) return na.test(String(nb ?? ''));
  if (Array.isArray(na) && !Array.isArray(nb)) {
    return na.some((item) => valuesEqual(item, nb));
  }
  return false;
}

function getByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setByPath(obj, dotPath, value) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function unsetByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]]) return;
    cur = cur[parts[i]];
  }
  delete cur[parts[parts.length - 1]];
}

function matchesCondition(docValue, cond) {
  if (cond instanceof RegExp) {
    if (Array.isArray(docValue)) return docValue.some((v) => cond.test(String(v)));
    return cond.test(String(docValue ?? ''));
  }

  if (
    cond &&
    typeof cond === 'object' &&
    !Array.isArray(cond) &&
    !(cond instanceof Date) &&
    !(cond instanceof ObjectId) &&
    !cond._bsontype
  ) {
    const keys = Object.keys(cond);
    const hasOps = keys.some((k) => k.startsWith('$'));
    if (!hasOps) {
      return JSON.stringify(normalizeComparable(docValue)) === JSON.stringify(normalizeComparable(cond));
    }

    for (const op of keys) {
      const target = cond[op];
      if (op === '$eq') {
        if (!valuesEqual(docValue, target)) return false;
      } else if (op === '$ne') {
        if (valuesEqual(docValue, target)) return false;
      } else if (op === '$in') {
        if (!Array.isArray(target)) return false;
        if (Array.isArray(docValue)) {
          if (!docValue.some((dv) => target.some((t) => valuesEqual(dv, t)))) return false;
        } else if (!target.some((t) => valuesEqual(docValue, t))) {
          return false;
        }
      } else if (op === '$nin') {
        if (Array.isArray(target) && target.some((t) => valuesEqual(docValue, t))) return false;
      } else if (op === '$gt') {
        if (!(normalizeComparable(docValue) > normalizeComparable(target))) return false;
      } else if (op === '$gte') {
        if (!(normalizeComparable(docValue) >= normalizeComparable(target))) return false;
      } else if (op === '$lt') {
        if (!(normalizeComparable(docValue) < normalizeComparable(target))) return false;
      } else if (op === '$lte') {
        if (!(normalizeComparable(docValue) <= normalizeComparable(target))) return false;
      } else if (op === '$exists') {
        const exists = docValue !== undefined;
        if (Boolean(target) !== exists) return false;
      } else if (op === '$regex') {
        const re =
          target instanceof RegExp
            ? target
            : new RegExp(String(target), cond.$options || '');
        if (!re.test(String(docValue ?? ''))) return false;
      }
    }
    return true;
  }

  return valuesEqual(docValue, cond);
}

function matchesFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$nor') {
      if (Array.isArray(cond) && cond.some((sub) => matchesFilter(doc, sub))) return false;
    } else {
      const val = getByPath(doc, key);
      if (!matchesCondition(val, cond)) return false;
    }
  }
  return true;
}

function applyUpdate(doc, updateSpec) {
  const keys = Object.keys(updateSpec || {});
  const isOperatorUpdate = keys.some((k) => k.startsWith('$'));
  if (!isOperatorUpdate) {
    const preservedId = doc._id;
    const replacement = cloneDoc(updateSpec);
    if (preservedId !== undefined && replacement._id === undefined) {
      replacement._id = preservedId;
    }
    return replacement;
  }

  const next = cloneDoc(doc);
  if (updateSpec.$set) {
    for (const [k, v] of Object.entries(updateSpec.$set)) {
      setByPath(next, k, v);
    }
  }
  if (updateSpec.$setOnInsert && !doc._id) {
    for (const [k, v] of Object.entries(updateSpec.$setOnInsert)) {
      setByPath(next, k, v);
    }
  }
  if (updateSpec.$unset) {
    for (const k of Object.keys(updateSpec.$unset)) {
      unsetByPath(next, k);
    }
  }
  if (updateSpec.$inc) {
    for (const [k, delta] of Object.entries(updateSpec.$inc)) {
      const cur = Number(getByPath(next, k) || 0);
      setByPath(next, k, cur + Number(delta));
    }
  }
  if (updateSpec.$push) {
    for (const [k, v] of Object.entries(updateSpec.$push)) {
      const arr = getByPath(next, k);
      const list = Array.isArray(arr) ? arr : [];
      if (v && typeof v === 'object' && Array.isArray(v.$each)) {
        list.push(...v.$each);
      } else {
        list.push(v);
      }
      setByPath(next, k, list);
    }
  }
  return next;
}

function applyProjection(doc, projection) {
  if (!projection || Object.keys(projection).length === 0) return cloneDoc(doc);
  const entries = Object.entries(projection);
  const isInclusive = entries.some(([k, v]) => k !== '_id' && v);
  if (isInclusive) {
    const out = {};
    if (projection._id !== 0 && doc._id !== undefined) out._id = doc._id;
    for (const [k, v] of entries) {
      if (v) {
        const val = getByPath(doc, k);
        if (val !== undefined) setByPath(out, k, val);
      }
    }
    return out;
  }
  const out = cloneDoc(doc);
  for (const [k, v] of entries) {
    if (!v) unsetByPath(out, k);
  }
  return out;
}

function sortDocs(docs, sortSpec) {
  if (!sortSpec || Object.keys(sortSpec).length === 0) return docs;
  const entries = Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const va = normalizeComparable(getByPath(a, field));
      const vb = normalizeComparable(getByPath(b, field));
      if (va === vb) continue;
      if (va === undefined || va === null) return dir >= 0 ? -1 : 1;
      if (vb === undefined || vb === null) return dir >= 0 ? 1 : -1;
      return va < vb ? (dir >= 0 ? -1 : 1) : dir >= 0 ? 1 : -1;
    }
    return 0;
  });
}

class LocalMongoWireServer {
  constructor(options = {}) {
    this.persistPath = options.persistPath || null;
    this.collections = new Map();
    this.indexes = new Map();
    this.cursors = new Map();
    this.nextCursorId = 1;
    this.nextRequestId = 1;
    this.server = null;
    this.port = 0;

    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath);
        const restored = BSON.deserialize(raw);
        for (const [collName, docs] of Object.entries(restored.collections || {})) {
          this.collections.set(collName, docs);
        }
      } catch {}
    }
  }

  saveSnapshot() {
    if (!this.persistPath) return;
    try {
      const data = {};
      for (const [name, docs] of this.collections.entries()) {
        data[name] = docs;
      }
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      fs.writeFileSync(this.persistPath, BSON.serialize({ collections: data }));
    } catch {}
  }

  getCollection(db, coll) {
    const ns = `${db}.${coll}`;
    if (!this.collections.has(ns)) this.collections.set(ns, []);
    if (!this.indexes.has(ns)) {
      this.indexes.set(ns, [{ v: 2, key: { _id: 1 }, name: '_id_' }]);
    }
    return {
      ns,
      docs: this.collections.get(ns),
      idxList: this.indexes.get(ns)
    };
  }

  checkUniqueViolation(ns, candidate, excludeId = null) {
    const idxList = this.indexes.get(ns) || [];
    const docs = this.collections.get(ns) || [];
    for (const idx of idxList) {
      if (!idx.unique) continue;
      const keyFields = Object.keys(idx.key || {});
      for (const existing of docs) {
        if (excludeId && valuesEqual(existing._id, excludeId)) continue;
        const allMatch = keyFields.every((f) => {
          const val = getByPath(candidate, f);
          return val !== undefined && valuesEqual(getByPath(existing, f), val);
        });
        if (allMatch) {
          const err = new Error(`E11000 duplicate key error collection: ${ns} index: ${idx.name}`);
          err.code = 11000;
          return err;
        }
      }
    }
    return null;
  }

  handleCommand(cmd) {
    const db = cmd.$db || 'selfcare';

    if (cmd.hello || cmd.isMaster || cmd.ismaster) {
      return {
        ok: 1,
        ismaster: true,
        isWritablePrimary: true,
        helloOk: true,
        maxBsonObjectSize: 16777216,
        maxMessageSizeBytes: 48000000,
        maxWriteBatchSize: 100000,
        localTime: new Date(),
        minWireVersion: 0,
        maxWireVersion: 21,
        readOnly: false
      };
    }

    if (cmd.ping || cmd.endSessions || cmd.saslStart || cmd.saslContinue) {
      return { ok: 1 };
    }

    if (cmd.buildInfo || cmd.buildinfo) {
      return { ok: 1, version: '7.0.0', versionArray: [7, 0, 0, 0] };
    }

    if (typeof cmd.createIndexes === 'string') {
      const { idxList } = this.getCollection(db, cmd.createIndexes);
      const before = idxList.length;
      for (const spec of cmd.indexes || []) {
        if (!idxList.some((i) => i.name === spec.name)) {
          idxList.push(spec);
        }
      }
      return {
        ok: 1,
        createdCollectionAutomatically: true,
        numIndexesBefore: before,
        numIndexesAfter: idxList.length
      };
    }

    if (typeof cmd.listIndexes === 'string') {
      const { ns, idxList } = this.getCollection(db, cmd.listIndexes);
      return { ok: 1, cursor: { id: Long.fromNumber(0), ns, firstBatch: idxList } };
    }

    if (typeof cmd.insert === 'string') {
      const { ns, docs } = this.getCollection(db, cmd.insert);
      const inputDocs = cmd.documents || [];
      let inserted = 0;
      const writeErrors = [];
      inputDocs.forEach((rawDoc, idx) => {
        const doc = cloneDoc(rawDoc);
        if (doc._id === undefined) doc._id = new ObjectId();
        const dup = this.checkUniqueViolation(ns, doc);
        if (dup) {
          writeErrors.push({ index: idx, code: 11000, errmsg: dup.message });
        } else {
          docs.push(doc);
          inserted += 1;
        }
      });
      this.saveSnapshot();
      const res = { ok: 1, n: inserted };
      if (writeErrors.length) res.writeErrors = writeErrors;
      return res;
    }

    if (typeof cmd.find === 'string') {
      const { ns, docs } = this.getCollection(db, cmd.find);
      let matched = docs.filter((d) => matchesFilter(d, cmd.filter || {}));
      if (cmd.sort) matched = sortDocs(matched, cmd.sort);
      if (cmd.skip) matched = matched.slice(Number(cmd.skip));
      if (cmd.limit && Number(cmd.limit) > 0) matched = matched.slice(0, Number(cmd.limit));
      const projected = matched.map((d) => applyProjection(d, cmd.projection));
      const batchSize = Number(cmd.batchSize) || 101;
      const firstBatch = projected.slice(0, batchSize);
      const remainder = projected.slice(batchSize);
      let cursorId = Long.fromNumber(0);
      if (remainder.length > 0) {
        const idNum = this.nextCursorId++;
        cursorId = Long.fromNumber(idNum);
        this.cursors.set(String(idNum), { ns, docs: remainder });
      }
      return { ok: 1, cursor: { id: cursorId, ns, firstBatch } };
    }

    if (cmd.getMore) {
      const key = String(cmd.getMore);
      const cursor = this.cursors.get(key);
      if (!cursor) {
        return { ok: 1, cursor: { id: Long.fromNumber(0), ns: `${db}.${cmd.collection}`, nextBatch: [] } };
      }
      const batchSize = Number(cmd.batchSize) || 101;
      const nextBatch = cursor.docs.splice(0, batchSize);
      const idOut = cursor.docs.length > 0 ? cmd.getMore : Long.fromNumber(0);
      if (cursor.docs.length === 0) this.cursors.delete(key);
      return { ok: 1, cursor: { id: idOut, ns: cursor.ns, nextBatch } };
    }

    if (cmd.killCursors) {
      for (const cid of cmd.cursors || []) {
        this.cursors.delete(String(cid));
      }
      return { ok: 1, cursorsKilled: cmd.cursors || [] };
    }

    if (typeof cmd.findAndModify === 'string') {
      const { ns, docs } = this.getCollection(db, cmd.findAndModify);
      let candidates = docs
        .map((d, idx) => ({ doc: d, idx }))
        .filter((item) => matchesFilter(item.doc, cmd.query || {}));

      if (cmd.sort && candidates.length > 1) {
        const sorted = sortDocs(candidates.map((c) => c.doc), cmd.sort);
        const firstId = sorted[0]._id;
        candidates = candidates.filter((c) => valuesEqual(c.doc._id, firstId));
      }

      if (candidates.length === 0) {
        if (cmd.upsert && cmd.update) {
          const created = applyUpdate({}, cmd.update);
          if (created._id === undefined) created._id = new ObjectId();
          docs.push(created);
          this.saveSnapshot();
          return {
            ok: 1,
            value: cmd.new ? applyProjection(created, cmd.fields) : null,
            lastErrorObject: { updatedExisting: false, n: 1, upserted: created._id }
          };
        }
        return { ok: 1, value: null, lastErrorObject: { updatedExisting: false, n: 0 } };
      }

      const target = candidates[0];
      if (cmd.remove) {
        const [removed] = docs.splice(target.idx, 1);
        this.saveSnapshot();
        return {
          ok: 1,
          value: applyProjection(removed, cmd.fields),
          lastErrorObject: { n: 1 }
        };
      }

      const before = cloneDoc(target.doc);
      const updated = applyUpdate(target.doc, cmd.update);
      const dup = this.checkUniqueViolation(ns, updated, target.doc._id);
      if (dup) {
        return { ok: 0, code: 11000, errmsg: dup.message };
      }
      docs[target.idx] = updated;
      this.saveSnapshot();
      const outDoc = cmd.new ? updated : before;
      return {
        ok: 1,
        value: applyProjection(outDoc, cmd.fields),
        lastErrorObject: { updatedExisting: true, n: 1 }
      };
    }

    if (typeof cmd.update === 'string') {
      const { ns, docs } = this.getCollection(db, cmd.update);
      const updates = cmd.updates || [];
      let matchedTotal = 0;
      let modifiedTotal = 0;
      const upserted = [];
      const writeErrors = [];

      updates.forEach((u, idx) => {
        const matches = [];
        docs.forEach((d, pos) => {
          if (matchesFilter(d, u.q || {})) matches.push(pos);
        });
        const targets = u.multi ? matches : matches.slice(0, 1);

        if (targets.length === 0 && u.upsert) {
          const base = {};
          for (const [k, v] of Object.entries(u.q || {})) {
            if (!k.startsWith('$') && (typeof v !== 'object' || v instanceof ObjectId)) {
              setByPath(base, k, v);
            }
          }
          const created = applyUpdate(base, u.u);
          if (created._id === undefined) created._id = new ObjectId();
          const dup = this.checkUniqueViolation(ns, created);
          if (dup) {
            writeErrors.push({ index: idx, code: 11000, errmsg: dup.message });
          } else {
            docs.push(created);
            matchedTotal += 1;
            upserted.push({ index: idx, _id: created._id });
          }
          return;
        }

        for (const pos of targets) {
          matchedTotal += 1;
          const updated = applyUpdate(docs[pos], u.u);
          const dup = this.checkUniqueViolation(ns, updated, docs[pos]._id);
          if (dup) {
            writeErrors.push({ index: idx, code: 11000, errmsg: dup.message });
          } else {
            docs[pos] = updated;
            modifiedTotal += 1;
          }
        }
      });

      this.saveSnapshot();
      const res = { ok: 1, n: matchedTotal, nModified: modifiedTotal };
      if (upserted.length) res.upserted = upserted;
      if (writeErrors.length) res.writeErrors = writeErrors;
      return res;
    }

    if (typeof cmd.delete === 'string') {
      const { docs } = this.getCollection(db, cmd.delete);
      let deletedCount = 0;
      for (const delSpec of cmd.deletes || []) {
        const limit = delSpec.limit === 1 ? 1 : Infinity;
        let removedForSpec = 0;
        for (let i = docs.length - 1; i >= 0; i--) {
          if (removedForSpec >= limit) break;
          if (matchesFilter(docs[i], delSpec.q || {})) {
            docs.splice(i, 1);
            deletedCount += 1;
            removedForSpec += 1;
          }
        }
      }
      this.saveSnapshot();
      return { ok: 1, n: deletedCount };
    }

    if (typeof cmd.count === 'string') {
      const { docs } = this.getCollection(db, cmd.count);
      const n = docs.filter((d) => matchesFilter(d, cmd.query || {})).length;
      return { ok: 1, n };
    }

    if (typeof cmd.aggregate === 'string') {
      const { ns, docs } = this.getCollection(db, cmd.aggregate);
      let cur = [...docs];
      for (const stage of cmd.pipeline || []) {
        if (stage.$match) {
          cur = cur.filter((d) => matchesFilter(d, stage.$match));
        } else if (stage.$sort) {
          cur = sortDocs(cur, stage.$sort);
        } else if (stage.$skip) {
          cur = cur.slice(Number(stage.$skip));
        } else if (stage.$limit) {
          cur = cur.slice(0, Number(stage.$limit));
        } else if (stage.$count) {
          cur = [{ [stage.$count]: cur.length }];
        } else if (stage.$group) {
          const out = {};
          out._id = stage.$group._id === 1 ? 1 : null;
          for (const [k, expr] of Object.entries(stage.$group)) {
            if (k === '_id') continue;
            if (expr && expr.$sum === 1) {
              out[k] = cur.length;
            }
          }
          cur = [out];
        } else if (stage.$project) {
          cur = cur.map((d) => applyProjection(d, stage.$project));
        }
      }
      return { ok: 1, cursor: { id: Long.fromNumber(0), ns, firstBatch: cur } };
    }

    if (cmd.dropDatabase) {
      this.collections.clear();
      this.indexes.clear();
      this.saveSnapshot();
      return { ok: 1 };
    }

    return { ok: 1 };
  }

  parseWireMessage(buf) {
    const requestId = buf.readInt32LE(4);
    const opCode = buf.readInt32LE(12);

    if (opCode === 2004) {
      // OP_QUERY
      let pos = 20;
      while (pos < buf.length && buf[pos] !== 0) pos += 1;
      pos += 1; // null byte
      pos += 8; // numberToSkip + numberToReturn
      const docLen = buf.readInt32LE(pos);
      const queryDoc = BSON.deserialize(buf.subarray(pos, pos + docLen));
      return { requestId, opCode, cmd: queryDoc };
    }

    if (opCode === 2013) {
      // OP_MSG
      let pos = 20;
      let mainCmd = null;
      const sequences = {};

      while (pos < buf.length) {
        const kind = buf[pos++];
        if (kind === 0) {
          const docLen = buf.readInt32LE(pos);
          mainCmd = BSON.deserialize(buf.subarray(pos, pos + docLen));
          pos += docLen;
        } else if (kind === 1) {
          const secLen = buf.readInt32LE(pos);
          const secEnd = pos + secLen;
          pos += 4;
          const idStart = pos;
          while (pos < secEnd && buf[pos] !== 0) pos += 1;
          const identifier = buf.subarray(idStart, pos).toString('utf8');
          pos += 1;
          const items = [];
          while (pos < secEnd) {
            const itemLen = buf.readInt32LE(pos);
            items.push(BSON.deserialize(buf.subarray(pos, pos + itemLen)));
            pos += itemLen;
          }
          sequences[identifier] = items;
        } else {
          break;
        }
      }

      if (mainCmd) {
        Object.assign(mainCmd, sequences);
      }
      return { requestId, opCode, cmd: mainCmd || {} };
    }

    return { requestId, opCode, cmd: {} };
  }

  encodeWireReply(requestId, opCode, replyDoc) {
    const bsonReply = Buffer.from(BSON.serialize(replyDoc));
    const myReqId = this.nextRequestId++;

    if (opCode === 2004) {
      const header = Buffer.alloc(36);
      const totalLen = 36 + bsonReply.length;
      header.writeInt32LE(totalLen, 0);
      header.writeInt32LE(myReqId, 4);
      header.writeInt32LE(requestId, 8);
      header.writeInt32LE(1, 12); // OP_REPLY
      header.writeInt32LE(0, 16); // responseFlags
      header.writeBigInt64LE(0n, 20); // cursorID
      header.writeInt32LE(0, 28); // startingFrom
      header.writeInt32LE(1, 32); // numberReturned
      return Buffer.concat([header, bsonReply]);
    }

    // OP_MSG
    const header = Buffer.alloc(21);
    const totalLen = 21 + bsonReply.length;
    header.writeInt32LE(totalLen, 0);
    header.writeInt32LE(myReqId, 4);
    header.writeInt32LE(requestId, 8);
    header.writeInt32LE(2013, 12); // OP_MSG
    header.writeInt32LE(0, 16); // flagBits
    header[20] = 0; // section kind 0
    return Buffer.concat([header, bsonReply]);
  }

  async start() {
    if (this.server) return this.getUri();
    this.server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 4) {
          const msgLen = buffer.readInt32LE(0);
          if (buffer.length < msgLen) break;
          const packet = buffer.subarray(0, msgLen);
          buffer = buffer.subarray(msgLen);
          try {
            const { requestId, opCode, cmd } = this.parseWireMessage(packet);
            const replyDoc = this.handleCommand(cmd);
            socket.write(this.encodeWireReply(requestId, opCode, replyDoc));
          } catch (err) {
            socket.write(
              this.encodeWireReply(0, 2013, { ok: 0, errmsg: err.message })
            );
          }
        }
      });
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve();
      });
    });

    return this.getUri();
  }

  getUri(dbName = 'selfcare') {
    return `mongodb://127.0.0.1:${this.port}/${dbName}`;
  }

  async stop() {
    this.saveSnapshot();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
      this.port = 0;
    }
  }
}

module.exports = {
  LocalMongoWireServer
};
