#!/usr/bin/env node
// Обновляет docs/specs/project-index.json по фактическому состоянию репозитория.
//
// Пересобирает system_folders, root_files, tree и last_updated. Поля hard_rules,
// routing, name и description не трогает. Список modules обновляется отдельным
// правилом: новый подкаталог внутри уже известного родителя (backend, frontend/src,
// docs, .cursor, .claude и т.п.) добавляется записью с пустым role, исчезнувший
// удаляется, а заполненный role никогда не переписывается.
//
// Запуск из корня репозитория:
//   node update-project-index.js

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.join(ROOT, 'docs', 'specs', 'project-index.json');

// каталоги, которые всегда пропускаются при обходе: зависимости, сборка,
// виртуальное окружение, кэши
const IGNORE_DIR_NAMES = new Set([
  'node_modules',
  'build', 'dist',
  'venv', '.venv', 'env',
  '__pycache__', '.cache', '.pytest_cache', '.mypy_cache',
  '.nyc_output', '.turbo', '.next', '.parcel-cache',
  'coverage',
]);

const toPosix = (p) => p.split(path.sep).join('/');

function listSubdirs(absDir) {
  return fs.readdirSync(absDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function isDir(relPath) {
  const full = path.join(ROOT, relPath);
  return fs.existsSync(full) && fs.statSync(full).isDirectory();
}

// немедленные подкаталоги relParent (posix-пути относительно ROOT)
function iterDirs(relParent) {
  const abs = path.join(ROOT, relParent);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return [];
  return listSubdirs(abs).map((name) => toPosix(path.join(relParent, name)));
}

// рекурсивный обход: строит tree (только каталоги) и собирает системные
// каталоги (совпадающие с IGNORE_DIR_NAMES), внутрь которых обход не идёт
function buildTreeAndFindSystemDirs(relBase = '') {
  const tree = {};
  const foundSystem = new Set();
  const abs = relBase ? path.join(ROOT, relBase) : ROOT;
  for (const name of listSubdirs(abs)) {
    if (name === '.git') continue;
    const rel = toPosix(relBase ? path.join(relBase, name) : name);
    if (IGNORE_DIR_NAMES.has(name)) {
      foundSystem.add(rel);
      continue;
    }
    const [subtree, subSystem] = buildTreeAndFindSystemDirs(rel);
    tree[name] = subtree;
    for (const s of subSystem) foundSystem.add(s);
  }
  return [tree, foundSystem];
}

// сохраняет порядок старых ключей, убирая исчезнувшие; новые дописывает
// отсортированными в конец с пустым описанием
function mergeOrderedMap(oldMap, stillValid, newPaths) {
  const merged = {};
  for (const [p, desc] of Object.entries(oldMap)) {
    if (stillValid(p)) merged[p] = desc;
  }
  const removed = Object.keys(oldMap).length - Object.keys(merged).length;
  const added = [...newPaths].filter((p) => !(p in merged)).sort();
  for (const p of added) merged[p] = '';
  return [merged, added.length, removed];
}

function updateRootFiles(oldRootFiles) {
  const onDisk = new Set(
    fs.readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
  );
  return mergeOrderedMap(oldRootFiles, (p) => onDisk.has(p), onDisk);
}

function updateSystemFolders(oldSystemFolders, discovered) {
  const stillValid = (p) => isDir(p);
  return mergeOrderedMap(oldSystemFolders, stillValid, discovered);
}

function updateModules(oldModules) {
  const oldByPath = new Map(oldModules.map((m) => [m.path, m.role || '']));
  const parents = new Set();
  const standalone = new Set();
  for (const p of oldByPath.keys()) {
    const idx = p.lastIndexOf('/');
    if (idx === -1) standalone.add(p);
    else parents.add(p.slice(0, idx));
  }

  const currentChildrenByParent = new Map();
  for (const parent of parents) {
    currentChildrenByParent.set(parent, new Set(iterDirs(parent)));
  }

  const keptOrder = [];
  let removed = 0;
  for (const m of oldModules) {
    const idx = m.path.lastIndexOf('/');
    let stillExists;
    if (idx === -1) {
      stillExists = isDir(m.path);
    } else {
      const parent = m.path.slice(0, idx);
      stillExists = (currentChildrenByParent.get(parent) || new Set()).has(m.path);
    }
    if (stillExists) keptOrder.push(m.path);
    else removed += 1;
  }

  const addedByParent = [];
  for (const parent of [...parents].sort()) {
    const existingChildren = new Set(
      [...oldByPath.keys()].filter((p) => p.slice(0, p.lastIndexOf('/')) === parent)
    );
    const currentChildren = currentChildrenByParent.get(parent);
    const newChildren = [...currentChildren].filter((p) => !existingChildren.has(p)).sort();
    addedByParent.push(...newChildren);
  }

  const finalOrder = [...keptOrder, ...addedByParent];
  const modules = finalOrder.map((p) => ({ path: p, role: oldByPath.get(p) || '' }));
  return [modules, addedByParent.length, removed];
}

function mapsEqual(a, b) {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => b[k] === a[k]);
}

function modulesEqual(a, b) {
  if (a.length !== b.length) return false;
  return a.every((m, i) => m.path === b[i].path && m.role === b[i].role);
}

// глубокое сравнение объектов без учёта порядка ключей (tree не хранит
// содержательный порядок, только структуру каталогов)
function treesEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && treesEqual(a[k], b[k]));
}

