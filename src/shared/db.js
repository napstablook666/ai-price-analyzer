import * as rust from "./rust-shim.js";

const DB_NAME = "ai-relay-price-comparison";
const DB_VERSION = 1;

const MAX_IMPORTED_RECORD_BYTES = 2 * 1024 * 1024;
let comparisonRevision = 0;

export function getComparisonRevision() {
  return comparisonRevision;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isValidSnapshot(snapshot) {
  if (!isPlainObject(snapshot) || typeof snapshot.id !== "string" || typeof snapshot.stationId !== "string") return false;
  if (!Number.isFinite(Number(snapshot.collectedAt)) || !isPlainObject(snapshot.normalized) || !Array.isArray(snapshot.normalized.data) || !snapshot.normalized.data.every(isPlainObject)) return false;
  try { return JSON.stringify(snapshot).length <= MAX_IMPORTED_RECORD_BYTES; } catch { return false; }
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function compareSnapshotIds(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortSnapshots(rows) {
  return rows.sort((left, right) => Number(right.collectedAt) - Number(left.collectedAt) || compareSnapshotIds(left.id, right.id));
}

function latestSnapshotsFromRows(rows, stationIds, isUsable) {
  const latest = new Map();
  for (const snapshot of rows) {
    if (!stationIds.has(snapshot.stationId) || !isValidSnapshot(snapshot) || !isUsable(snapshot)) continue;
    const previous = latest.get(snapshot.stationId);
    const collectedAt = Number(snapshot.collectedAt);
    if (!previous || collectedAt > Number(previous.collectedAt) || (collectedAt === Number(previous.collectedAt) && compareSnapshotIds(snapshot.id, previous.id) < 0)) latest.set(snapshot.stationId, snapshot);
  }
  return sortSnapshots([...latest.values()]);
}

function pruneSnapshots(index, query, shouldDelete) {
  return new Promise((resolve, reject) => {
    const request = index.openCursor(query);
    request.onerror = () => reject(request.error || new Error("Unable to prune snapshots"));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      if (shouldDelete(cursor.value)) cursor.delete();
      cursor.continue();
    };
  });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("stations")) db.createObjectStore("stations", { keyPath: "id" });
      if (!db.objectStoreNames.contains("snapshots")) {
        const store = db.createObjectStore("snapshots", { keyPath: "id" });
        store.createIndex("stationId", "stationId");
        store.createIndex("collectedAt", "collectedAt");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Unable to open IndexedDB"));
  });
}

async function withStores(storeNames, mode, callback) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let result;
    let transaction;
    try {
      transaction = db.transaction(storeNames, mode);
      result = callback(transaction);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => { db.close(); resolve(result); };
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error("IndexedDB transaction failed")); };
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error("IndexedDB transaction aborted")); };
  });
}

function withStore(storeName, mode, callback) {
  return withStores(storeName, mode, transaction => callback(transaction.objectStore(storeName)));
}

export async function getValue(key, fallback = null) {
  const value = await withStore("kv", "readonly", store => requestToPromise(store.get(key)));
  return value === undefined ? fallback : value;
}

export async function setValue(key, value) {
  const result = await withStore("kv", "readwrite", store => requestToPromise(store.put(value, key)));
  if (key === "settings" || key === "references") comparisonRevision++;
  return result;
}

export async function getStations() {
  const stations = await withStore("stations", "readonly", store => requestToPromise(store.getAll()));
  return stations.map(redactStation);
}

export async function putStations(stations) {
  comparisonRevision++;
  try {
    const current = await getStations();
    const wanted = new Set(stations.map(station => station.id));
    for (const station of current) if (!wanted.has(station.id)) {
      await withStores(["stations", "kv"], "readwrite", transaction => Promise.all([
        requestToPromise(transaction.objectStore("stations").delete(station.id)),
        requestToPromise(transaction.objectStore("kv").delete(`recharge-offer:${station.id}`))
      ]));
    }
    for (const station of stations) await withStore("stations", "readwrite", store => requestToPromise(store.put(redactStation(station))));
  } finally {
    comparisonRevision++;
  }
}

