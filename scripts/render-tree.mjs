#!/usr/bin/env node
/**
 * render-tree.mjs
 * Deterministic, zero-dependency generator for tree/visual-tree.md and
 * offline interactive tree/visual-tree.html (pure SVG + photo gallery + lightbox).
 * Reads people/*.md and tree/family.ged.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveSafePath(...segments) {
  const target = path.resolve(ROOT_DIR, ...segments);
  const rel = path.relative(ROOT_DIR, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Security error: path escapes workspace root: ${target}`);
  }
  return target;
}

function readTextNormalized(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function stripQuotes(val) {
  const s = val.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseList(val) {
  const s = val.trim();
  if (!s || s === '[]') return [];
  if (s.startsWith('[') && s.endsWith(']')) {
    return s
      .slice(1, -1)
      .split(',')
      .map((item) => stripQuotes(item.trim()))
      .filter(Boolean);
  }
  return [stripQuotes(s)];
}

function parseDossier(filePath) {
  const content = readTextNormalized(filePath);
  const match = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    throw new Error(`Missing frontmatter in ${path.basename(filePath)}`);
  }
  const data = { photos: [] };
  let currentListKey = null;

  for (const line of match[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (currentListKey && /^\s+-\s+/.test(line)) {
      const itemVal = stripQuotes(line.replace(/^\s+-\s+/, '').trim());
      if (itemVal) data[currentListKey].push(itemVal);
      continue;
    }
    currentListKey = null;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();

    if (key === 'spouse_ids' || key === 'children_ids' || key === 'photos') {
      if (rawVal === '') {
        data[key] = [];
        currentListKey = key;
      } else {
        data[key] = parseList(rawVal);
      }
    } else if (rawVal === '') {
      data[key] = '';
    } else {
      data[key] = stripQuotes(rawVal);
    }
  }

  const gpsRows = [];
  for (const line of match[2].split('\n')) {
    const t = line.trim();
    if (!t.startsWith('|') || !t.endsWith('|')) continue;
    const cells = t.slice(1, -1).split('|').map((c) => c.trim());
    if (cells.length < 4) continue;
    if (cells[0] === 'Факт' || cells[0].startsWith(':---') || cells[0].startsWith('---')) continue;
    gpsRows.push({
      fact: cells[0],
      value: cells[1],
      status: cells[2],
      source: cells[3],
      note: cells[4] ?? '',
    });
  }

  return { fileName: path.basename(filePath), data, gpsRows };
}

function parseGedcomFamilies(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const lines = readTextNormalized(filePath).split('\n').filter((l) => l.trim().length > 0);
  const families = [];
  let currentFam = null;
  let inMarr = false;

  for (const raw of lines) {
    const m = raw.match(/^(\d+)\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?:\s+(.*))?$/);
    if (!m) continue;
    const level = Number(m[1]);
    const xref = m[2] ? m[2].replace(/@/g, '') : null;
    const tag = m[3];
    const value = (m[4] ?? '').trim();

    if (level === 0) {
      inMarr = false;
      if (tag === 'FAM' && xref) {
        currentFam = { id: xref, husb: null, wife: null, children: [], marriageDate: '' };
        families.push(currentFam);
      } else {
        currentFam = null;
      }
      continue;
    }

    if (!currentFam) continue;
    if (level === 1) {
      inMarr = tag === 'MARR';
      if (tag === 'HUSB') currentFam.husb = value.replace(/@/g, '');
      else if (tag === 'WIFE') currentFam.wife = value.replace(/@/g, '');
      else if (tag === 'CHIL') currentFam.children.push(value.replace(/@/g, ''));
    } else if (level === 2 && inMarr && tag === 'DATE') {
      currentFam.marriageDate = value;
    }
  }
  return families;
}

function sanitizeMermaidLabel(str) {
  return String(str)
    .replace(/"/g, "'")
    .replace(/[<>]/g, '')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function encodeRelativeHref(relPath) {
  return '../' + String(relPath).split('/').map(encodeURIComponent).join('/');
}

function truncateText(str, maxLen) {
  const s = String(str ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

function formatDateShort(dateStr) {
  if (!dateStr) return '?';
  if (dateStr.includes('..')) {
    const [a, b] = dateStr.split('..');
    return `${a.slice(0, 4)}–${b.slice(0, 4)}`;
  }
  const iso = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  return dateStr;
}

function formatGedcomMarriageDateOnly(gedDate) {
  if (!gedDate) return '';
  const months = {
    JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
    JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
  };
  const m = gedDate.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i);
  if (m) {
    const day = m[1].padStart(2, '0');
    const mon = months[m[2].toUpperCase()] || m[2];
    return `${day}.${mon}.${m[3]}`;
  }
  return gedDate;
}

function formatGedcomMarriageShort(gedDate) {
  const formatted = formatGedcomMarriageDateOnly(gedDate);
  return formatted ? `брак ${formatted}` : 'брак';
}

function buildPersonFullName(d) {
  const maiden = d.maiden_surname && d.maiden_surname !== d.surname ? ` (урожд. ${d.maiden_surname})` : '';
  const core = [d.given_name, d.patronymic, d.surname]
    .filter((x) => x && x.trim().length > 0)
    .join(' ')
    .replace(/\s+/g, ' ');
  return `${core}${maiden}`;
}

function buildPersonDatesText(d) {
  const birth = d.birth_date ? formatDateShort(d.birth_date) : '';
  const death = d.death_date ? formatDateShort(d.death_date) : '';
  if (birth && death) return `${birth} — ${death}`;
  if (birth) return `р. ${birth}`;
  if (death) return `ум. ${death}`;
  return '';
}

function buildPersonLabel(d) {
  const prefix = d.sosa ? `#${d.sosa} ` : 'Коллат. ';
  const fullName = buildPersonFullName(d);
  const dates = buildPersonDatesText(d);
  const parts = [sanitizeMermaidLabel(`${prefix}${fullName}`)];
  if (dates) parts.push(sanitizeMermaidLabel(dates));
  return parts.join(' • ');
}

function statusToClass(status) {
  switch (status) {
    case 'VERIFIED':
      return 'verified';
    case 'HYPOTHESIS':
      return 'hypothesis';
    case 'REJECTED':
      return 'rejected';
    case 'FAMILY_LORE':
    default:
      return 'lore';
  }
}

function statusTheme(status) {
  switch (status) {
    case 'VERIFIED':
      return { fill: '#d4edda', stroke: '#2e7d32', text: '#1b5e20', badgeBg: '#2e7d32', badgeText: '#ffffff', dashed: false, label: 'VERIFIED' };
    case 'HYPOTHESIS':
      return { fill: '#eef2ff', stroke: '#3949ab', text: '#1a237e', badgeBg: '#3949ab', badgeText: '#ffffff', dashed: true, label: 'HYPOTHESIS' };
    case 'REJECTED':
      return { fill: '#f8d7da', stroke: '#b71c1c', text: '#7f1d1d', badgeBg: '#b71c1c', badgeText: '#ffffff', dashed: false, label: 'REJECTED' };
    case 'FAMILY_LORE':
    default:
      return { fill: '#fff8e1', stroke: '#b26a00', text: '#5d3a00', badgeBg: '#b26a00', badgeText: '#ffffff', dashed: false, label: 'FAMILY_LORE' };
  }
}

function renderMarkdownTree(dossiers, byId, families) {
  const outputPath = resolveSafePath('tree', 'visual-tree.md');

  const sortedForTable = [...dossiers].sort((a, b) => {
    const sa = a.data.sosa ? Number(a.data.sosa) : 999999;
    const sb = b.data.sosa ? Number(b.data.sosa) : 999999;
    if (sa !== sb) return sa - sb;
    return a.data.id.localeCompare(b.data.id);
  });

  const graphRank = (dos) => {
    if (dos.data.sosa) return Number(dos.data.sosa);
    const parentId = dos.data.father_id || dos.data.mother_id;
    const parentSosa = parentId && byId.get(parentId)?.data.sosa ? Number(byId.get(parentId).data.sosa) : 28;
    return parentSosa / 2 + 0.5;
  };

  const sortedForGraph = [...dossiers].sort((a, b) => {
    const sa = graphRank(a);
    const sb = graphRank(b);
    if (sa !== sb) return sb - sa;
    return a.data.id.localeCompare(b.data.id);
  });

  const buckets = { verified: [], lore: [], hypothesis: [], rejected: [] };
  const famNodeIds = [];
  const lines = [];

  lines.push('# Визуальная схема родословного древа (`visual-tree.md`)');
  lines.push('');
  lines.push('> Автоматически сгенерировано скриптом `node scripts/render-tree.mjs` из `people/*.md` и `tree/family.ged`.');
  lines.push('> **Интерактивная схема в браузере (офлайн, с фотографиями):** откройте [visual-tree.html](./visual-tree.html) — работает без расширений и без интернета.');
  lines.push('');
  lines.push('## Легенда статусов (GPS)');
  lines.push('- 🟩 **VERIFIED** (зелёный) — подтверждено первичным документом из `evidence/sources/`');
  lines.push('- 🟨 **FAMILY_LORE** (жёлтый) — семейные записи / устные предания (требует документального подтверждения)');
  lines.push('- 🟦 **HYPOTHESIS** (синий пунктир) — логическая реконструкция / расчётная дата / восстановление по отчеству');
  lines.push('- 🟥 **REJECTED** (красный) — опровергнутая версия / отклонённый однофамилец');
  lines.push('');
  lines.push('## Схема поколений (VI → I)');
  lines.push('');
  lines.push('```mermaid');
  lines.push('flowchart LR');
  lines.push('  classDef verified fill:#d4edda,stroke:#2e7d32,color:#1b5e20,stroke-width:2px');
  lines.push('  classDef lore fill:#fff3cd,stroke:#b26a00,color:#5d3a00,stroke-width:2px');
  lines.push('  classDef hypothesis fill:#e8eaf6,stroke:#3949ab,color:#1a237e,stroke-width:2px,stroke-dasharray: 5 5');
  lines.push('  classDef rejected fill:#f8d7da,stroke:#b71c1c,color:#7f1d1d,stroke-width:2px');
  lines.push('  classDef fam fill:#f3f4f6,stroke:#6b7280,color:#374151,stroke-width:1px');
  lines.push('');

  for (const dossier of sortedForGraph) {
    const d = dossier.data;
    const label = buildPersonLabel(d);
    lines.push(`  ${d.id}["${label}"]`);
    buckets[statusToClass(d.status)].push(d.id);
  }
  lines.push('');

  for (const fam of families) {
    const famLabel = sanitizeMermaidLabel(formatGedcomMarriageShort(fam.marriageDate));
    lines.push(`  ${fam.id}(("${famLabel}"))`);
    famNodeIds.push(fam.id);
    if (fam.husb && byId.has(fam.husb)) {
      lines.push(`  ${fam.husb} --> ${fam.id}`);
    }
    if (fam.wife && byId.has(fam.wife)) {
      lines.push(`  ${fam.wife} --> ${fam.id}`);
    }
    for (const ch of fam.children) {
      if (byId.has(ch)) {
        const chData = byId.get(ch).data;
        const arrow = chData.status === 'HYPOTHESIS' ? '-.->' : '-->';
        lines.push(`  ${fam.id} ${arrow} ${ch}`);
      }
    }
  }

  lines.push('');
  if (buckets.verified.length) lines.push(`  class ${buckets.verified.join(',')} verified`);
  if (buckets.lore.length) lines.push(`  class ${buckets.lore.join(',')} lore`);
  if (buckets.hypothesis.length) lines.push(`  class ${buckets.hypothesis.join(',')} hypothesis`);
  if (buckets.rejected.length) lines.push(`  class ${buckets.rejected.join(',')} rejected`);
  if (famNodeIds.length) lines.push(`  class ${famNodeIds.join(',')} fam`);
  lines.push('```');
  lines.push('');
  lines.push('## Сводный реестр персон');
  lines.push('');
  lines.push('| Соса | ID | Поколение | ФИО | Даты | Фото | Статус | Досье |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |');

  for (const dossier of sortedForTable) {
    const d = dossier.data;
    const sosaLabel = d.sosa ? `#${d.sosa}` : '—';
    const maiden = d.maiden_surname && d.maiden_surname !== d.surname ? ` (урожд. ${d.maiden_surname})` : '';
    const nameStr = [d.surname, d.given_name, d.patronymic].filter(Boolean).join(' ') + maiden;
    const birth = d.birth_date ? formatDateShort(d.birth_date) : '—';
    const death = d.death_date ? formatDateShort(d.death_date) : '—';
    const dateRange = birth === '—' && death === '—' ? '—' : `${birth} / ${death}`;
    const photoCount = d.photos?.length ? String(d.photos.length) : '—';
    lines.push(
      `| ${sosaLabel} | \`${d.id}\` | ${d.generation} | ${nameStr} | ${dateRange} | ${photoCount} | \`${d.status}\` | [${dossier.fileName}](../people/${dossier.fileName}) |`
    );
  }
  lines.push('');

  fs.writeFileSync(outputPath, lines.join('\n'), 'utf8');
}

function computePedigreeLayout(dossiers, byId, families) {
  const NODE_W = 252;
  const NODE_H = 74;
  const GAP_Y = 18;
  const STEP_Y = NODE_H + GAP_Y;
  const COL_GAP = 112;
  const PAD_X = 32;
  const PAD_TOP = 64;
  const PAD_BOTTOM = 40;
  const BRANCH_GAP = 36;

  const nodes = new Map();
  const sosaColSlot = (sosaNum) => {
    const col = Math.floor(Math.log2(sosaNum));
    const base = Math.pow(2, col);
    return { col, slot: (sosaNum - base) / base };
  };

  for (const dossier of dossiers) {
    const d = dossier.data;
    if (d.sosa) {
      const sosaNum = Number(d.sosa);
      const { col, slot } = sosaColSlot(sosaNum);
      nodes.set(d.id, {
        id: d.id,
        dossier,
        col,
        slot,
        sosaNum,
        isCollateral: false,
        x: PAD_X + col * (NODE_W + COL_GAP),
        y: 0,
      });
    }
  }

  const collateralsByDirect = new Map();
  const directSibNodeIds = new Set();
  const collaterals = dossiers.filter((dos) => !dos.data.sosa);
  const romanToColMap = { I: 0, II: 1, III: 2, IV: 3, V: 4, VI: 5, VII: 6, VIII: 7, IX: 8, X: 9, XI: 10, XII: 11 };

  let pending = collaterals.map((dossier, idx) => ({ dossier, idx }));
  let progress = true;
  while (pending.length > 0 && progress) {
    progress = false;
    const stillPending = [];
    for (const item of pending) {
      const { dossier, idx } = item;
      const d = dossier.data;
      const parentIds = [d.father_id, d.mother_id].filter(Boolean);
      let directSib = null;
      for (const pid of parentIds) {
        if (byId.has(pid)) {
          const siblings = byId.get(pid).data.children_ids || [];
          const found = siblings.map((sid) => nodes.get(sid)).find((sn) => sn && !sn.isCollateral);
          if (found) {
            directSib = found;
            break;
          }
        }
      }

      const parentNode = parentIds.map((pid) => nodes.get(pid)).find(Boolean) || null;
      const spouseNode = (d.spouse_ids || []).map((sid) => nodes.get(sid)).find(Boolean) || null;
      const childNode = (d.children_ids || []).map((cid) => nodes.get(cid)).find(Boolean) || null;

      if (!directSib && !parentNode && !spouseNode && !childNode) {
        stillPending.push(item);
        continue;
      }

      const col = directSib
        ? directSib.col
        : parentNode
          ? Math.max(0, parentNode.col - 1)
          : spouseNode
            ? spouseNode.col
            : childNode.col + 1;
      const baseSlot = directSib
        ? directSib.slot
        : parentNode
          ? parentNode.slot
          : spouseNode
            ? spouseNode.slot
            : childNode.slot;

      const colNode = {
        id: d.id,
        dossier,
        col,
        slot: baseSlot + 0.001 * (idx + 1),
        sosaNum: null,
        isCollateral: true,
        x: PAD_X + col * (NODE_W + COL_GAP),
        y: 0,
      };
      nodes.set(d.id, colNode);
      progress = true;

      if (directSib) {
        if (!collateralsByDirect.has(directSib.id)) collateralsByDirect.set(directSib.id, []);
        collateralsByDirect.get(directSib.id).push(colNode);
        directSibNodeIds.add(colNode.id);
      }
    }
    pending = stillPending;
  }

  for (const { dossier, idx } of pending) {
    const d = dossier.data;
    const genRoman = ((d.generation || '').split(/\s+/)[0] || '').toUpperCase();
    const col = romanToColMap[genRoman] ?? 3;
    nodes.set(d.id, {
      id: d.id,
      dossier,
      col,
      slot: 0.75 + 0.001 * (idx + 1),
      sosaNum: null,
      isCollateral: true,
      x: PAD_X + col * (NODE_W + COL_GAP),
      y: 0,
    });
  }

  const getCollateralSpouses = (colNode) =>
    (colNode.dossier.data.spouse_ids || [])
      .map((sid) => nodes.get(sid))
      .filter((sn) => sn && sn.isCollateral && sn.col === colNode.col && !directSibNodeIds.has(sn.id));

  const getCollateralChildren = (colNode, spouses) => {
    const seen = new Set();
    const out = [];
    for (const parentN of [colNode, ...spouses]) {
      for (const cid of parentN.dossier.data.children_ids || []) {
        if (seen.has(cid)) continue;
        seen.add(cid);
        const cn = nodes.get(cid);
        if (cn && cn.isCollateral && cn.col === colNode.col - 1) {
          out.push(cn);
        }
      }
    }
    return out;
  };

  const computeCollateralDescHeight = (colNode, visited = new Set()) => {
    if (visited.has(colNode.id)) return 0;
    visited.add(colNode.id);
    const spouses = getCollateralSpouses(colNode).filter((s) => !visited.has(s.id));
    for (const s of spouses) visited.add(s.id);
    const ownColH = (1 + spouses.length) * STEP_Y;
    const kids = getCollateralChildren(colNode, spouses).filter((k) => !visited.has(k.id));
    const kidsH = kids.reduce((sum, k) => sum + computeCollateralDescHeight(k, visited), 0);
    return Math.max(ownColH, kidsH);
  };

  const getParents = (node) => {
    const d = node.dossier.data;
    const father = d.father_id ? nodes.get(d.father_id) : null;
    const mother = d.mother_id ? nodes.get(d.mother_id) : null;
    return [
      father && father.col === node.col + 1 ? father : null,
      mother && mother.col === node.col + 1 ? mother : null,
    ].filter(Boolean);
  };

  const bandHeights = new Map();
  const computeBandHeight = (node) => {
    if (bandHeights.has(node.id)) return bandHeights.get(node.id);
    const sibs = collateralsByDirect.get(node.id) || [];
    const sibsH = sibs.reduce((sum, sib) => sum + computeCollateralDescHeight(sib), 0);
    const ownH = STEP_Y + sibsH;
    const parents = getParents(node);
    const ancH = parents.reduce((sum, p) => sum + computeBandHeight(p), 0);
    const bandH = Math.max(ownH, ancH);
    bandHeights.set(node.id, bandH);
    return bandH;
  };

  const placedIds = new Set();
  const placeCollateralSubtree = (colNode, subTop) => {
    if (placedIds.has(colNode.id)) return;
    const subH = computeCollateralDescHeight(colNode);
    const spouses = getCollateralSpouses(colNode).filter((s) => !placedIds.has(s.id));
    const group = [colNode, ...spouses];
    const ownColH = group.length * STEP_Y;
    const groupTop = subTop + Math.round((subH - ownColH) / 2);
    group.forEach((n, i) => {
      n.y = groupTop + i * STEP_Y;
      placedIds.add(n.id);
    });

    const kids = getCollateralChildren(colNode, spouses).filter((k) => !placedIds.has(k.id));
    if (kids.length > 0) {
      const kidHeights = kids.map((k) => computeCollateralDescHeight(k));
      const kidsH = kidHeights.reduce((s, h) => s + h, 0);
      let curKidTop = subTop + Math.round((subH - kidsH) / 2);
      kids.forEach((kid, i) => {
        placeCollateralSubtree(kid, curKidTop);
        curKidTop += kidHeights[i];
      });
    }
  };

  const placeCluster = (node, sibs, clusterTop) => {
    const placeEvenCollateralsAbove = !node.isCollateral && node.sosaNum > 1 && node.sosaNum % 2 === 0;
    const sibHeights = sibs.map((s) => computeCollateralDescHeight(s));
    if (placeEvenCollateralsAbove) {
      let curTop = clusterTop;
      sibs.forEach((sib, i) => {
        placeCollateralSubtree(sib, curTop);
        curTop += sibHeights[i];
      });
      node.y = curTop;
      placedIds.add(node.id);
    } else {
      node.y = clusterTop;
      placedIds.add(node.id);
      let curTop = clusterTop + STEP_Y;
      sibs.forEach((sib, i) => {
        placeCollateralSubtree(sib, curTop);
        curTop += sibHeights[i];
      });
    }
  };

  const placeSubtree = (node, bandTop) => {
    const bandH = computeBandHeight(node);
    const sibs = collateralsByDirect.get(node.id) || [];
    const sibsH = sibs.reduce((sum, sib) => sum + computeCollateralDescHeight(sib), 0);
    const ownH = STEP_Y + sibsH;
    const parents = getParents(node);
    const ancH = parents.reduce((sum, p) => sum + computeBandHeight(p), 0);
    const isEvenSosa = !node.isCollateral && node.sosaNum > 1 && node.sosaNum % 2 === 0;
    const nodeOffset = isEvenSosa ? sibsH : 0;

    if (ancH > ownH && parents.length > 0) {
      let curTop = bandTop;
      for (const p of parents) {
        placeSubtree(p, curTop);
        curTop += computeBandHeight(p);
      }
      const targetY = parents.reduce((sum, p) => sum + p.y, 0) / parents.length;
      const clusterTop = Math.max(bandTop, Math.min(bandTop + bandH - ownH, Math.round(targetY - nodeOffset)));
      placeCluster(node, sibs, clusterTop);
    } else {
      placeCluster(node, sibs, bandTop);
      if (parents.length > 0) {
        const desiredAncTop = node.y + STEP_Y * 0.5 - ancH * 0.5;
        let curTop = Math.max(bandTop, Math.min(bandTop + bandH - ancH, Math.round(desiredAncTop)));
        for (const p of parents) {
          placeSubtree(p, curTop);
          curTop += computeBandHeight(p);
        }
      }
    }
  };

  const rootNode = nodes.get('I0001') || Array.from(nodes.values()).find((n) => !n.isCollateral && n.sosaNum === 1);
  if (rootNode) {
    placeSubtree(rootNode, PAD_TOP);
  }

  let nextFallbackY = PAD_TOP;
  for (const n of nodes.values()) {
    if (placedIds.has(n.id) && n.y + NODE_H + BRANCH_GAP > nextFallbackY) {
      nextFallbackY = n.y + NODE_H + BRANCH_GAP;
    }
  }
  const unplaced = Array.from(nodes.values())
    .filter((n) => !placedIds.has(n.id))
    .sort((a, b) => a.col - b.col || a.slot - b.slot || a.id.localeCompare(b.id));
  const unplacedByCol = new Map();
  for (const n of unplaced) {
    if (!unplacedByCol.has(n.col)) unplacedByCol.set(n.col, []);
    unplacedByCol.get(n.col).push(n);
  }
  for (const [col, list] of unplacedByCol.entries()) {
    let colMaxY = nextFallbackY;
    for (const n of nodes.values()) {
      if (placedIds.has(n.id) && n.col === col && n.y + STEP_Y > colMaxY) {
        colMaxY = n.y + STEP_Y;
      }
    }
    list.forEach((n, i) => {
      n.y = colMaxY + i * STEP_Y;
      placedIds.add(n.id);
    });
  }

  let maxCol = 0;
  const colLists = new Map();
  for (const node of nodes.values()) {
    if (node.col > maxCol) maxCol = node.col;
    if (!colLists.has(node.col)) colLists.set(node.col, []);
    colLists.get(node.col).push(node);
  }
  for (const list of colLists.values()) {
    list.sort((a, b) => a.y - b.y || a.slot - b.slot || a.id.localeCompare(b.id));
  }

  let maxBottom = PAD_TOP + NODE_H;
  for (const node of nodes.values()) {
    if (node.y + NODE_H > maxBottom) maxBottom = node.y + NODE_H;
  }

  const width = PAD_X * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP;
  const height = maxBottom + PAD_BOTTOM;

  return {
    nodes,
    colLists,
    families,
    maxCol,
    width,
    height,
    NODE_W,
    NODE_H,
    COL_GAP,
    PAD_X,
  };
}

function renderHtmlTree(dossiers, byId, families) {
  const outputPath = resolveSafePath('tree', 'visual-tree.html');
  const layout = computePedigreeLayout(dossiers, byId, families);
  const { nodes, maxCol, width, height, NODE_W, NODE_H, COL_GAP, PAD_X } = layout;

  const romanGens = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const genSubtitles = [
    'Пробанд',
    'Родители',
    'Дедушки и бабушки',
    'Прадеды и прабабушки',
    'Прапрадеды',
    'Прапрапрадеды',
  ];

  const svgParts = [];
  let totalPhotosCount = 0;

  for (let col = 0; col <= maxCol; col++) {
    const x = PAD_X + col * (NODE_W + COL_GAP);
    const roman = romanGens[col] || String(col + 1);
    const sub = genSubtitles[col] || '';
    const headerTitle = sub ? `Поколение ${roman} — ${sub}` : `Поколение ${roman}`;
    svgParts.push(
      `<rect x="${x}" y="12" width="${NODE_W}" height="32" rx="6" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1"/>`
    );
    svgParts.push(
      `<text x="${x + NODE_W / 2}" y="32" text-anchor="middle" font-size="11.5" font-weight="600" fill="#334155">${escapeHtml(headerTitle)}</text>`
    );
  }

  const famJunctions = [];
  for (const fam of families) {
    const hNode = fam.husb ? nodes.get(fam.husb) : null;
    const wNode = fam.wife ? nodes.get(fam.wife) : null;
    const chNodes = fam.children.map((cid) => nodes.get(cid)).filter(Boolean);

    if (chNodes.length === 0) continue;

    const parentNodes = [hNode, wNode].filter(Boolean);
    if (parentNodes.length === 0) continue;

    const isCollateralFam = parentNodes.every((p) => p.isCollateral);
    const parentAvgY = parentNodes.reduce((s, p) => s + p.y + NODE_H / 2, 0) / parentNodes.length;
    const minParentX = Math.min(...parentNodes.map((p) => p.x));
    const maxChildRight = Math.max(...chNodes.map((c) => c.x + NODE_W));

    const jx = (maxChildRight + minParentX) / 2;
    const jy = parentAvgY;

    for (const ch of chNodes) {
      const x1 = ch.x + NODE_W;
      const y1 = ch.y + NODE_H / 2;
      const mx = (x1 + jx) / 2;
      const isDashed = ch.isCollateral || ch.dossier.data.status === 'HYPOTHESIS';
      const strokeColor = ch.isCollateral ? '#94a3b8' : '#64748b';
      const dashAttr = isDashed ? ' stroke-dasharray="5 4"' : '';
      const edgeCls = ch.isCollateral ? ' class="edge-collateral"' : '';
      svgParts.push(
        `<path${edgeCls} d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${jy}, ${jx} ${jy}" fill="none" stroke="${strokeColor}" stroke-width="1.8"${dashAttr}/>`
      );
    }

    for (const p of parentNodes) {
      const x2 = p.x;
      const y2 = p.y + NODE_H / 2;
      const mx = (jx + x2) / 2;
      const isDashed = isCollateralFam || p.dossier.data.status === 'HYPOTHESIS';
      const strokeColor = isCollateralFam ? '#94a3b8' : '#64748b';
      const dashAttr = isDashed ? ' stroke-dasharray="5 4"' : '';
      const edgeCls = isCollateralFam ? ' class="edge-collateral"' : '';
      svgParts.push(
        `<path${edgeCls} d="M ${jx} ${jy} C ${mx} ${jy}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${strokeColor}" stroke-width="1.8"${dashAttr}/>`
      );
    }

    famJunctions.push({
      jx,
      jy,
      marriageDate: formatGedcomMarriageDateOnly(fam.marriageDate),
      isCollateral: isCollateralFam,
    });
  }

  for (const fj of famJunctions) {
    const circleCls = fj.isCollateral ? ' class="edge-collateral"' : '';
    svgParts.push(`<circle cx="${fj.jx}" cy="${fj.jy}" r="4.5"${circleCls} fill="#ffffff" stroke="#475569" stroke-width="1.8"/>`);
    if (fj.marriageDate) {
      const label = `♥ ${fj.marriageDate}`;
      const bw = Math.max(76, label.length * 6.5 + 12);
      svgParts.push(
        `<rect x="${fj.jx - bw / 2}" y="${fj.jy - 27}" width="${bw}" height="18" rx="9" fill="#fef3c7" stroke="#d97706" stroke-width="1"/>`
      );
      svgParts.push(
        `<text x="${fj.jx}" y="${fj.jy - 14}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#92400e">${escapeHtml(label)}</text>`
      );
    }
  }

  for (const node of nodes.values()) {
    const d = node.dossier.data;
    const theme = statusTheme(d.status);
    const dashAttr = theme.dashed ? ' stroke-dasharray="6 4"' : '';

    const genShort = (d.generation || '').split(' ')[0] || '?';
    const idBadge = d.sosa ? `#${d.sosa} • ${d.generation}` : `Коллат. • ${genShort}`;
    const fullName = buildPersonFullName(d);
    const shortName = truncateText(fullName, 29);
    const datesText = buildPersonDatesText(d);
    const placeShort = d.birth_place ? truncateText(d.birth_place.split(',')[0], 26) : '';
    const subLine = datesText || placeShort || 'Даты уточняются';

    const badgeText = theme.label;
    const badgeW = badgeText.length * 6.2 + 12;
    const photoCount = d.photos ? d.photos.length : 0;
    totalPhotosCount += photoCount;

    const cardCls = node.isCollateral ? 'person-card is-collateral' : 'person-card';
    svgParts.push(
      `<g class="${cardCls}" data-id="${escapeHtml(d.id)}" tabindex="0" role="button" aria-label="${escapeHtml(fullName)}" style="cursor:pointer">`
    );
    svgParts.push(`<title>${escapeHtml(fullName)}${datesText ? ' (' + escapeHtml(datesText) + ')' : ''}${photoCount ? ' • Фото: ' + photoCount : ''}</title>`);
    svgParts.push(
      `<rect class="card-bg" x="${node.x}" y="${node.y}" width="${NODE_W}" height="${NODE_H}" rx="10" fill="${theme.fill}" stroke="${theme.stroke}" stroke-width="2"${dashAttr}/>`
    );
    svgParts.push(
      `<text x="${node.x + 11}" y="${node.y + 19}" font-size="11" font-weight="700" fill="${theme.text}">${escapeHtml(idBadge)}</text>`
    );
    svgParts.push(
      `<rect x="${node.x + NODE_W - badgeW - 10}" y="${node.y + 7}" width="${badgeW}" height="16" rx="4" fill="${theme.badgeBg}"/>`
    );
    svgParts.push(
      `<text x="${node.x + NODE_W - badgeW / 2 - 10}" y="${node.y + 18.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${theme.badgeText}">${escapeHtml(badgeText)}</text>`
    );
    svgParts.push(
      `<text x="${node.x + 11}" y="${node.y + 42}" font-size="13" font-weight="700" fill="#0f172a">${escapeHtml(shortName)}</text>`
    );
    svgParts.push(
      `<text x="${node.x + 11}" y="${node.y + 60}" font-size="11" fill="#475569">${escapeHtml(truncateText(subLine, photoCount > 0 ? 25 : 33))}</text>`
    );
    if (photoCount > 0) {
      const pLabel = `📷 ${photoCount}`;
      const pw = pLabel.length * 6.5 + 14;
      svgParts.push(
        `<rect x="${node.x + NODE_W - pw - 10}" y="${node.y + 47}" width="${pw}" height="18" rx="9" fill="#ffffff" stroke="#94a3b8" stroke-width="1"/>`
      );
      svgParts.push(
        `<text x="${node.x + NODE_W - pw / 2 - 10}" y="${node.y + 59.5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#1e293b">${escapeHtml(pLabel)}</text>`
      );
    }
    svgParts.push('</g>');
  }

  const peopleDetails = {};
  for (const dossier of dossiers) {
    const d = dossier.data;
    const photosList = (d.photos || []).map((relPath) => ({
      href: encodeRelativeHref(relPath),
      caption: path.basename(relPath),
    }));
    peopleDetails[d.id] = {
      id: d.id,
      sosa: d.sosa || '',
      generation: d.generation || '',
      status: d.status || 'FAMILY_LORE',
      fullName: buildPersonFullName(d),
      dates: buildPersonDatesText(d) || '—',
      birthDate: d.birth_date ? formatDateShort(d.birth_date) : '—',
      birthPlace: d.birth_place || '—',
      deathDate: d.death_date ? formatDateShort(d.death_date) : '—',
      deathPlace: d.death_place || '—',
      marriageDate: d.marriage_date ? formatDateShort(d.marriage_date) : '—',
      living: d.living || 'unknown',
      fileName: dossier.fileName,
      photos: photosList,
      gpsRows: dossier.gpsRows || [],
    };
  }

  const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Генеалогическое древо — Визуальная схема и фотоархив</title>
  <style>
    :root {
      --bg: #f8fafc;
      --surface: #ffffff;
      --border: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      display: flex;
      flex-direction: column;
    }
    header {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 10px 18px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .title-group h1 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
    }
    .title-group p {
      margin: 2px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      font-size: 12px;
    }
    .pill {
      padding: 3px 9px;
      border-radius: 999px;
      font-weight: 600;
      border: 1.5px solid transparent;
    }
    .pill.verified { background: #d4edda; border-color: #2e7d32; color: #1b5e20; }
    .pill.lore { background: #fff8e1; border-color: #b26a00; color: #5d3a00; }
    .pill.hypothesis { background: #eef2ff; border-color: #3949ab; color: #1a237e; border-style: dashed; }
    .pill.rejected { background: #f8d7da; border-color: #b71c1c; color: #7f1d1d; }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    button {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      color: var(--text);
    }
    button:hover { background: #f1f5f9; }
    button.active { background: #1e293b; color: #ffffff; border-color: #1e293b; }
    main {
      flex: 1;
      display: flex;
      min-height: 0;
    }
    .canvas-wrap {
      flex: 1;
      overflow: auto;
      padding: 16px;
      background: radial-gradient(#e2e8f0 1px, transparent 1px) 0 0 / 20px 20px;
    }
    #treeSvg {
      background: #ffffff;
      border: 1px solid var(--border);
      border-radius: 12px;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      transform-origin: top left;
      display: block;
    }
    #treeSvg.hide-collaterals .is-collateral,
    #treeSvg.hide-collaterals .edge-collateral {
      display: none;
    }
    .person-card.selected .card-bg {
      stroke: #0f172a;
      stroke-width: 3.2;
      filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.22));
    }
    aside {
      width: 410px;
      max-width: 44vw;
      background: var(--surface);
      border-left: 1px solid var(--border);
      padding: 16px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .empty-hint {
      color: var(--muted);
      font-size: 13px;
      line-height: 1.5;
    }
    .detail-head h2 {
      margin: 6px 0 4px;
      font-size: 16px;
    }
    .detail-meta {
      font-size: 12.5px;
      color: var(--muted);
      line-height: 1.55;
    }
    .photo-section {
      border-top: 1px solid #e2e8f0;
      padding-top: 10px;
    }
    .photo-section-title {
      font-size: 12.5px;
      font-weight: 700;
      margin: 0 0 8px;
      color: var(--text);
    }
    .photo-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
      gap: 8px;
    }
    .photo-thumb {
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      background: #f8fafc;
      cursor: pointer;
      padding: 0;
      text-align: left;
      transition: transform 0.12s ease, box-shadow 0.12s ease;
    }
    .photo-thumb:hover {
      transform: translateY(-1px);
      box-shadow: 0 3px 8px rgba(15, 23, 42, 0.12);
    }
    .photo-thumb img {
      display: block;
      width: 100%;
      height: 118px;
      object-fit: cover;
      background: #e2e8f0;
    }
    .photo-caption {
      padding: 4px 6px;
      font-size: 10px;
      font-weight: 500;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .facts-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    .facts-table th, .facts-table td {
      border: 1px solid #e2e8f0;
      padding: 6px 7px;
      text-align: left;
      vertical-align: top;
    }
    .facts-table th {
      background: #f8fafc;
      font-weight: 600;
    }
    .dossier-link {
      display: inline-block;
      margin-top: 4px;
      color: #1d4ed8;
      text-decoration: none;
      font-size: 12.5px;
      font-weight: 600;
    }
    .dossier-link:hover { text-decoration: underline; }

    /* Lightbox modal */
    .lightbox {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.88);
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      padding: 24px;
    }
    .lightbox.open { display: flex; }
    .lightbox-inner {
      max-width: 92vw;
      max-height: 82vh;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
    }
    .lightbox-inner img {
      max-width: 86vw;
      max-height: 78vh;
      object-fit: contain;
      border-radius: 8px;
      box-shadow: 0 10px 35px rgba(0, 0, 0, 0.55);
      background: #0f172a;
    }
    .lightbox-bar {
      margin-top: 12px;
      display: flex;
      align-items: center;
      gap: 12px;
      color: #f8fafc;
      font-size: 13px;
      max-width: 90vw;
      text-align: center;
    }
    .lightbox-btn {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.3);
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      cursor: pointer;
    }
    .lightbox-btn:hover { background: rgba(255, 255, 255, 0.25); }
    .lightbox-close {
      position: fixed;
      top: 16px;
      right: 20px;
      font-size: 16px;
    }
    @media (max-width: 900px) {
      main { flex-direction: column; }
      aside { width: 100%; max-width: 100%; height: 44vh; border-left: none; border-top: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <header>
    <div class="title-group">
      <h1>Родословное древо (система Соса — Страдоница)</h1>
      <p>Офлайн-схема • Персон: ${dossiers.length} • Семей: ${families.length} • Привязано фото: ${totalPhotosCount} • <code>node scripts/render-tree.mjs</code></p>
    </div>
    <div class="legend">
      <span class="pill verified">VERIFIED</span>
      <span class="pill lore">FAMILY_LORE</span>
      <span class="pill hypothesis">HYPOTHESIS</span>
      <span class="pill rejected">REJECTED</span>
    </div>
    <div class="controls">
      <button type="button" id="toggleCollateralsBtn">Скрыть коллатералей</button>
      <button type="button" id="zoomOutBtn">− Уменьшить</button>
      <button type="button" id="zoomResetBtn">100%</button>
      <button type="button" id="zoomInBtn">+ Увеличить</button>
    </div>
  </header>
  <main>
    <div class="canvas-wrap" id="canvasWrap">
      <svg id="treeSvg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        ${svgParts.join('\n        ')}
      </svg>
    </div>
    <aside id="detailPanel">
      <div class="empty-hint">
        <strong>Нажмите на любую карточку в древе</strong>, чтобы увидеть фотографии, подробные сведения, статусы GPS, ссылки на источники (<code>source_id</code>) и файл досье.
      </div>
    </aside>
  </main>

  <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Просмотр фотографии">
    <button type="button" class="lightbox-btn lightbox-close" id="lbCloseBtn">✕ Закрыть (Esc)</button>
    <div class="lightbox-inner">
      <img id="lbImg" src="" alt="" />
    </div>
    <div class="lightbox-bar">
      <button type="button" class="lightbox-btn" id="lbPrevBtn">◀ Пред.</button>
      <span id="lbCaption"></span>
      <button type="button" class="lightbox-btn" id="lbNextBtn">След. ▶</button>
    </div>
  </div>

  <script>
    (function () {
      const PEOPLE = ${safeJsonForScript(peopleDetails)};
      const svg = document.getElementById('treeSvg');
      const panel = document.getElementById('detailPanel');
      const toggleBtn = document.getElementById('toggleCollateralsBtn');
      const lightbox = document.getElementById('lightbox');
      const lbImg = document.getElementById('lbImg');
      const lbCaption = document.getElementById('lbCaption');
      const lbPrevBtn = document.getElementById('lbPrevBtn');
      const lbNextBtn = document.getElementById('lbNextBtn');
      const baseW = ${width};
      const baseH = ${height};
      let scale = 1;
      let activePhotos = [];
      let activePhotoIdx = 0;

      function esc(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function statusClass(st) {
        if (st === 'VERIFIED') return 'verified';
        if (st === 'HYPOTHESIS') return 'hypothesis';
        if (st === 'REJECTED') return 'rejected';
        return 'lore';
      }

      function applyZoom(newScale) {
        scale = Math.max(0.4, Math.min(2.0, newScale));
        svg.setAttribute('width', Math.round(baseW * scale));
        svg.setAttribute('height', Math.round(baseH * scale));
      }

      document.getElementById('zoomInBtn').addEventListener('click', () => applyZoom(scale + 0.15));
      document.getElementById('zoomOutBtn').addEventListener('click', () => applyZoom(scale - 0.15));
      document.getElementById('zoomResetBtn').addEventListener('click', () => applyZoom(1));

      toggleBtn.addEventListener('click', () => {
        const hidden = svg.classList.toggle('hide-collaterals');
        toggleBtn.classList.toggle('active', hidden);
        toggleBtn.textContent = hidden ? 'Показать коллатералей' : 'Скрыть коллатералей';
      });

      function openLightbox(photos, idx) {
        if (!photos || !photos.length) return;
        activePhotos = photos;
        activePhotoIdx = (idx + photos.length) % photos.length;
        const item = activePhotos[activePhotoIdx];
        lbImg.src = item.href;
        lbImg.alt = item.caption;
        lbCaption.textContent = (activePhotos.length > 1 ? '[' + (activePhotoIdx + 1) + '/' + activePhotos.length + '] ' : '') + item.caption;
        lbPrevBtn.style.display = activePhotos.length > 1 ? 'inline-block' : 'none';
        lbNextBtn.style.display = activePhotos.length > 1 ? 'inline-block' : 'none';
        lightbox.classList.add('open');
      }

      function closeLightbox() {
        lightbox.classList.remove('open');
        lbImg.src = '';
      }

      document.getElementById('lbCloseBtn').addEventListener('click', closeLightbox);
      lbPrevBtn.addEventListener('click', () => openLightbox(activePhotos, activePhotoIdx - 1));
      lbNextBtn.addEventListener('click', () => openLightbox(activePhotos, activePhotoIdx + 1));
      lightbox.addEventListener('click', (e) => {
        if (e.target === lightbox) closeLightbox();
      });
      document.addEventListener('keydown', (e) => {
        if (!lightbox.classList.contains('open')) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft' && activePhotos.length > 1) openLightbox(activePhotos, activePhotoIdx - 1);
        else if (e.key === 'ArrowRight' && activePhotos.length > 1) openLightbox(activePhotos, activePhotoIdx + 1);
      });

      function selectPerson(id) {
        const p = PEOPLE[id];
        if (!p) return;
        document.querySelectorAll('.person-card.selected').forEach((el) => el.classList.remove('selected'));
        const card = document.querySelector('.person-card[data-id="' + id + '"]');
        if (card) card.classList.add('selected');

        const sosaText = p.sosa ? 'Соса #' + esc(p.sosa) : 'Коллатераль';

        let photosHtml = '';
        if (p.photos && p.photos.length > 0) {
          const thumbs = p.photos.map((ph, idx) => ''
            + '<button type="button" class="photo-thumb" data-photo-idx="' + idx + '" title="' + esc(ph.caption) + '">'
            + '  <img src="' + esc(ph.href) + '" alt="' + esc(ph.caption) + '" loading="lazy" />'
            + '  <div class="photo-caption">' + esc(ph.caption) + '</div>'
            + '</button>'
          ).join('');
          photosHtml = ''
            + '<div class="photo-section">'
            + '  <div class="photo-section-title">Фотографии (' + p.photos.length + ') — нажмите для увеличения</div>'
            + '  <div class="photo-grid">' + thumbs + '</div>'
            + '</div>';
        }

        let rowsHtml = '';
        for (const r of p.gpsRows) {
          rowsHtml += '<tr>'
            + '<td><strong>' + esc(r.fact) + '</strong><div style="color:#475569;margin-top:2px">' + esc(r.value) + '</div>'
            + (r.note ? '<div style="color:#64748b;font-size:11px;margin-top:2px">' + esc(r.note) + '</div>' : '')
            + '</td>'
            + '<td><span class="pill ' + statusClass(r.status) + '" style="font-size:10px">' + esc(r.status) + '</span>'
            + (r.source && r.source !== '—' ? '<div style="margin-top:4px;font-family:monospace;font-size:11px">' + esc(r.source) + '</div>' : '')
            + '</td>'
            + '</tr>';
        }

        panel.innerHTML = ''
          + '<div class="detail-head">'
          + '  <span class="pill ' + statusClass(p.status) + '">' + esc(p.status) + '</span>'
          + '  <h2>' + esc(p.fullName) + '</h2>'
          + '  <div class="detail-meta">'
          + '    <div><strong>ID:</strong> <code>' + esc(p.id) + '</code> • <strong>' + sosaText + '</strong> • Поколение ' + esc(p.generation) + '</div>'
          + '    <div><strong>Рождение:</strong> ' + esc(p.birthDate) + (p.birthPlace !== '—' ? ' (' + esc(p.birthPlace) + ')' : '') + '</div>'
          + '    <div><strong>Смерть:</strong> ' + esc(p.deathDate) + (p.deathPlace !== '—' ? ' (' + esc(p.deathPlace) + ')' : '') + '</div>'
          + (p.marriageDate !== '—' ? '<div><strong>Брак:</strong> ' + esc(p.marriageDate) + '</div>' : '')
          + '    <a class="dossier-link" href="../people/' + encodeURIComponent(p.fileName) + '" target="_blank">Открыть досье: ' + esc(p.fileName) + '</a>'
          + '  </div>'
          + '</div>'
          + photosHtml
          + '<table class="facts-table"><thead><tr><th>Факт и значение</th><th>GPS / Источник</th></tr></thead><tbody>'
          + (rowsHtml || '<tr><td colspan="2">Нет записей в таблице фактов</td></tr>')
          + '</tbody></table>';

        panel.querySelectorAll('.photo-thumb').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.getAttribute('data-photo-idx')) || 0;
            openLightbox(p.photos, idx);
          });
        });
      }

      document.querySelectorAll('.person-card').forEach((card) => {
        const id = card.getAttribute('data-id');
        card.addEventListener('click', () => selectPerson(id));
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectPerson(id);
          }
        });
      });

      if (PEOPLE['I0010']) selectPerson('I0010');
      else if (PEOPLE['I0001']) selectPerson('I0001');
    })();
  </script>
</body>
</html>
`;

  fs.writeFileSync(outputPath, html, 'utf8');
}

function renderTree() {
  const peopleDir = resolveSafePath('people');
  const gedPath = resolveSafePath('tree', 'family.ged');

  const files = fs.readdirSync(peopleDir).filter((f) => f.endsWith('.md')).sort();
  const dossiers = [];
  const byId = new Map();

  for (const file of files) {
    const dossier = parseDossier(resolveSafePath('people', file));
    dossiers.push(dossier);
    byId.set(dossier.data.id, dossier);
  }

  const families = parseGedcomFamilies(gedPath);

  renderMarkdownTree(dossiers, byId, families);
  renderHtmlTree(dossiers, byId, families);

  console.log(`Rendered ${dossiers.length} individuals and ${families.length} families -> tree/visual-tree.md & tree/visual-tree.html`);
}

renderTree();