// сериализация, повторяющая ручной стиль файла: массивы "плоских" объектов
// (без вложенных объектов/массивов) печатаются по одному объекту на строку
// в компактном виде { "k": "v" }, всё остальное — обычным multi-line JSON
function isFlatObject(x) {
  return (
    x !== null &&
    typeof x === 'object' &&
    !Array.isArray(x) &&
    Object.values(x).every((v) => v === null || typeof v !== 'object')
  );
}

function stringifyFlatObject(obj) {
  const parts = Object.entries(obj).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `{ ${parts.join(', ')} }`;
}

function stringifyValue(value, indent) {
  const pad = '  '.repeat(indent);
  const padIn = '  '.repeat(indent + 1);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) =>
      padIn + (isFlatObject(item) ? stringifyFlatObject(item) : stringifyValue(item, indent + 1))
    );
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return '{}';
    const items = keys.map((k) => `${padIn}${JSON.stringify(k)}: ${stringifyValue(value[k], indent + 1)}`);
    return `{\n${items.join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(value);
}

function main() {
  const data = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));

  const oldRootFiles = data.root_files || {};
  const oldSystemFolders = data.system_folders || {};
  const oldModules = data.modules || [];
  const oldTree = data.tree || {};

  const [tree, discoveredSystem] = buildTreeAndFindSystemDirs();
  const [systemFolders, sfAdded, sfRemoved] = updateSystemFolders(oldSystemFolders, discoveredSystem);
  const [rootFiles, rfAdded, rfRemoved] = updateRootFiles(oldRootFiles);
  const [modules, modAdded, modRemoved] = updateModules(oldModules);

  const treeChanged = !treesEqual(tree, oldTree);
  const nothingChanged =
    !treeChanged &&
    mapsEqual(systemFolders, oldSystemFolders) &&
    mapsEqual(rootFiles, oldRootFiles) &&
    modulesEqual(modules, oldModules);

  if (nothingChanged) {
    console.log('project-index.json: изменений нет, файл не обновлён');
    return;
  }

  data.system_folders = systemFolders;
  data.root_files = rootFiles;
  data.modules = modules;
  data.tree = tree;
  data.last_updated = new Date().toISOString().slice(0, 10);

  fs.writeFileSync(INDEX_PATH, stringifyValue(data, 0) + '\n', 'utf8');

  console.log(
    `project-index.json обновлён: modules +${modAdded}/-${modRemoved}, ` +
    `system_folders +${sfAdded}/-${sfRemoved}, root_files +${rfAdded}/-${rfRemoved}, ` +
    `tree ${treeChanged ? 'изменено' : 'без изменений'}`
  );
}

main();