export async function getSnapshots({ stationId, limit = 50 } = {}) {
  const rows = await withStore("snapshots", "readonly", store => requestToPromise(stationId ? store.index("stationId").getAll(stationId) : store.getAll()));
  return sortSnapshots(rows.filter(row => isValidSnapshot(row) && (!stationId || row.stationId === stationId))).slice(0, limit);
}

export async function getLatestSnapshots(stationIds, isUsable = () => true) {
  const targets = new Set(stationIds);
  if (!targets.size) return [];
  return withStore("snapshots", "readonly", store => new Promise((resolve, reject) => {
    const request = store.index("collectedAt").openCursor(null, "prev");
    const latest = new Map();
    request.onerror = () => reject(request.error || new Error("Unable to read latest snapshots"));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(sortSnapshots([...latest.values()]));
      const snapshot = cursor.value;
      if (typeof snapshot?.collectedAt !== "number") {
        const fallback = store.getAll();
        fallback.onerror = () => reject(fallback.error || new Error("Unable to read snapshots"));
        fallback.onsuccess = () => {
          try { resolve(latestSnapshotsFromRows(fallback.result, targets, isUsable)); }
          catch (error) { reject(error); }
        };
        return;
      }
      if (latest.size === targets.size) {
        let oldestLatest = Infinity;
        for (const item of latest.values()) oldestLatest = Math.min(oldestLatest, Number(item.collectedAt));
        if (snapshot.collectedAt < oldestLatest) return resolve(sortSnapshots([...latest.values()]));
      }
      if (targets.has(snapshot.stationId)) {
        const previous = latest.get(snapshot.stationId);
        const collectedAt = Number(snapshot.collectedAt);
        if ((!previous || collectedAt >= Number(previous.collectedAt)) && isValidSnapshot(snapshot) && isUsable(snapshot) && (!previous || collectedAt > Number(previous.collectedAt) || compareSnapshotIds(snapshot.id, previous.id) < 0)) latest.set(snapshot.stationId, snapshot);
      }
      cursor.continue();
    };
  }));
}

export function putSnapshot(snapshot) {
  if (!isValidSnapshot(snapshot)) throw new Error("快照格式不正确");
  const offer = snapshot.rechargeOffer;
  return withStores(offer ? ["snapshots", "kv"] : "snapshots", "readwrite", transaction => {
    const store = transaction.objectStore("snapshots");
    const save = requestToPromise(store.put(snapshot)).then(() => {
      comparisonRevision++;
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      return Promise.all([
        pruneSnapshots(store.index("collectedAt"), IDBKeyRange.upperBound(cutoff), value => Number(value.collectedAt) < cutoff),
        pruneSnapshots(store.index("collectedAt"), IDBKeyRange.lowerBound(""), value => Number.isFinite(Number(value.collectedAt)) && Number(value.collectedAt) < cutoff)
      ]);
    });
    if (!offer) return save;
    const evidence = transaction.objectStore("kv");
    const key = `recharge-offer:${snapshot.stationId}`;
    const update = requestToPromise(evidence.get(key)).then(previous => {
      const lastAttempt = !previous?.lastAttempt || offer.checkedAt >= previous.lastAttempt.checkedAt ? offer : previous.lastAttempt;
      const lastSuccess = offer.status === "ok" && (!previous?.lastSuccess || offer.checkedAt >= previous.lastSuccess.checkedAt)
        ? offer : previous?.lastSuccess || null;
      return requestToPromise(evidence.put({ lastAttempt, lastSuccess }, key));
    });
    return Promise.all([save, update]);
  });
}

export function getStationRechargeOffers(stationIds) {
  const ids = [...new Set(stationIds)];
  if (!ids.length) return Promise.resolve({});
  return withStore("kv", "readonly", store => Promise.all(ids.map(async id => [id, await requestToPromise(store.get(`recharge-offer:${id}`)) || null]))
    .then(entries => Object.fromEntries(entries)));
}


export function redactStation(station = {}) {
  return rust.redactStation(station);
}

