#!/usr/bin/env node
/**
 * validate-tree.mjs
 * Deterministic, zero-dependency validator for the Eastern European genealogy workspace.
 * Checks GEDCOM 5.5.1 integrity, people/*.md frontmatter & GPS tables, reciprocal links,
 * evidence/sources existence for VERIFIED facts, and chronological sanity.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const VALID_STATUSES = new Set(['VERIFIED', 'FAMILY_LORE', 'HYPOTHESIS', 'REJECTED']);
const MONTHS = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};
const MS_PER_YEAR = 365.2425 * 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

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
    throw new Error(`Missing or malformed YAML frontmatter in ${path.basename(filePath)}`);
  }

  const rawYaml = match[1];
  const body = match[2];
  const data = {};
  let currentListKey = null;

  for (const line of rawYaml.split('\n')) {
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

  // Parse GPS fact table rows in Markdown body
  const gpsRows = [];
  for (const line of body.split('\n')) {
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

  return {
    fileName: path.basename(filePath),
    filePath,
    data,
    gpsRows,
  };
}

function parseGedcom(filePath) {
  const text = readTextNormalized(filePath);
  const lines = text.split('\n').filter((l) => l.trim().length > 0);

  const syntaxErrors = [];
  const records = [];
  const duplicates = [];
  const seenIds = new Set();

  let currentRecord = null;
  const stack = [];
  let prevLevel = -1;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const m = raw.match(/^(\d+)\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?:\s+(.*))?$/);
    if (!m) {
      syntaxErrors.push(`GEDCOM line ${lineNo}: invalid syntax "${raw}"`);
      continue;
    }

    const level = Number(m[1]);
    const xref = m[2] || null;
    const tag = m[3];
    const value = (m[4] ?? '').trim();

    if (prevLevel !== -1 && level > prevLevel + 1) {
      syntaxErrors.push(`GEDCOM line ${lineNo}: invalid level jump from ${prevLevel} to ${level}`);
    }
    prevLevel = level;

    const node = { level, xref, tag, value, lineNo, children: [] };

    if (level === 0) {
      if (xref) {
        if (seenIds.has(xref)) {
          duplicates.push(`Duplicate GEDCOM ID ${xref} at line ${lineNo}`);
        }
        seenIds.add(xref);
      }
      currentRecord = node;
      records.push(node);
      stack.length = 0;
      stack[0] = node;
    } else {
      const parent = stack[level - 1];
      if (!parent) {
        syntaxErrors.push(`GEDCOM line ${lineNo}: no parent at level ${level - 1}`);
        continue;
      }
      parent.children.push(node);
      stack[level] = node;
      stack.length = level + 1;
    }
  }

  return { records, syntaxErrors, duplicates };
}

function makeDateRange(y1, m1, d1, y2, m2, d2, raw) {
  const minMs = Date.UTC(y1, m1, d1);
  const maxMs = Date.UTC(y2, m2, d2, 23, 59, 59, 999);
  return {
    minMs,
    maxMs,
    minYear: minMs / MS_PER_YEAR,
    maxYear: maxMs / MS_PER_YEAR,
    raw,
  };
}

function daysInMonth(year, monthZeroBased) {
  return new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
}

function parseSingleIsoOrGedcomDate(str) {
  const s = str.trim();
  if (!s) return null;

  // ISO YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    return makeDateRange(y, mo, d, y, mo, d, s);
  }

  // ISO YYYY-MM
  m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    return makeDateRange(y, mo, 1, y, mo, daysInMonth(y, mo), s);
  }

  // GEDCOM DD MMM YYYY
  m = s.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTHS[m[2].toUpperCase()];
    const y = Number(m[3]);
    if (mo !== undefined) {
      return makeDateRange(y, mo, d, y, mo, d, s);
    }
  }

  // GEDCOM MMM YYYY
  m = s.match(/^([A-Z]{3})\s+(\d{4})$/i);
  if (m) {
    const mo = MONTHS[m[1].toUpperCase()];
    const y = Number(m[2]);
    if (mo !== undefined) {
      return makeDateRange(y, mo, 1, y, mo, daysInMonth(y, mo), s);
    }
  }

  // Year YYYY
  m = s.match(/^(\d{4})$/);
  if (m) {
    const y = Number(m[1]);
    return makeDateRange(y, 0, 1, y, 11, 31, s);
  }

  return null;
}

function parseFlexibleDate(str) {
  if (!str) return null;
  const s = str.trim();
  if (!s) return null;

  // Range with ..
  if (s.includes('..')) {
    const [left, right] = s.split('..');
    const r1 = parseSingleIsoOrGedcomDate(left);
    const r2 = parseSingleIsoOrGedcomDate(right);
    if (r1 && r2) {
      return {
        minMs: Math.min(r1.minMs, r2.minMs),
        maxMs: Math.max(r1.maxMs, r2.maxMs),
        minYear: Math.min(r1.minYear, r2.minYear),
        maxYear: Math.max(r1.maxYear, r2.maxYear),
        raw: s,
      };
    }
  }

  // GEDCOM BET d1 AND d2
  let m = s.match(/^BET\s+(.+?)\s+AND\s+(.+)$/i);
  if (m) {
    const r1 = parseSingleIsoOrGedcomDate(m[1]);
    const r2 = parseSingleIsoOrGedcomDate(m[2]);
    if (r1 && r2) {
      return {
        minMs: Math.min(r1.minMs, r2.minMs),
        maxMs: Math.max(r1.maxMs, r2.maxMs),
        minYear: Math.min(r1.minYear, r2.minYear),
        maxYear: Math.max(r1.maxYear, r2.maxYear),
        raw: s,
      };
    }
  }

  // GEDCOM ABT / CAL / EST
  m = s.match(/^(?:ABT|CAL|EST)\s+(.+)$/i);
  if (m) {
    return parseSingleIsoOrGedcomDate(m[1]);
  }

  // Single date
  return parseSingleIsoOrGedcomDate(s);
}

function formatGedcomDateToIsoComparable(gedDate) {
  const parsed = parseFlexibleDate(gedDate);
  if (!parsed) return null;
  return `${parsed.minMs}..${parsed.maxMs}`;
}

function runValidation() {
  const errors = [];
  const warnings = [];
  const info = [];

  const peopleDir = resolveSafePath('people');
  const gedcomPath = resolveSafePath('tree', 'family.ged');
  const sourcesDir = resolveSafePath('evidence', 'sources');

  // Collect available source files
  const existingSourceFiles = new Set();
  if (fs.existsSync(sourcesDir)) {
    for (const entry of fs.readdirSync(sourcesDir)) {
      if (entry.endsWith('.md') && entry !== 'README.md') {
        existingSourceFiles.add(entry.replace(/\.md$/, ''));
      }
    }
  }

  // 1. Parse all dossiers
  const dossiers = new Map();
  const statusCounts = { VERIFIED: 0, FAMILY_LORE: 0, HYPOTHESIS: 0, REJECTED: 0 };
  let totalLinkedPhotos = 0;

  if (!fs.existsSync(peopleDir)) {
    errors.push('Missing people/ directory.');
  } else {
    const files = fs.readdirSync(peopleDir).filter((f) => f.endsWith('.md')).sort();
    for (const file of files) {
      try {
        const dossier = parseDossier(resolveSafePath('people', file));
        const id = dossier.data.id;
        if (!id) {
          errors.push(`${file}: missing frontmatter 'id'`);
          continue;
        }
        if (dossiers.has(id)) {
          errors.push(`${file}: duplicate person id ${id} (also in ${dossiers.get(id).fileName})`);
          continue;
        }
        dossiers.set(id, dossier);
      } catch (err) {
        errors.push(err.message);
      }
    }
  }

  // 2. Validate GPS compliance & link symmetry in dossiers
  for (const [id, dossier] of dossiers.entries()) {
    const d = dossier.data;

    // Overall person status
    if (!VALID_STATUSES.has(d.status)) {
      errors.push(`${dossier.fileName} (${id}): invalid status "${d.status}"`);
    } else {
      statusCounts[d.status]++;
    }

    // Specific field statuses & VERIFIED source requirements
    const fieldPrefixes = ['birth_date', 'birth_place', 'death_date', 'death_place', 'marriage_date'];
    let hasVerifiedFieldSource = false;

    for (const prefix of fieldPrefixes) {
      const val = d[prefix];
      const st = d[`${prefix}_status`];
      const src = d[`${prefix}_source`];

      if (val && !st) {
        errors.push(`${dossier.fileName} (${id}): field "${prefix}" has value "${val}" but lacks "${prefix}_status"`);
      }
      if (st) {
        if (!VALID_STATUSES.has(st)) {
          errors.push(`${dossier.fileName} (${id}): invalid ${prefix}_status "${st}"`);
        } else {
          statusCounts[st]++;
        }
        if (st === 'VERIFIED') {
          if (!src) {
            errors.push(`${dossier.fileName} (${id}): ${prefix} is VERIFIED but missing ${prefix}_source`);
          } else if (!existingSourceFiles.has(src)) {
            errors.push(`${dossier.fileName} (${id}): ${prefix}_source "${src}" not found in evidence/sources/`);
          } else {
            hasVerifiedFieldSource = true;
          }
        }
      }
    }

    // Table rows GPS checks
    for (const row of dossier.gpsRows) {
      if (!VALID_STATUSES.has(row.status)) {
        errors.push(`${dossier.fileName} (${id}): table fact "${row.fact}" has invalid status "${row.status}"`);
      } else {
        statusCounts[row.status]++;
      }
      if (row.status === 'VERIFIED') {
        const srcId = row.source.replace(/[`*]/g, '').trim();
        if (!srcId || srcId === '—' || srcId === '-') {
          errors.push(`${dossier.fileName} (${id}): table fact "${row.fact}" is VERIFIED but has no source_id`);
        } else if (!existingSourceFiles.has(srcId)) {
          errors.push(`${dossier.fileName} (${id}): table fact "${row.fact}" cites "${srcId}" missing in evidence/sources/`);
        } else {
          hasVerifiedFieldSource = true;
        }
      }
    }

    if (d.status === 'VERIFIED' && !hasVerifiedFieldSource) {
      errors.push(`${dossier.fileName} (${id}): person overall status is VERIFIED without any VERIFIED fact citing an existing file in evidence/sources/`);
    }

    // Dangling & reciprocal links in dossiers
    if (d.father_id) {
      const father = dossiers.get(d.father_id);
      if (!father) {
        errors.push(`${dossier.fileName} (${id}): dangling father_id "${d.father_id}"`);
      } else if (!(father.data.children_ids || []).includes(id)) {
        errors.push(`${dossier.fileName} (${id}): father ${d.father_id} does not list ${id} in children_ids`);
      }
    }
    if (d.mother_id) {
      const mother = dossiers.get(d.mother_id);
      if (!mother) {
        errors.push(`${dossier.fileName} (${id}): dangling mother_id "${d.mother_id}"`);
      } else if (!(mother.data.children_ids || []).includes(id)) {
        errors.push(`${dossier.fileName} (${id}): mother ${d.mother_id} does not list ${id} in children_ids`);
      }
    }
    for (const spId of d.spouse_ids || []) {
      const sp = dossiers.get(spId);
      if (!sp) {
        errors.push(`${dossier.fileName} (${id}): dangling spouse_id "${spId}"`);
      } else if (!(sp.data.spouse_ids || []).includes(id)) {
        errors.push(`${dossier.fileName} (${id}): spouse ${spId} does not reciprocate ${id} in spouse_ids`);
      }
    }
    for (const chId of d.children_ids || []) {
      const ch = dossiers.get(chId);
      if (!ch) {
        errors.push(`${dossier.fileName} (${id}): dangling child_id "${chId}"`);
      } else if (ch.data.father_id !== id && ch.data.mother_id !== id) {
        errors.push(`${dossier.fileName} (${id}): child ${chId} does not reference ${id} as father_id or mother_id`);
      }
    }

    // Living vs birth year sanity
    if (d.living === 'true' && d.birth_date) {
      const b = parseFlexibleDate(d.birth_date);
      if (b && (Date.UTC(2026, 0, 1) - b.maxMs) / MS_PER_YEAR > 110) {
        warnings.push(`${dossier.fileName} (${id}): marked living=true with birth_date "${d.birth_date}" (>110 years old)`);
      }
    }

    // Validate linked photos exist inside workspace root
    for (const photoRel of d.photos || []) {
      totalLinkedPhotos++;
      try {
        const photoAbs = resolveSafePath(...photoRel.split('/'));
        if (!fs.existsSync(photoAbs)) {
          errors.push(`${dossier.fileName} (${id}): linked photo not found: "${photoRel}"`);
        }
      } catch (err) {
        errors.push(`${dossier.fileName} (${id}): invalid photo path "${photoRel}": ${err.message}`);
      }
    }
  }

  // 3. Parse and validate GEDCOM 5.5.1
  let gedIndiCount = 0;
  let gedFamCount = 0;

  if (!fs.existsSync(gedcomPath)) {
    errors.push('Missing tree/family.ged.');
  } else {
    const ged = parseGedcom(gedcomPath);
    errors.push(...ged.syntaxErrors, ...ged.duplicates);

    const records = ged.records;
    if (records.length === 0 || records[0].tag !== 'HEAD') {
      errors.push('GEDCOM: first record must be 0 HEAD');
    } else {
      const head = records[0];
      const gedc = head.children.find((c) => c.tag === 'GEDC');
      const vers = gedc?.children.find((c) => c.tag === 'VERS')?.value;
      const charEnc = head.children.find((c) => c.tag === 'CHAR')?.value;
      if (vers !== '5.5.1') {
        errors.push(`GEDCOM: expected GEDC.VERS 5.5.1, found "${vers || 'missing'}"`);
      }
      if (charEnc !== 'UTF-8') {
        errors.push(`GEDCOM: expected CHAR UTF-8, found "${charEnc || 'missing'}"`);
      }
    }

    if (records.length === 0 || records[records.length - 1].tag !== 'TRLR') {
      errors.push('GEDCOM: last record must be 0 TRLR');
    }

    const gedIndis = new Map();
    const gedFams = new Map();
    const gedSours = new Set();
    const gedOtherIds = new Set();

    for (const rec of records) {
      if (!rec.xref) continue;
      const cleanId = rec.xref.slice(1, -1);
      if (rec.tag === 'INDI') gedIndis.set(cleanId, rec);
      else if (rec.tag === 'FAM') gedFams.set(cleanId, rec);
      else if (rec.tag === 'SOUR') gedSours.add(cleanId);
      else gedOtherIds.add(cleanId);
    }

    gedIndiCount = gedIndis.size;
    gedFamCount = gedFams.size;

    // Parity between people/*.md and GEDCOM INDI
    for (const id of dossiers.keys()) {
      if (!gedIndis.has(id)) {
        errors.push(`Sync error: dossier ${id} is missing from tree/family.ged`);
      }
    }
    for (const id of gedIndis.keys()) {
      if (!dossiers.has(id)) {
        errors.push(`Sync error: GEDCOM INDI @${id}@ has no matching dossier in people/`);
      }
    }

    // Validate GEDCOM INDI links, SOUR refs, and dates vs dossiers
    for (const [id, rec] of gedIndis.entries()) {
      const famcRefs = rec.children.filter((c) => c.tag === 'FAMC').map((c) => c.value.replace(/@/g, ''));
      const famsRefs = rec.children.filter((c) => c.tag === 'FAMS').map((c) => c.value.replace(/@/g, ''));

      for (const famId of famcRefs) {
        const fam = gedFams.get(famId);
        if (!fam) {
          errors.push(`GEDCOM @${id}@: dangling FAMC @${famId}@`);
        } else {
          const children = fam.children.filter((c) => c.tag === 'CHIL').map((c) => c.value.replace(/@/g, ''));
          if (!children.includes(id)) {
            errors.push(`GEDCOM @${id}@: FAMC @${famId}@ does not list @${id}@ as CHIL`);
          }
        }
      }

      for (const famId of famsRefs) {
        const fam = gedFams.get(famId);
        if (!fam) {
          errors.push(`GEDCOM @${id}@: dangling FAMS @${famId}@`);
        } else {
          const husb = fam.children.find((c) => c.tag === 'HUSB')?.value.replace(/@/g, '');
          const wife = fam.children.find((c) => c.tag === 'WIFE')?.value.replace(/@/g, '');
          if (husb !== id && wife !== id) {
            errors.push(`GEDCOM @${id}@: FAMS @${famId}@ does not list @${id}@ as HUSB or WIFE`);
          }
        }
      }

      // Check SOUR refs & [GPS: VERIFIED] notes inside INDI
      const checkNodeSources = (node, contextLabel) => {
        for (const child of node.children) {
          if (child.tag === 'SOUR') {
            const sId = child.value.replace(/@/g, '');
            if (!gedSours.has(sId)) {
              errors.push(`GEDCOM ${contextLabel}: dangling SOUR @${sId}@`);
            }
          }
          if (child.tag === 'NOTE' && child.value.includes('[GPS: VERIFIED]')) {
            const hasSour = node.children.some((sib) => sib.tag === 'SOUR');
            if (!hasSour) {
              errors.push(`GEDCOM ${contextLabel}: marked [GPS: VERIFIED] without SOUR citation`);
            }
          }
          checkNodeSources(child, contextLabel);
        }
      };
      checkNodeSources(rec, `@${id}@`);

      // Date parity with dossier
      const dossier = dossiers.get(id);
      if (dossier) {
        const birtDate = rec.children.find((c) => c.tag === 'BIRT')?.children.find((c) => c.tag === 'DATE')?.value || '';
        const deatDate = rec.children.find((c) => c.tag === 'DEAT')?.children.find((c) => c.tag === 'DATE')?.value || '';

        if ((dossier.data.birth_date || '') !== '' || birtDate !== '') {
          if (formatGedcomDateToIsoComparable(dossier.data.birth_date) !== formatGedcomDateToIsoComparable(birtDate)) {
            errors.push(`Sync error (${id}): birth_date mismatch between dossier ("${dossier.data.birth_date}") and GEDCOM ("${birtDate}")`);
          }
        }
        if ((dossier.data.death_date || '') !== '' || deatDate !== '') {
          if (formatGedcomDateToIsoComparable(dossier.data.death_date) !== formatGedcomDateToIsoComparable(deatDate)) {
            errors.push(`Sync error (${id}): death_date mismatch between dossier ("${dossier.data.death_date}") and GEDCOM ("${deatDate}")`);
          }
        }
      }
    }

    // Validate GEDCOM FAM links and marriage dates
    for (const [famId, fam] of gedFams.entries()) {
      const husb = fam.children.find((c) => c.tag === 'HUSB')?.value.replace(/@/g, '');
      const wife = fam.children.find((c) => c.tag === 'WIFE')?.value.replace(/@/g, '');
      const chils = fam.children.filter((c) => c.tag === 'CHIL').map((c) => c.value.replace(/@/g, ''));

      if (husb) {
        const hRec = gedIndis.get(husb);
        if (!hRec) errors.push(`GEDCOM @${famId}@: dangling HUSB @${husb}@`);
        else if (!hRec.children.some((c) => c.tag === 'FAMS' && c.value.replace(/@/g, '') === famId)) {
          errors.push(`GEDCOM @${famId}@: HUSB @${husb}@ missing FAMS @${famId}@`);
        }
      }
      if (wife) {
        const wRec = gedIndis.get(wife);
        if (!wRec) errors.push(`GEDCOM @${famId}@: dangling WIFE @${wife}@`);
        else if (!wRec.children.some((c) => c.tag === 'FAMS' && c.value.replace(/@/g, '') === famId)) {
          errors.push(`GEDCOM @${famId}@: WIFE @${wife}@ missing FAMS @${famId}@`);
        }
      }
      for (const chId of chils) {
        const cRec = gedIndis.get(chId);
        if (!cRec) errors.push(`GEDCOM @${famId}@: dangling CHIL @${chId}@`);
        else if (!cRec.children.some((c) => c.tag === 'FAMC' && c.value.replace(/@/g, '') === famId)) {
          errors.push(`GEDCOM @${famId}@: CHIL @${chId}@ missing FAMC @${famId}@`);
        }
      }

      const marrNode = fam.children.find((c) => c.tag === 'MARR');
      const marrDateStr = marrNode?.children.find((c) => c.tag === 'DATE')?.value || '';
      if (marrNode) {
        const marrNote = marrNode.children.find((c) => c.tag === 'NOTE')?.value || '';
        if (marrNote.includes('[GPS: VERIFIED]') && !marrNode.children.some((c) => c.tag === 'SOUR')) {
          errors.push(`GEDCOM @${famId}@ MARR: marked [GPS: VERIFIED] without SOUR citation`);
        }
      }

      // Chronology checks inside each family
      const husbD = husb ? dossiers.get(husb)?.data : null;
      const wifeD = wife ? dossiers.get(wife)?.data : null;
      const marrDate = parseFlexibleDate(marrDateStr);

      if (marrDate) {
        for (const [roleLabel, spD] of [['Husband', husbD], ['Wife', wifeD]]) {
          if (!spD) continue;
          const spBirth = parseFlexibleDate(spD.birth_date);
          const spDeath = parseFlexibleDate(spD.death_date);
          if (spBirth) {
            const minAge = (marrDate.minMs - spBirth.maxMs) / MS_PER_YEAR;
            const maxAge = (marrDate.maxMs - spBirth.minMs) / MS_PER_YEAR;
            if (maxAge < 12) {
              errors.push(`Chronology (@${famId}@): ${roleLabel} ${spD.id} age at marriage (${marrDateStr}) is under 12 years`);
            } else if (minAge < 15) {
              warnings.push(`Chronology (@${famId}@): ${roleLabel} ${spD.id} young at marriage (${minAge.toFixed(1)}y)`);
            }
          }
          if (spDeath && spDeath.maxMs < marrDate.minMs) {
            errors.push(`Chronology (@${famId}@): ${roleLabel} ${spD.id} died (${spD.death_date}) before marriage (${marrDateStr})`);
          }
        }
      }

      for (const chId of chils) {
        const chD = dossiers.get(chId)?.data;
        if (!chD) continue;
        const chBirth = parseFlexibleDate(chD.birth_date);
        if (!chBirth) continue;

        if (marrDate && chBirth.maxMs < marrDate.minMs) {
          info.push(`Note (@${famId}@): child ${chId} (${chD.given_name}, ${chD.birth_date}) born before parents' marriage (${marrDateStr}) — matches known family history.`);
        }

        if (husbD) {
          const fBirth = parseFlexibleDate(husbD.birth_date);
          const fDeath = parseFlexibleDate(husbD.death_date);
          if (fBirth) {
            const minAge = (chBirth.minMs - fBirth.maxMs) / MS_PER_YEAR;
            const maxAge = (chBirth.maxMs - fBirth.minMs) / MS_PER_YEAR;
            if (maxAge < 13 || minAge > 85) {
              errors.push(`Chronology (${chId}): father ${husbD.id} age at child birth out of bounds (${minAge.toFixed(1)}..${maxAge.toFixed(1)}y)`);
            } else if (minAge < 16 || maxAge > 65) {
              warnings.push(`Chronology (${chId}): father ${husbD.id} unusual age at child birth (${minAge.toFixed(1)}..${maxAge.toFixed(1)}y)`);
            }
          }
          if (fDeath && fDeath.maxMs + 366 * MS_PER_DAY < chBirth.minMs) {
            errors.push(`Chronology (${chId}): father ${husbD.id} died (${husbD.death_date}) more than 1 year before child birth (${chD.birth_date})`);
          }
        }

        if (wifeD) {
          const mBirth = parseFlexibleDate(wifeD.birth_date);
          const mDeath = parseFlexibleDate(wifeD.death_date);
          if (mBirth) {
            const minAge = (chBirth.minMs - mBirth.maxMs) / MS_PER_YEAR;
            const maxAge = (chBirth.maxMs - mBirth.minMs) / MS_PER_YEAR;
            if (maxAge < 12 || minAge > 58) {
              errors.push(`Chronology (${chId}): mother ${wifeD.id} age at child birth out of bounds (${minAge.toFixed(1)}..${maxAge.toFixed(1)}y)`);
            } else if (minAge < 15 || maxAge > 48) {
              warnings.push(`Chronology (${chId}): mother ${wifeD.id} unusual age at child birth (${minAge.toFixed(1)}..${maxAge.toFixed(1)}y)`);
            }
          }
          if (mDeath && mDeath.maxMs < chBirth.minMs) {
            errors.push(`Chronology (${chId}): mother ${wifeD.id} died (${wifeD.death_date}) before child birth (${chD.birth_date})`);
          }
        }
      }
    }
  }

  // 4. Individual lifespan checks
  for (const [id, dossier] of dossiers.entries()) {
    const d = dossier.data;
    const b = parseFlexibleDate(d.birth_date);
    const de = parseFlexibleDate(d.death_date);
    if (b && de) {
      if (de.maxMs < b.minMs) {
        errors.push(`Chronology (${id}): death_date (${d.death_date}) is earlier than birth_date (${d.birth_date})`);
      } else {
        const minLife = (de.minMs - b.maxMs) / MS_PER_YEAR;
        const maxLife = (de.maxMs - b.minMs) / MS_PER_YEAR;
        if (minLife > 115) {
          errors.push(`Chronology (${id}): impossible lifespan (${minLife.toFixed(1)} years)`);
        } else if (maxLife > 100) {
          warnings.push(`Chronology (${id}): lifespan exceeds 100 years (${maxLife.toFixed(1)}y)`);
        }
      }
    }
  }

  // Print structured validation report
  console.log('=== GENEALOGY TREE & GPS VALIDATION REPORT ===');
  console.log(`Dossiers (people/*.md): ${dossiers.size}`);
  console.log(`GEDCOM Individuals:     ${gedIndiCount}`);
  console.log(`GEDCOM Families:        ${gedFamCount}`);
  console.log(`Evidence Source Files:  ${existingSourceFiles.size}`);
  console.log(`Linked Photos Checked:  ${totalLinkedPhotos}`);
  console.log(
    `GPS Status Counts:      VERIFIED=${statusCounts.VERIFIED}, FAMILY_LORE=${statusCounts.FAMILY_LORE}, HYPOTHESIS=${statusCounts.HYPOTHESIS}, REJECTED=${statusCounts.REJECTED}`
  );
  console.log('');

  if (info.length > 0) {
    console.log(`INFO (${info.length}):`);
    for (const msg of info) console.log(`  [i] ${msg}`);
    console.log('');
  }

  if (warnings.length > 0) {
    console.log(`WARNINGS (${warnings.length}):`);
    for (const msg of warnings) console.log(`  [!] ${msg}`);
    console.log('');
  }

  if (errors.length > 0) {
    console.log(`ERRORS (${errors.length}):`);
    for (const msg of errors) console.log(`  [X] ${msg}`);
    console.log('\nVALIDATION FAILED.');
    process.exitCode = 1;
  } else {
    console.log('ERRORS (0): None.');
    console.log('VALIDATION PASSED.');
    process.exitCode = 0;
  }
}

runValidation();
