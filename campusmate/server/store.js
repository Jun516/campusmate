#!/usr/bin/env node
"use strict";

/*
 * S6 单用户状态存储：优先 node:sqlite，缺失时回退到 JSON 文件。
 *
 * - 默认数据文件：campusmate/server/data/campusmate.sqlite3（server/data/ 已被 .gitignore 忽略）
 * - 每次覆盖前保留上一版：SQLite 用 state_versions 表，文件模式用 data/backups/*.json
 * - 最多保留最近 10 个版本，超出自动清理
 */

const fs = require("fs");
const path = require("path");

const BACKUP_KEEP = 10;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createSqliteStore(dir, sqlite) {
  const file = path.join(dir, "campusmate.sqlite3");
  const db = new sqlite.DatabaseSync(file);
  db.exec([
    "CREATE TABLE IF NOT EXISTS state (",
    "  id INTEGER PRIMARY KEY CHECK (id = 1),",
    "  updated_at TEXT NOT NULL,",
    "  bytes INTEGER NOT NULL,",
    "  payload TEXT NOT NULL",
    ");",
    "CREATE TABLE IF NOT EXISTS state_versions (",
    "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "  saved_at TEXT NOT NULL,",
    "  bytes INTEGER NOT NULL,",
    "  payload TEXT NOT NULL",
    ");"
  ].join("\n"));

  function read() {
    const row = db.prepare("SELECT updated_at, bytes, payload FROM state WHERE id = 1").get();
    if (!row) return null;
    try {
      return { state: JSON.parse(row.payload), updatedAt: row.updated_at, bytes: row.bytes, payload: row.payload };
    } catch (err) {
      return null;
    }
  }

  function write(state, text, savedAt) {
    const previous = read();
    if (previous) {
      db.prepare("INSERT INTO state_versions (saved_at, bytes, payload) VALUES (?, ?, ?)")
        .run(previous.updatedAt, previous.bytes, previous.payload);
    }
    db.prepare(
      "INSERT INTO state (id, updated_at, bytes, payload) VALUES (1, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, bytes = excluded.bytes, payload = excluded.payload"
    ).run(savedAt, Buffer.byteLength(text, "utf8"), text);

    db.exec(
      "DELETE FROM state_versions WHERE id NOT IN (SELECT id FROM state_versions ORDER BY id DESC LIMIT " +
      BACKUP_KEEP + ")"
    );
    return { bytes: Buffer.byteLength(text, "utf8") };
  }

  function versions() {
    return db.prepare("SELECT saved_at, bytes FROM state_versions ORDER BY id DESC").all().map((row) => ({
      savedAt: row.saved_at,
      bytes: row.bytes
    }));
  }

  return {
    mode: "sqlite",
    file: file,
    read: read,
    write: write,
    versions: versions,
    close: () => {
      try {
        db.close();
      } catch (err) {
        /* 已关闭时忽略 */
      }
    }
  };
}

function createFileStore(dir, backupDir) {
  const file = path.join(dir, "state.json");

  function backupFile() {
    if (!fs.existsSync(file)) return null;
    ensureDir(backupDir);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(backupDir, "state-" + stamp + ".json");
    fs.copyFileSync(file, target);
    const kept = fs.readdirSync(backupDir)
      .filter((name) => /^state-.*\.json$/.test(name))
      .sort();
    while (kept.length > BACKUP_KEEP) {
      const oldest = kept.shift();
      try {
        fs.rmSync(path.join(backupDir, oldest), { force: true });
      } catch (err) {
        /* 清理失败不阻断写入 */
      }
    }
    return target;
  }

  function read() {
    if (!fs.existsSync(file)) return null;
    const payload = fs.readFileSync(file, "utf8");
    try {
      const parsed = JSON.parse(payload);
      return {
        state: parsed.state,
        updatedAt: parsed.updatedAt,
        bytes: Buffer.byteLength(payload, "utf8"),
        payload: payload
      };
    } catch (err) {
      return null;
    }
  }

  function write(state, text, savedAt) {
    backupFile();
    const payload = JSON.stringify({ updatedAt: savedAt, state: JSON.parse(text) });
    fs.writeFileSync(file, payload, "utf8");
    return { bytes: Buffer.byteLength(payload, "utf8") };
  }

  function versions() {
    if (!fs.existsSync(backupDir)) return [];
    return fs.readdirSync(backupDir)
      .filter((name) => /^state-.*\.json$/.test(name))
      .sort()
      .reverse()
      .slice(0, BACKUP_KEEP)
      .map((name) => {
        const stat = fs.statSync(path.join(backupDir, name));
        return { savedAt: name.replace(/^state-/, "").replace(/\.json$/, ""), bytes: stat.size };
      });
  }

  return {
    mode: "file",
    file: file,
    read: read,
    write: write,
    versions: versions,
    close: () => {}
  };
}

function createStore(cfg) {
  const dir = ensureDir(cfg.dataDir);
  const backupDir = ensureDir(path.join(dir, "backups"));

  let sqlite = null;
  try {
    sqlite = require("node:sqlite");
  } catch (err) {
    sqlite = null;
  }

  if (sqlite && typeof sqlite.DatabaseSync === "function") {
    try {
      return createSqliteStore(dir, sqlite);
    } catch (err) {
      return createFileStore(dir, backupDir);
    }
  }
  return createFileStore(dir, backupDir);
}

module.exports = { createStore: createStore, BACKUP_KEEP: BACKUP_KEEP };
