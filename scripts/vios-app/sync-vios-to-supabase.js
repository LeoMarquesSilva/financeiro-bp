/**
 * STANDALONE ESM — Copie este arquivo para DENTRO do vios-app no servidor
 * (ex.: vios-app/ProcessoCompleto/sync-vios-to-supabase.js).
 *
 * Use este se o vios-app for todo em JS com import/export (ESM).
 * - runSync(filePath): Processo Completo (pessoas) — espera .xlsx
 * - runSyncTimeSheets(filePath): relatório de horas (timesheets) — espera .xlsx/.csv
 * - runSyncRelatorioFinanceiro(filePathOuCsvString, { mode }): parcelas — replace (padrão) ou upsert (não apaga CIs ausentes)
 * - runSyncRelatorioFinanceiroItens(filePathOuCsvString): relatório de itens (financeiro_parcelas_itens, sync replace) — espera .csv ou string CSV; requer ci_titulo em financeiro_parcelas
 * - runSyncPessoas(filePathOuCsvString): relatório de clientes/pessoas (pessoas) — espera .csv ou string CSV
 * - runSyncTarefasFechamento(filePath): Tarefas.csv VIOS → sp_tarefas_fechamento
 *   (9 tarefas Fechamento; upsert por CI, sem apagar o que não veio no CSV)
 *
 * No vios-app:
 *   1. npm install dotenv xlsx @supabase/supabase-js
 *   2. .env com: VITE_SUPABASE_URL=... e VITE_SUPABASE_ANON_KEY=...
 *   3. Ex.: import { runSync, runSyncTimeSheets, runSyncRelatorioFinanceiro } from './sync-vios-to-supabase.js';
 *
 * Se o projeto não tiver "type": "module" no package.json, use a extensão .mjs
 * (renomeie este arquivo para .mjs) ou use o sync-vios-to-supabase.cjs com require.
 */
 
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';
 
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
 
const possibleEnv = [
  path.join(__dirname, '.env'),
  path.join(__dirname, '..', '.env'),
  path.join(process.cwd(), '.env'),
].find((p) => fs.existsSync(p));
if (possibleEnv) {
  dotenv.config({ path: possibleEnv });
}

/**
 * VIOS exporta CSV em Windows-1252 / ISO-8859-1. Ler como UTF-8 gera U+FFFD () e perde acentos.
 * @param {Buffer} buffer
 * @returns {string}
 */
export function decodeViosCsvBuffer(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.toString('utf8');
  }
  return buf.toString('latin1');
}

/** Lê arquivo CSV do VIOS com encoding correto. */
export function decodeViosCsvFile(filePath) {
  return decodeViosCsvBuffer(fs.readFileSync(filePath));
}

/**
 * Abre um relatório do VIOS em .xlsx ou .csv (Windows-1252, separador ; , ou tab) como workbook do SheetJS.
 * No CSV os valores ficam como texto (raw): datas e valores em formato BR são convertidos por quem lê a linha.
 */
export function readViosWorkbook(filePath) {
  if (path.extname(filePath).toLowerCase() !== '.csv') {
    return XLSX.readFile(filePath, { cellDates: true, raw: true });
  }
  const text = decodeViosCsvFile(filePath).replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const semi = (firstLine.match(/;/g) || []).length;
  const comma = (firstLine.match(/,/g) || []).length;
  const tab = (firstLine.match(/\t/g) || []).length;
  let delim = ';';
  if (tab > semi && tab > comma) delim = '\t';
  else if (comma > semi) delim = ',';
  const workbook = XLSX.read(text, { type: 'string', FS: delim, cellDates: true, raw: true });
  // O VIOS escreve alguns campos como fórmula de texto do Excel (ex.: CI ="61268"): fica só o valor.
  for (const nome of workbook.SheetNames) {
    const sheet = workbook.Sheets[nome];
    for (const endereco of Object.keys(sheet)) {
      const cell = sheet[endereco];
      if (endereco.startsWith('!') || !cell || typeof cell.v !== 'string') continue;
      const formula = cell.v.match(/^="([\s\S]*)"$/);
      if (formula) {
        cell.v = formula[1].replace(/""/g, '"');
        cell.w = cell.v;
      }
    }
  }
  return workbook;
}

/**
 * Normaliza texto para UTF-8 NFC após decode latin1.
 * Corrige mojibake residual (UTF-8 interpretado como latin1: Ã£, Ã§, etc.).
 */
export function normalizeViosText(str) {
  if (str == null || typeof str !== 'string') return '';
  let s = String(str).trim();
  if (!s) return '';
  if (s.includes('\uFFFD')) {
    return s;
  }
  if (/Ã./.test(s)) {
    try {
      const fixed = Buffer.from(s, 'latin1').toString('utf8');
      if (!fixed.includes('\uFFFD')) s = fixed;
    } catch {
      /* mantém original */
    }
  }
  return s.normalize('NFC');
}

/** @deprecated Use normalizeViosText */
export function normalizeClienteNFC(str) {
  return normalizeViosText(str);
}

// ========== CONFIGURAÇÃO (compatível com n8n: "Grupo do Cliente" + "Cliente") ==========
const SHEET_NAME = null;
const COLUMN_MAP = {
  grupo_cliente: ['grupo do cliente', 'grupo cliente', 'grupo_cliente'],
  razao_social: ['cliente', 'razão social', 'razao social', 'nome', 'empresa'],
  cnpj: ['cnpj', 'cnpj/cpf', 'cpf/cnpj'],
  qtd_processos: [
    'processos',
    'qtd processos',
    'quantidade processos',
    'nº processos',
    'numero processos',
    'n. processos',
    'nº de processos',
    'numero de processos',
    'quantidade',
    'qtd',
    'qtde',
    'qtde processos',
    'total processos',
    'total de processos',
    'quantidade de processos',
  ],
  horas_total: [
    'horas',
    'horas total',
    'total horas',
    'horas totais',
    'carga horária',
    'total de horas',
    'carga horaria',
    'horas total',
    'total horas em decimal',
    'tempo total',
    'soma horas',
  ],
};
const ANOS_COLUNAS = [2024, 2023, 2022, 2021];
 
/**
 * Tabela dinâmica no Excel: Linhas = Grupo do Cliente, Colunas = Situação do Processo, Valores = Contagem de CI.
 * Valores exatos da coluna "Situação do Processo" (como aparecem nas colunas da dinâmica):
 */
const SITUACAO_EXATA = [
  ['arquivado', 'arquivado'],
  ['arquivado definitivamente', 'arquivado_definitivamente'],
  ['arquivado provisoriamente', 'arquivado_provisoriamente'],
  ['ativo', 'ativo'],
  ['encerrado - ex-cliente', 'ex_cliente'],
  ['suspenso', 'suspenso'],
];
// Só usados quando o valor NÃO bate exatamente com SITUACAO_EXATA (ex.: variações com espaço/acento).
// "Ativo" não tem alias: contamos só valor exato "Ativo", para bater com a tabela dinâmica do Excel.
const SITUACAO_ALIASES = {
  arquivado: ['arquivado'],
  arquivado_definitivamente: ['arquivado definitivamente', 'definitivamente'],
  arquivado_provisoriamente: ['arquivado provisoriamente', 'provisoriamente'],
  ex_cliente: ['encerrado - ex-cliente', 'encerrado - ex cliente', 'ex-cliente', 'ex cliente'],
  encerrado: ['encerrado'],
  suspenso: ['suspenso'],
};
 
function normalizarSituacao(val) {
  if (val == null || val === '') return null;
  const s = String(val)
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\u2013|\u2014/g, '-');
  for (const [exata, col] of SITUACAO_EXATA) {
    if (s === exata) return col;
  }
  for (const [col, aliases] of Object.entries(SITUACAO_ALIASES)) {
    if (aliases.some((a) => s.includes(a) || a.includes(s))) return col;
  }
  return null;
}
 
function parseNumber(val) {
  if (val == null || val === '') return null;
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const s = String(val).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
}
 
/**
 * Parse para a coluna "Total de Horas em decimal": valor já em HORAS DECIMAIS (ex.: 0.25 = 15min, 2.1 = 2h06).
 * Grava como está. Na view, total_horas = SUM(total_horas_decimal) — sem dividir por 24.
 */
function parseDecimalHoursColumn(val) {
  if (val == null || val === '') return null;
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (val instanceof Date) {
    return val.getHours() + val.getMinutes() / 60 + val.getSeconds() / 3600;
  }
  const s = String(val).trim().replace(/\s/g, '');
  if (!s) return null;
  if (/\./.test(s) && /,/.test(s)) {
    const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? null : n;
  }
  const n = parseFloat(s.replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

/**
 * Parse para horas (coluna não-decimal): aceita segundos, HH:MM:SS, fração de dia, etc.
 */
function parseDecimalHours(val) {
  if (val == null || val === '') return null;
  if (typeof val === 'number' && !Number.isNaN(val)) {
    if (Number.isInteger(val) && val >= 60 && val <= 86400) return val / 3600;
    if (val > 86400) return val / 3600;
    return val;
  }
  if (val instanceof Date) {
    return val.getHours() + val.getMinutes() / 60 + val.getSeconds() / 3600;
  }
  const s = String(val).trim().replace(/\s/g, '');
  if (!s) return null;
  if (/\./.test(s) && /,/.test(s)) {
    const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? null : n;
  }
  const n = parseFloat(s.replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}
 
/**
 * Converte "Total de Horas" do TimeSheets para horas decimais.
 * Aceita: número (horas decimais), "HH:MM:SS", "HH:MM", serial Excel (fração de dia) ou segundos (inteiro 60..86400).
 * Regra: inteiro em [60, 86400] = segundos (ex.: 37260 → 10:21:00 → 10,35 h); valor < 1 = fração de dia (×24).
 */
function parseHorasTimeSheet(val) {
  if (val == null || val === '') return null;
  if (typeof val === 'number') {
    if (Number.isNaN(val)) return null;
    if (val >= 0 && val < 1) return val * 24;
    if (Number.isInteger(val) && val >= 60 && val <= 86400) return val / 3600;
    if (val > 86400) return val / 3600;
    return val;
  }
  const s = String(val).trim();
  const match = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (match) {
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10) || 0;
    const seg = match[3] != null ? parseInt(match[3], 10) || 0 : 0;
    return h + m / 60 + seg / 3600;
  }
  const num = parseFloat(s.replace(',', '.'));
  return Number.isNaN(num) ? null : num;
}
 
/** Converte valor da célula (Data) para string ISO YYYY-MM-DD. Aceita Date, serial Excel ou string. */
function parseDateToISO(val) {
  if (val == null || val === '') return null;
  if (val instanceof Date) {
    const y = val.getFullYear(), m = String(val.getMonth() + 1).padStart(2, '0'), d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number') {
    const date = new Date((val - 25569) * 86400 * 1000);
    return date.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const br = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  const iso = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/.exec(s);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  return null;
}

/** Data DD/MM/YYYY → YYYY-MM-DD. 00/00/0000 ou vazio → null. */
function parseDateBR(val) {
  if (val == null || val === '') return null;
  const s = String(val).trim();
  if (!s || s === '00/00/0000') return null;
  const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** Valor BR (9.939,84) → número. */
function parseValorBR(val) {
  if (val == null || val === '') return null;
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const s = String(val).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
}

function normalizeCnpj(val) {
  if (val == null || val === '') return null;
  const digits = String(val).replace(/\D/g, '');
  return digits.length >= 14 ? digits.slice(0, 14) : digits.length > 0 ? digits : null;
}
 
/**
 * Match de cabeçalho por aliases.
 * NÃO usa `alias.includes(h)` para h curto (ex.: "ci") — isso fazia
 * "total de horas em decimal".includes("ci") === true e mapeava horas → coluna CI.
 */
function stripHeaderAccents(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\uFFFD/g, '');
}

function findColumnIndex(headerRow, aliases) {
  const normalized = headerRow.map((h) => stripHeaderAccents(h != null ? String(h).trim() : ''));
  for (const alias of aliases) {
    const a = stripHeaderAccents(alias);
    if (!a) continue;
    let idx = normalized.findIndex((h) => h === a);
    if (idx >= 0) return idx;
    idx = normalized.findIndex((h) => h.length > 0 && h.includes(a));
    if (idx >= 0) return idx;
    // Alias contém o cabeçalho só se o cabeçalho for razoavelmente específico (≥ 4 chars)
    idx = normalized.findIndex((h) => h.length >= 4 && a.includes(h));
    if (idx >= 0) return idx;
  }
  return -1;
}
 
/** Coluna "Cliente" (razão social): deve ser o cabeçalho exato "Cliente", não "Grupo do Cliente". */
function findClienteColumnIndex(headerRow) {
  const normalized = headerRow.map((h) => (h != null ? String(h).toLowerCase().trim() : ''));
  const exact = normalized.findIndex((h) => h === 'cliente');
  if (exact >= 0) return exact;
  return normalized.findIndex((h) => h === 'razão social' || h === 'razao social' || h === 'nome' || h === 'empresa');
}
 
function buildColumnIndexes(headerRow) {
  const normalized = headerRow.map((h) => (h != null ? String(h).trim() : ''));
  const indexes = {
    grupo_cliente: findColumnIndex(headerRow, COLUMN_MAP.grupo_cliente),
    razao_social: findClienteColumnIndex(headerRow),
    cnpj: findColumnIndex(headerRow, COLUMN_MAP.cnpj),
    qtd_processos: findColumnIndex(headerRow, COLUMN_MAP.qtd_processos),
    horas_total: findColumnIndex(headerRow, COLUMN_MAP.horas_total),
  };
  indexes.horas_por_ano = {};
  for (const year of ANOS_COLUNAS) {
    const idx = normalized.findIndex((h) => h === String(year) || h === `Horas ${year}` || h === year);
    if (idx >= 0) indexes.horas_por_ano[year] = idx;
  }
  const normHeader = headerRow.map((h) => (h != null ? String(h).toLowerCase().trim().replace(/\s+/g, ' ') : ''));
  const idxSituacaoExato = normHeader.findIndex((h) => h === 'situação do processo' || h === 'situacao do processo');
  indexes.situacao_processo = idxSituacaoExato >= 0 ? idxSituacaoExato : findColumnIndex(headerRow, ['situação do processo', 'situacao do processo', 'situação processo', 'situacao processo']);
  return indexes;
}
 
function rowToRecord(row, indexes) {
  // "Cliente" = razão social da empresa (cada linha = 1 empresa/CNPJ)
  const razao_social = indexes.razao_social >= 0 ? String(row[indexes.razao_social] || '').trim() : '';
  // "Grupo do Cliente" = grupo ao qual a empresa pertence (1 grupo pode ter várias empresas/CNPJs)
  const grupo = indexes.grupo_cliente >= 0 ? String(row[indexes.grupo_cliente] || '').trim() : '';
  if (!razao_social) return null;
  const cnpjRaw = indexes.cnpj >= 0 ? row[indexes.cnpj] : null;
  const cnpj = normalizeCnpj(cnpjRaw);
  const qtd_processos = indexes.qtd_processos >= 0 ? parseNumber(row[indexes.qtd_processos]) : null;
  const rawHoras = indexes.horas_total >= 0 ? row[indexes.horas_total] : null;
  const horas_total =
    rawHoras != null && rawHoras !== ''
      ? parseNumber(rawHoras) ?? parseDecimalHours(rawHoras) ?? parseHorasTimeSheet(rawHoras)
      : null;
  const horas_por_ano = {};
  for (const [year, colIdx] of Object.entries(indexes.horas_por_ano)) {
    const val = parseNumber(row[colIdx]);
    if (val != null && val > 0) horas_por_ano[year] = val;
  }
  const horasPorAnoOrNull = Object.keys(horas_por_ano).length > 0 ? horas_por_ano : null;
  return {
    grupo_cliente: grupo || null,
    razao_social,
    cnpj,
    qtd_processos: qtd_processos != null ? Math.max(0, Math.round(qtd_processos)) : null,
    horas_total: horas_total != null ? Math.max(0, horas_total) : null,
    horas_por_ano: horasPorAnoOrNull,
  };
}
 
/** Coluna "Grupo do Cliente": só cabeçalhos que contêm "grupo" e "cliente". */
function findProcessosGrupoClienteIndex(norm) {
  return norm.findIndex((h) => (h.includes('grupo') && h.includes('cliente')));
}

/** Coluna "Cliente": cabeçalho exato "cliente" ou "razão social", excluindo "grupo do cliente". */
function findProcessosClienteIndex(norm) {
  const exact = norm.findIndex((h) => h === 'cliente');
  if (exact >= 0) return exact;
  return norm.findIndex((h) => (h === 'razao social' || h === 'razão social') && !h.includes('grupo'));
}

/** Coluna "Ação": cabeçalho exato; senão o que começa com "ação" (fora "ação data do cadastro"). Não pega "Valor da Ação" nem "Situação". */
function findProcessosAcaoIndex(norm) {
  const exact = norm.findIndex((h) => h === 'ação' || h === 'acao');
  if (exact >= 0) return exact;
  return norm.findIndex((h) => (h.startsWith('ação') || h.startsWith('acao')) && !h.includes('data'));
}

/** Colunas "Valor da Ação" e "Valor da ação atualizado". */
function findProcessosValorAcaoIndex(norm, atualizado) {
  return norm.findIndex(
    (h) => (h.includes('valor da ação') || h.includes('valor da acao')) && h.includes('atualizad') === atualizado,
  );
}

/** Coluna "Observações (síntese do processo)" (ou só "Observações"). */
function findProcessosObservacoesIndex(norm) {
  const sintese = norm.findIndex((h) => h.includes('síntese do processo') || h.includes('sintese do processo'));
  if (sintese >= 0) return sintese;
  return norm.findIndex((h) => h.startsWith('observações') || h.startsWith('observacoes'));
}

/** Índices de colunas para ProcessoCompleto (XLSX). Cliente = coluna obrigatória. */
function buildProcessosCompletoColumnIndexes(headerRow) {
  const norm = headerRow.map((h) => (h != null ? String(h).toLowerCase().trim().replace(/\s+/g, ' ') : ''));
  const find = (aliases) => {
    for (const a of aliases) {
      const i = norm.findIndex((h) => h.length >= a.length && h.includes(a));
      if (i >= 0) return i;
    }
    return -1;
  };
  const findExact = (aliases) => {
    for (const a of aliases) {
      const i = norm.indexOf(a);
      if (i >= 0) return i;
    }
    return -1;
  };
  const findExactThenIncludes = (exact, includes) => {
    const i = findExact(exact);
    return i >= 0 ? i : find(includes);
  };
  return {
    ci: find(['ci']),
    grupo_cliente: findProcessosGrupoClienteIndex(norm),
    departamento: find(['departamento']),
    area: find(['área', 'area']),
    advogado_responsavel: find(['advogado responsável', 'advogado responsavel']),
    cliente: findProcessosClienteIndex(norm),
    acao: findProcessosAcaoIndex(norm),
    valor_acao: findProcessosValorAcaoIndex(norm, false),
    valor_acao_atualizado: findProcessosValorAcaoIndex(norm, true),
    acao_data_cadastro: find([
      'ação data do cadastro',
      'acao data do cadastro',
      'ação data cadastro',
      'ação - data do cadastro',
      'acao - data do cadastro',
    ]),
    data_cadastro: find(['data do cadastro', 'data cadastro']),
    fase_processual: findExactThenIncludes(
      ['fase processual', 'fase', 'fase do processo', 'fase atual'],
      ['fase processual', 'fase do processo', 'fase'],
    ),
    vinculo: findExact(['vínculo', 'vinculo', 'tipo de vínculo', 'tipo de vinculo']),
    nro_cnj: find(['n.° cnj', 'n. cnj', 'nro cnj', 'numero cnj']),
    processo_encerrado: find(['processo encerrado']),
    situacao_processo: find(['situação do processo', 'situacao do processo']),
    motivo_encerramento: find(['motivo de encerramento', 'motivo encerramento']),
    etiquetas: find(['etiquetas']),
    data_encerramento: find(['data do encerramento', 'data encerramento']),
    observacoes: findProcessosObservacoesIndex(norm),
  };
}

function rowToProcessosCompletoRecord(row, idx) {
  const cliente = idx.cliente >= 0 ? normalizeViosText(String(row[idx.cliente] ?? '')) : '';
  if (!cliente) return null;
  const trim = (i) => {
    if (i < 0 || row[i] == null) return null;
    const text = normalizeViosText(String(row[i]));
    return text !== '' ? text : null;
  };
  // Célula numérica vem como número; texto vem como "R$ 1.234,56".
  const valor = (i) => (i < 0 ? null : parseValorBR(typeof row[i] === 'string' ? row[i].replace(/R\$/gi, '') : row[i]));
  const dataCadastro = idx.data_cadastro >= 0 ? parseDateToISO(row[idx.data_cadastro]) || (idx.data_cadastro >= 0 && row[idx.data_cadastro] ? parseDateBR(row[idx.data_cadastro]) : null) : null;
  const dataEncerramento = idx.data_encerramento >= 0 ? parseDateToISO(row[idx.data_encerramento]) || parseDateBR(row[idx.data_encerramento]) : null;
  return {
    ci: trim(idx.ci),
    grupo_cliente: trim(idx.grupo_cliente),
    departamento: trim(idx.departamento),
    area: trim(idx.area),
    advogado_responsavel: trim(idx.advogado_responsavel),
    cliente,
    acao: trim(idx.acao),
    valor_acao: valor(idx.valor_acao),
    valor_acao_atualizado: valor(idx.valor_acao_atualizado),
    acao_data_cadastro: trim(idx.acao_data_cadastro),
    data_cadastro: dataCadastro,
    fase_processual: trim(idx.fase_processual),
    vinculo: trim(idx.vinculo),
    nro_cnj: trim(idx.nro_cnj),
    processo_encerrado: trim(idx.processo_encerrado),
    situacao_processo: trim(idx.situacao_processo),
    motivo_encerramento: trim(idx.motivo_encerramento),
    etiquetas: trim(idx.etiquetas),
    data_encerramento: dataEncerramento,
    // Só vai quando o relatório tem a coluna: relatório antigo não apaga a síntese já gravada.
    ...(idx.observacoes >= 0 ? { observacoes: trim(idx.observacoes) } : {}),
  };
}

/**
 * Sincroniza o relatório ProcessoCompleto (.xlsx ou .csv do VIOS) para a tabela processos_completo (uma linha por processo).
 * Usa upsert por CI; duplicatas no mesmo arquivo são removidas por CI (fica a última). Chama processos_completo_vinculacao_pessoa().
 * @param {string} filePath - Caminho absoluto do arquivo Processos Completo (.xlsx ou .csv)
 * @returns {Promise<{ upserted: number, errors: number }>}
 */
export async function runSync(filePath) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env do vios-app.');
  }

  console.log('[Sync Supabase] ProcessoCompleto:', filePath);
  let workbook;
  try {
    workbook = readViosWorkbook(filePath);
  } catch (err) {
    throw new Error('Erro ao abrir o arquivo: ' + err.message);
  }

  const sheet = SHEET_NAME && workbook.Sheets[SHEET_NAME]
    ? workbook.Sheets[SHEET_NAME]
    : workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('Nenhuma aba encontrada no arquivo.');

  const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  if (data.length < 2) throw new Error('Planilha sem dados (cabeçalho + pelo menos uma linha).');

  const headerRow = data[0];
  const indexes = buildProcessosCompletoColumnIndexes(headerRow);
  if (indexes.cliente < 0) {
    throw new Error('Coluna Cliente não encontrada no ProcessoCompleto.');
  }
  for (const [campo, label] of [
    ['fase_processual', 'Fase Processual'],
    ['vinculo', 'Vínculo'],
    ['valor_acao', 'Valor da Ação'],
    ['valor_acao_atualizado', 'Valor da ação atualizado'],
    ['observacoes', 'Observações (síntese do processo)'],
  ]) {
    if (indexes[campo] < 0) {
      console.warn(`[Sync Supabase] processos_completo: coluna "${label}" ausente no relatório VIOS — ${campo} ficará vazio.`);
    }
  }

  const rows = [];
  for (let i = 1; i < data.length; i++) {
    const rec = rowToProcessosCompletoRecord(data[i], indexes);
    if (rec) rows.push(rec);
  }

  // Uma linha por CI: evita "ON CONFLICT DO UPDATE cannot affect row a second time" no mesmo lote.
  const byCi = new Map();
  for (const r of rows) {
    byCi.set(String(r.ci ?? ''), r);
  }
  // CI é só dígitos: outro formato (ex.: ="61268" do CSV) faria o upsert criar linhas novas em vez de atualizar.
  const ciInvalido = [...byCi.values()].filter((r) => !/^\d+$/.test(String(r.ci ?? '')));
  if (ciInvalido.length > Math.max(10, byCi.size * 0.01)) {
    throw new Error(
      `processos_completo: ${ciInvalido.length} CIs fora do padrão (ex.: ${ciInvalido.slice(0, 3).map((r) => r.ci).join(', ')}) — sync abortado para não duplicar a tabela.`
    );
  }
  if (ciInvalido.length) {
    console.warn('[Sync Supabase] processos_completo: ignorando CIs fora do padrão:', ciInvalido.map((r) => r.ci).join(', '));
    for (const r of ciInvalido) byCi.delete(String(r.ci ?? ''));
  }
  const rowsDedup = [...byCi.values()];
  if (rowsDedup.length < rows.length) {
    console.log('[Sync Supabase] processos_completo duplicatas removidas por CI:', rows.length, '->', rowsDedup.length);
  }

  console.log('[Sync Supabase] processos_completo | Linhas válidas:', rowsDedup.length);
  const supabase = createClient(url, key);

  let upserted = 0;
  let errors = 0;
  const BATCH = 200;
  // Banco sem a coluna observacoes (migração 20261104120000 ainda não rodou): segue sem a síntese em vez de falhar tudo.
  let semObservacoes = false;
  const semSintese = (lote) => lote.map(({ observacoes: _observacoes, ...resto }) => resto);
  for (let i = 0; i < rowsDedup.length; i += BATCH) {
    const chunk = rowsDedup.slice(i, i + BATCH);
    let { error } = await supabase
      .from('processos_completo')
      .upsert(semObservacoes ? semSintese(chunk) : chunk, { onConflict: 'ci' });
    if (error && !semObservacoes && error.message.includes('observacoes')) {
      console.warn('[Sync Supabase] processos_completo: a coluna observacoes não existe no banco (rode a migração 20261104120000) — seguindo sem a síntese.');
      semObservacoes = true;
      ({ error } = await supabase.from('processos_completo').upsert(semSintese(chunk), { onConflict: 'ci' }));
    }
    if (error) {
      console.error('[Sync Supabase] processos_completo upsert error:', error.message);
      errors++;
    } else {
      upserted += chunk.length;
    }
  }

  const { data: vinculados, error: errVinc } = await supabase.rpc('processos_completo_vinculacao_pessoa');
  if (errVinc) console.warn('[Sync Supabase] Aviso vinculação processos_completo:', errVinc.message);
  else console.log('[Sync Supabase] processos_completo vinculação:', vinculados ?? 0, 'linhas.');

  console.log('[Sync Supabase] processos_completo | Upserted:', upserted, '| Erros:', errors);
  return { upserted, errors };
}
 
// ========== TimeSheets (relatório de horas: todas as colunas da tabela timesheets) ==========
const TIMESHEETS_COLUMNS = {
  ci: ['ci'],
  data: ['data', 'date', 'data lançamento', 'data lançamento'],
  cobrar: ['cobrar'],
  grupo_cliente: ['grupo cliente', 'grupo do cliente', 'grupo_cliente'],
  cliente: ['cliente', 'razão social', 'razao social'],
  parte_contraria: ['parte contrária', 'parte contraria'],
  area: ['área', 'area'],
  nro_processo: ['nro processo', 'nro_processo', 'numero processo', 'processo'],
  origem: ['origem'],
  ci_atendimento_processo: ['ci do atendimento/processo', 'ci atendimento processo', 'ci atendimento'],
  pasta_interna_processo: ['pasta interna - processo', 'pasta interna processo', 'pasta interna'],
  pasta_contrato: ['pasta - contrato', 'pasta contrato'],
  colaborador: ['colaborador'],
  tipo_apontamento: ['tipo apontamento', 'tipo de apontamento'],
  tipo_tarefa: ['tipo tarefa', 'tipo de tarefa', 'tipo da tarefa'],
  descricao: ['descrição', 'descricao'],
  hora_inicial: ['hora inicial', 'hora inicial'],
  hora_final: ['hora final', 'hora final'],
  // Ordem importa: aliases longos primeiro; NÃO usar só "em decimal" / "horas" (pega coluna errada).
  // VIOS atual: "Horas Apontadas" / "Horas Apontadas em decimal" (antes: "Total de Horas").
  total_horas: [
    'horas apontadas em decimal',
    'total de horas em decimal',
    'total horas em decimal',
    'horas apontadas',
    'total de horas',
    'total horas',
    'horas totais',
    'total_horas',
  ],
  total_horas_decimal: [
    'horas apontadas em decimal',
    'total de horas em decimal',
    'total horas em decimal',
    'total horas decimal',
  ],
  valor_hora: ['valor da hora', 'valor hora', 'valor/hora'],
  valor_total: ['valor total', 'valor total'],
  contrato: ['contrato'],
};

/** Limite: apontamento individual > isto é tratado como valor suspeito (ex.: CI na coluna de horas). */
const TIMESHEET_HORAS_ABSURDO = 100;
 
/** Normaliza cabeçalho para match: strip HTML, acentos e colapsa espaços. */
function normalizeTimeSheetsHeader(headerRow) {
  return headerRow.map((h) => {
    if (h == null) return '';
    return String(h)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\uFFFD/g, '');
  });
}

/**
 * Lê TimeSheets (.csv VIOS com ; + latin1, ou .xlsx) → matriz [header, ...rows].
 * Se as primeiras linhas forem título/vazio, procura a linha de cabeçalho real.
 */
function readTimeSheetsMatrix(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  let data;
  if (ext === '.csv') {
    const text = decodeViosCsvFile(filePath);
    const firstLine = (text.split(/\r?\n/).find((l) => l.trim()) || '').replace(/^\uFEFF/, '');
    const semi = (firstLine.match(/;/g) || []).length;
    const comma = (firstLine.match(/,/g) || []).length;
    const tab = (firstLine.match(/\t/g) || []).length;
    let delim = ';';
    if (tab > semi && tab > comma) delim = '\t';
    else if (comma > semi) delim = ',';
    const workbook = XLSX.read(text, {
      type: 'string',
      FS: delim,
      cellDates: true,
      raw: true,
    });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error('Nenhuma aba encontrada no TimeSheets CSV.');
    data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
    console.log(
      '[Sync Supabase] TimeSheets CSV: delim=',
      JSON.stringify(delim),
      '| colunas na 1ª linha=',
      (data[0] || []).length,
    );
  } else {
    const workbook = XLSX.readFile(filePath, { cellDates: true, raw: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error('Nenhuma aba encontrada no TimeSheets.');
    data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  }

  // VIOS às vezes coloca título antes do cabeçalho — achar linha com Data + Cliente + Horas.
  const headerAt = findTimeSheetsHeaderRowIndex(data);
  if (headerAt > 0) {
    console.log('[Sync Supabase] TimeSheets: cabeçalho na linha', headerAt + 1, '(ignorando', headerAt, 'linha(s) acima)');
    data = data.slice(headerAt);
  }
  return data;
}

/** Índice da linha que parece cabeçalho do relatório de horas. */
function findTimeSheetsHeaderRowIndex(data) {
  const maxScan = Math.min(15, data.length);
  for (let i = 0; i < maxScan; i++) {
    const norm = normalizeTimeSheetsHeader(data[i] || []);
    const hasData = norm.some((h) => h === 'data' || h.startsWith('data '));
    const hasCliente = norm.some((h) => h === 'cliente' || h === 'razao social');
    const hasHoras = norm.some((h) => h.includes('hora'));
    if (hasData && hasCliente && hasHoras) return i;
    // Cabeçalho numa única célula (CSV sem split) — não conta como válido aqui
  }
  return 0;
}
 
/**
 * Coluna "Horas Apontadas em decimal" / "Total de Horas em decimal" (preferencial).
 */
function findTotalHorasDecimalColumnIndex(normalized, headerRow) {
  for (let i = 0; i < normalized.length; i++) {
    const n = normalized[i];
    const raw = headerRow[i] != null ? String(headerRow[i]).toLowerCase() : '';
    const isHoras =
      n.includes('horas apontadas') ||
      n.includes('total de horas') ||
      n.includes('total horas');
    if (isHoras && (n.includes('decimal') || raw.includes('decimal'))) {
      return i;
    }
  }
  return -1;
}

/**
 * Coluna "Horas Apontadas" / "Total de Horas" (HH:MM / duração), sem "decimal".
 */
function findTotalHorasHhmmColumnIndex(normalized) {
  for (let i = 0; i < normalized.length; i++) {
    const n = normalized[i];
    if (!n.includes('hora')) continue;
    if (n.includes('decimal')) continue;
    if (n.includes('inicial') || n.includes('final')) continue;
    if (n.includes('valor')) continue;
    if (
      n.includes('horas apontadas') ||
      n.includes('total de horas') ||
      n.includes('total horas') ||
      n === 'horas' ||
      n === 'total_horas'
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Índice principal de horas: decimal se existir; senão HH:MM.
 */
function findTotalHorasColumnIndex(normalized, headerRow) {
  const dec = findTotalHorasDecimalColumnIndex(normalized, headerRow);
  if (dec >= 0) return dec;
  const hhmm = findTotalHorasHhmmColumnIndex(normalized);
  if (hhmm >= 0) return hhmm;
  return findColumnIndex(normalized, TIMESHEETS_COLUMNS.total_horas);
}

/** Coluna "Grupo Cliente": só cabeçalhos que contêm "grupo" (evita pegar a coluna "Cliente"). */
function findTimeSheetsGrupoClienteIndex(normalized) {
  return normalized.findIndex(
    (h) => h === 'grupo cliente' || h === 'grupo do cliente' || (h.includes('grupo') && h.includes('cliente'))
  );
}

/** Coluna "Cliente": cabeçalho exato "cliente" ou "razão social", excluindo "grupo cliente". */
function findTimeSheetsClienteIndex(normalized) {
  const exact = normalized.findIndex((h) => h === 'cliente' && !h.includes('grupo'));
  if (exact >= 0) return exact;
  return normalized.findIndex((h) => (h === 'razao social' || h === 'razão social') && !h.includes('grupo'));
}

/** Coluna CI: cabeçalho exato "ci" (evita "ci atendimento"). */
function findTimeSheetsCiIndex(normalized) {
  const exact = normalized.findIndex((h) => h === 'ci');
  if (exact >= 0) return exact;
  return normalized.findIndex((h) => h === 'c.i.' || h === 'c.i');
}

function buildTimeSheetsColumnIndexes(headerRow) {
  const normalized = normalizeTimeSheetsHeader(headerRow);
  const idxDecimal = findTotalHorasDecimalColumnIndex(normalized, headerRow);
  const idxHhmm = findTotalHorasHhmmColumnIndex(normalized);
  const idx = {
    data: findColumnIndex(normalized, TIMESHEETS_COLUMNS.data),
    grupo_cliente: findTimeSheetsGrupoClienteIndex(normalized),
    cliente: findTimeSheetsClienteIndex(normalized),
    ci: findTimeSheetsCiIndex(normalized),
    total_horas: findTotalHorasColumnIndex(normalized, headerRow),
    total_horas_hhmm: idxHhmm,
    total_horas_decimal: idxDecimal >= 0 ? idxDecimal : -1,
  };
  for (const [key, aliases] of Object.entries(TIMESHEETS_COLUMNS)) {
    if (idx[key] === undefined) idx[key] = findColumnIndex(normalized, aliases);
  }
  if (idx.total_horas_decimal < 0) idx.total_horas_decimal = idx.total_horas;
  return idx;
}

/**
 * Resolve horas do apontamento. Se a coluna decimal vier com CI/lixo (>100h),
 * tenta a coluna HH:MM; se ainda absurdo, retorna null.
 */
function resolveTimeSheetHoras(rawPrimary, rawHhmm, primaryIsDecimal) {
  let horas = primaryIsDecimal ? parseDecimalHoursColumn(rawPrimary) : parseHorasTimeSheet(rawPrimary);
  if (horas != null && horas >= 0 && horas <= TIMESHEET_HORAS_ABSURDO) return horas;

  if (rawHhmm != null && rawHhmm !== '' && rawHhmm !== rawPrimary) {
    const alt = parseHorasTimeSheet(rawHhmm);
    if (alt != null && alt >= 0 && alt <= TIMESHEET_HORAS_ABSURDO) return alt;
  }

  // Inteiro grande: pode ser segundos (ex.: 7200 → 2h), não CI de 6 dígitos.
  if (typeof rawPrimary === 'number' && Number.isInteger(rawPrimary) && rawPrimary > 60 && rawPrimary <= 86400) {
    const asSec = rawPrimary / 3600;
    if (asSec <= TIMESHEET_HORAS_ABSURDO) return asSec;
  }

  return horas != null && horas >= 0 ? horas : null;
}
 
/**
 * Sincroniza o relatório TimeSheets (Excel ou CSV) para a tabela timesheets no Supabase.
 * Usa upsert por CI (identificador único): linha já existente = atualiza; linha nova = insere.
 * Duplicatas no mesmo arquivo são removidas por CI (fica a última). Evita duplicar ao rodar diariamente.
 * @param {string} filePath - Caminho absoluto do arquivo TimeSheets (.xlsx ou .csv).
 * @returns {Promise<{ upserted: number, errors: number }>}
 */
export async function runSyncTimeSheets(filePath) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env do vios-app.');
  }
 
  console.log('[Sync Supabase] TimeSheets:', filePath);
  let data;
  try {
    data = readTimeSheetsMatrix(filePath);
  } catch (err) {
    throw new Error('Erro ao abrir o arquivo TimeSheets: ' + err.message);
  }
  if (!data || data.length < 2) {
    throw new Error('TimeSheets sem dados (cabeçalho + pelo menos uma linha).');
  }
 
  const headerRow = data[0];
  const idx = buildTimeSheetsColumnIndexes(headerRow);
  if (idx.data < 0 || idx.cliente < 0 || idx.total_horas < 0) {
    const missing = [];
    if (idx.data < 0) missing.push('Data');
    if (idx.cliente < 0) missing.push('Cliente');
    if (idx.total_horas < 0) missing.push('Total de Horas');
    const preview = normalizeTimeSheetsHeader(headerRow)
      .map((h, i) => `[${i}]${h || '(vazio)'}`)
      .join(' | ');
    console.error('[Sync Supabase] Cabeçalhos normalizados:', preview);
    throw new Error(
      'TimeSheets: colunas obrigatórias não encontradas (' +
        missing.join(', ') +
        '). Verifique os cabeçalhos.',
    );
  }

  console.log('[Sync Supabase] TimeSheets colunas:', {
    data: idx.data,
    cliente: idx.cliente,
    ci: idx.ci,
    total_horas: idx.total_horas,
    header_horas: headerRow[idx.total_horas],
    total_horas_hhmm: idx.total_horas_hhmm,
    total_horas_decimal: idx.total_horas_decimal,
  });
 
  const rows = [];
  let skippedIncomplete = 0;
  let skippedAbsurd = 0;
  let skippedNoCi = 0;
  const headerTotalHorasRaw = idx.total_horas >= 0 && headerRow[idx.total_horas] != null ? String(headerRow[idx.total_horas]).toLowerCase() : '';
  const isDecimalHorasColumn = headerTotalHorasRaw.includes('decimal');
 
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const trimOpt = (colIdx) => (colIdx >= 0 && row[colIdx] != null ? String(row[colIdx]).trim() || null : null);
    const numOpt = (colIdx) => (colIdx >= 0 && row[colIdx] != null && row[colIdx] !== '' ? (typeof row[colIdx] === 'number' ? row[colIdx] : parseValorBR(row[colIdx])) : null);
    const dataISO = parseDateToISO(idx.data >= 0 ? row[idx.data] : null);
    const cliente = idx.cliente >= 0 ? String(row[idx.cliente] ?? '').trim() : '';
    const rawHoras = idx.total_horas >= 0 ? row[idx.total_horas] : null;
    const rawHhmm = idx.total_horas_hhmm >= 0 ? row[idx.total_horas_hhmm] : null;
    const totalHoras = resolveTimeSheetHoras(rawHoras, rawHhmm, isDecimalHorasColumn);
    if (!dataISO || !cliente || totalHoras == null || totalHoras < 0) {
      skippedIncomplete++;
      continue;
    }
    if (totalHoras > TIMESHEET_HORAS_ABSURDO) {
      skippedAbsurd++;
      if (skippedAbsurd <= 5) {
        console.warn(
          '[Sync Supabase] TimeSheets: linha ignorada (total_horas absurdo):',
          totalHoras,
          '| raw:',
          rawHoras,
          '| data:',
          dataISO,
          '| cliente:',
          cliente,
        );
      }
      continue;
    }
    const ci = trimOpt(idx.ci);
    if (!ci) {
      skippedNoCi++;
      continue;
    }
    const th = Math.max(0, totalHoras);
    const vHora = numOpt(idx.valor_hora);
    const vTotal = numOpt(idx.valor_total);
    const rawDecimal = idx.total_horas_decimal >= 0 ? row[idx.total_horas_decimal] : null;
    let totalHorasDecimal = isDecimalHorasColumn
      ? th
      : (typeof rawDecimal === 'number' ? rawDecimal : parseValorBR(rawDecimal));
    if (totalHorasDecimal == null || Number.isNaN(totalHorasDecimal) || totalHorasDecimal > TIMESHEET_HORAS_ABSURDO) {
      totalHorasDecimal = th;
    }
    rows.push({
      ci,
      data: dataISO,
      cobrar: trimOpt(idx.cobrar),
      grupo_cliente: idx.grupo_cliente >= 0 ? String(row[idx.grupo_cliente] ?? '').trim() || null : null,
      cliente: cliente || null,
      parte_contraria: trimOpt(idx.parte_contraria),
      area: trimOpt(idx.area),
      nro_processo: trimOpt(idx.nro_processo),
      origem: trimOpt(idx.origem),
      ci_atendimento_processo: trimOpt(idx.ci_atendimento_processo),
      pasta_interna_processo: trimOpt(idx.pasta_interna_processo),
      pasta_contrato: trimOpt(idx.pasta_contrato),
      colaborador: trimOpt(idx.colaborador),
      tipo_apontamento: trimOpt(idx.tipo_apontamento),
      tipo_tarefa: trimOpt(idx.tipo_tarefa),
      descricao: trimOpt(idx.descricao),
      hora_inicial: trimOpt(idx.hora_inicial),
      hora_final: trimOpt(idx.hora_final),
      total_horas: th,
      total_horas_decimal: Math.round(totalHorasDecimal * 100) / 100,
      valor_hora: vHora != null ? Math.round(vHora * 100) / 100 : null,
      valor_total: vTotal != null ? Math.round(vTotal * 100) / 100 : null,
      contrato: trimOpt(idx.contrato),
    });
  }

  console.log(
    '[Sync Supabase] TimeSheets parse:',
    'linhas arquivo=', data.length - 1,
    '| válidas=', rows.length,
    '| incompletas=', skippedIncomplete,
    '| horas absurdas=', skippedAbsurd,
    '| sem CI=', skippedNoCi,
  );

  // Uma linha por CI: evita "ON CONFLICT DO UPDATE cannot affect row a second time" no mesmo lote.
  const byCi = new Map();
  for (const r of rows) {
    byCi.set(String(r.ci), r);
  }
  const rowsDedup = [...byCi.values()];
  if (rowsDedup.length < rows.length) {
    console.log('[Sync Supabase] TimeSheets duplicatas removidas por CI:', rows.length, '->', rowsDedup.length);
  }

  const supabase = createClient(url, key);
  const UPSERT_KEY = 'ci';
  let upserted = 0, errors = 0;
  const BATCH = 200;
  for (let i = 0; i < rowsDedup.length; i += BATCH) {
    const chunk = rowsDedup.slice(i, i + BATCH);
    const { error } = await supabase
      .from('timesheets')
      .upsert(chunk, { onConflict: UPSERT_KEY });
    if (error) {
      console.error('[Sync Supabase] TimeSheets upsert error:', error.message);
      errors++;
    } else {
      upserted += chunk.length;
    }
  }

  if (upserted > 0 || rowsDedup.length > 0) {
    const { data: vinculados, error: errVinculo } = await supabase.rpc('timesheets_vinculacao_pessoa');
    if (errVinculo) {
      console.warn('[Sync Supabase] Aviso ao rodar timesheets_vinculacao_pessoa:', errVinculo.message);
    } else {
      console.log('[Sync Supabase] Vínculo pessoa (timesheets):', vinculados ?? 0, 'linhas atualizadas.');
    }
  }

  console.log('[Sync Supabase] timesheets | Upserted:', upserted, '| Erros:', errors);
  return { upserted, errors };
}
 
// ========== Relatório Financeiro (parcelas: CI Título, CI Parcela, Data Vencimento, Nro Título, Cliente, Descrição, Valor, Situação, Data Baixa) ==========
const RELATORIO_FINANCEIRO_COLUMNS = {
  ci_titulo: ['ci título', 'ci titulo', 'ci_titulo'],
  ci_parcela: ['ci parcela', 'ci_parcela'],
  data_vencimento: ['data vencimento', 'data_vencimento'],
  data_vencimento_orig: ['data vencimento orig', 'data vencimento orig.'],
  competencia: ['competência', 'competencia'],
  tipo: ['tipo'],
  forma: ['forma'],
  nro_titulo: ['nro título', 'nro titulo', 'nro_titulo', 'numero titulo', 'nro. título', 'nro. titulo', 'nro tulo'],
  parcela: ['parcela'],
  parcelas: ['parcelas'],
  nf: ['nf'],
  cliente: ['cliente'],
  terceiro_titulo: ['terceiro do título', 'terceiro titulo', 'terceiro_titulo'],
  terceiros_itens: ['terceiros dos itens', 'terceiros itens'],
  descricao: ['descrição', 'descricao'],
  valor: ['valor'],
  valor_atualizado: ['valor atualizado'],
  valor_fluxo: ['valor fluxo'],
  valor_pago: ['valor pago'],
  valor_titulo: ['valor título', 'valor titulo'],
  situacao: ['situação', 'situacao', 'situao', 'status'],
  data_baixa: ['data baixa', 'data_baixa'],
  plano_contas: ['plano de contas', 'plano contas'],
};
 
/** Normaliza para match: remove caracteres de substituição (encoding quebrado), aspas, acentos. */
function normalizeFinanceiroHeader(cell) {
  if (cell == null) return '';
  let s = String(cell).trim().replace(/^"|"$/g, '');
  s = s.replace(/\uFFFD/g, ''); // caractere   (encoding quebrado) → vazio, para "CI T tulo" → "CI Ttulo", "Situa  o" → "Situao"
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
 
/** Chave sem acentos/pontuação (espelha normalize_plano_contas no Postgres). */
function normalizePlanoContasKey(str) {
  if (str == null || typeof str !== 'string') return '';
  return str
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w ]/g, '')
    .replace(/\uFFFD/g, '')
    .replace(/\s+/g, ' ');
}

const CANONICAL_PLANO_CONTAS = {
  'HONORRIOS MENSAIS': 'HONORÁRIOS MENSAIS',
  'HONORRIOS SPOT': 'HONORÁRIOS SPOT',
  'HONORRIOS DE SUCUMBNCIA': 'HONORÁRIOS DE SUCUMBÊNCIA',
  'HONORRIOS DE XITO': 'HONORÁRIOS DE ÊXITO',
  'HONORRIOS DE MANUTENO': 'HONORÁRIOS DE MANUTENÇÃO',
  'HONORRIOS POR HORA TRABALHADA': 'HONORÁRIOS POR HORA TRABALHADA',
  'HONORRIOS ADVOCATCIOS': 'HONORÁRIOS ADVOCATÍCIOS',
  'HONORARIOS PARCERIAS': 'HONORÁRIOS PARCERIAS',
  'RECEITAS DE APLICAES FINANCEIRAS': 'RECEITAS DE APLICAÇÕES FINANCEIRAS',
  'ENTRADAS NO IDENTIFICADAS': 'ENTRADAS NÃO IDENTIFICADAS',
  'ESTORNOS BANCRIOS': 'ESTORNOS BANCÁRIOS',
};

const CANONICAL_GRUPO_CONTA = {
  'ENTRADAS EMPRSTIMOS APLICAES E DEVO': 'ENTRADAS - EMPRÉSTIMOS APLICAÇÕES E DEVO',
  'RECEITAS NO OPERACIONAIS': 'RECEITAS NÃO OPERACIONAIS',
};

/** Corrige acentos corrompidos (U+FFFD) antes do sync; RPC também canonicaliza. */
function canonicalPlanoContas(str) {
  if (str == null || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  const key = normalizePlanoContasKey(trimmed);
  return CANONICAL_PLANO_CONTAS[key] ?? trimmed.normalize('NFC');
}

function canonicalGrupoConta(str) {
  if (str == null || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  const key = normalizePlanoContasKey(trimmed);
  return CANONICAL_GRUPO_CONTA[key] ?? trimmed.normalize('NFC');
}
 
function buildFinanceiroColumnIndexes(headerRow) {
  const normalized = headerRow.map(normalizeFinanceiroHeader);
 
  // Ordem fixa só quando o CSV tem exatamente 9 colunas (modelo). Se tiver mais, detectar por nome.
  if (normalized.length === 9) {
    const [c0, c1, c2, c3, c4, c5, c6, c7, c8] = normalized;
    const looksLikeModel =
      (c0.includes('ci') && (c0.includes('tulo') || c0.includes('titulo'))) &&
      (c1.includes('ci') && c1.includes('parcela')) &&
      (c2.includes('data') && c2.includes('vencimento')) &&
      (c3.includes('nro') && (c3.includes('tulo') || c3.includes('titulo'))) &&
      c4.includes('cliente') &&
      (c6.includes('valor')) &&
      (c8.includes('data') && c8.includes('baixa'));
    if (looksLikeModel) {
      return {
        ci_titulo: 0,
        ci_parcela: 1,
        data_vencimento: 2,
        nro_titulo: 3,
        cliente: 4,
        descricao: 5,
        valor: 6,
        situacao: 7,
        data_baixa: 8,
      };
    }
  }
 
  const idx = {};
  for (const [key, aliases] of Object.entries(RELATORIO_FINANCEIRO_COLUMNS)) {
    idx[key] = normalized.findIndex((h) => aliases.some((a) => h.includes(a) || a.includes(h)));
  }
  // Fallback por posição: se coluna 0 tem "ci" e "tulo", é ci_titulo (encoding quebrado)
  if (idx.ci_titulo < 0 && headerRow[0] != null) {
    const h = normalizeFinanceiroHeader(headerRow[0]);
    if (h.includes('ci') && (h.includes('tulo') || h.includes('titulo'))) idx.ci_titulo = 0;
  }
  if (idx.nro_titulo < 0) {
    const i = normalized.findIndex((h) => h.includes('nro') && (h.includes('tulo') || h.includes('titulo')));
    if (i >= 0) idx.nro_titulo = i;
  }
  if (idx.situacao < 0) {
    let i = normalized.findIndex((h) => h.includes('situ') && (h.includes('cao') || h.includes('ao')));
    if (i < 0) i = normalized.findIndex((h) => h.includes('status'));
    if (i < 0) i = normalized.findIndex((h) => h === 'situacao' || h === 'situao');
    if (i < 0) {
      i = normalized.findIndex((h) => {
        if (h.includes('Ã§') || h.includes('Ã£')) {
          try {
            const fixed = Buffer.from(h, 'latin1').toString('utf-8');
            const n = fixed.toLowerCase().normalize('NFD').replace(/\u0300-\u036f/g, '');
            return n.includes('situacao') || n.includes('situao');
          } catch (_) { return false; }
        }
        return false;
      });
    }
    if (i < 0 && idx.valor >= 0 && idx.valor + 1 < normalized.length) {
      const afterValor = normalized[idx.valor + 1] || '';
      if (afterValor.includes('situ') || afterValor.includes('status') || afterValor.includes('ao')) i = idx.valor + 1;
    }
    if (i < 0 && idx.data_baixa >= 0 && idx.data_baixa >= 1) {
      const beforeDataBaixa = normalized[idx.data_baixa - 1] || '';
      if (beforeDataBaixa.includes('situ') || beforeDataBaixa.includes('status') || beforeDataBaixa.includes('ao')) i = idx.data_baixa - 1;
    }
    if (i >= 0) idx.situacao = i;
  }
  return idx;
}

/**
 * Lê CSV (separador ;) ou Excel e retorna { headerRow, dataRows }.
 * Aceita: caminho de arquivo (.csv ou .xlsx) OU string com conteúdo CSV (para uso com download em memória).
 */
function readRelatorioFinanceiroFile(filePathOrContent) {
  const isRawCsv =
    typeof filePathOrContent === 'string' &&
    (filePathOrContent.includes('\n') || filePathOrContent.includes('\r'));
  if (isRawCsv) {
    const raw = filePathOrContent;
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2) throw new Error('CSV do relatório financeiro sem dados (cabeçalho + pelo menos uma linha).');
    const headerRow = lines[0].split(';').map((c) => c.trim().replace(/^"|"$/g, ''));
    const dataRows = [];
    for (let i = 1; i < lines.length; i++) {
      dataRows.push(lines[i].split(';').map((c) => c.trim().replace(/^"|"$/g, '')));
    }
    return { headerRow, dataRows };
  }
  const filePath = filePathOrContent;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    return readRelatorioFinanceiroFile(decodeViosCsvFile(filePath));
  }
  const workbook = XLSX.readFile(filePath, { cellDates: true, raw: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('Nenhuma aba encontrada no arquivo.');
  const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  if (data.length < 2) throw new Error('Planilha sem dados (cabeçalho + pelo menos uma linha).');
  const headerRow = data[0].map((c) => (c != null ? String(c).trim() : ''));
  const dataRows = data.slice(1);
  return { headerRow, dataRows };
}
 
/**
 * Sincroniza o relatório de parcelas (CSV ou Excel) para a tabela financeiro_parcelas.
 * Estratégia replace: chama a RPC sync_relatorio_financeiro_replace, que em uma transação
 * remove do banco os ci_titulo que não estão no relatório, faz upsert das linhas e roda a vinculação.
 * Assim, parcelas/faturas excluídas no VIOS passam a sumir do banco. Relatório = fonte da verdade.
 * Duplicatas no mesmo arquivo são removidas por ci_titulo (fica a última).
 * @param {string} filePathOrCsvContent - Caminho do arquivo (.csv ou .xlsx) OU string com o conteúdo CSV (ex.: após axios.get em memória).
 * @param {{ mode?: 'replace' | 'upsert' }} [options] - replace = apaga CIs que não vieram (padrão). upsert = só atualiza/inclui.
 * @returns {Promise<{ upserted: number, deleted: number, errors: number }>}
 */
export async function runSyncRelatorioFinanceiro(filePathOrCsvContent, options = {}) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env do vios-app.');
  }
 
  const sourceLabel =
    typeof filePathOrCsvContent === 'string' && (filePathOrCsvContent.includes('\n') || filePathOrCsvContent.includes('\r'))
      ? '(CSV em memória)'
      : filePathOrCsvContent;
  console.log('[Sync Supabase] Relatório Financeiro:', sourceLabel);
 
  let headerRow;
  let dataRows;
  try {
    const out = readRelatorioFinanceiroFile(filePathOrCsvContent);
    headerRow = out.headerRow;
    dataRows = out.dataRows;
    console.log('[Sync Supabase] CSV lido. Linhas (sem cabeçalho):', dataRows.length, '| Cabeçalho:', headerRow.slice(0, 6).join('; ') + (headerRow.length > 6 ? '...' : ''));
  } catch (err) {
    console.error('[Sync Supabase] Erro ao ler CSV:', err.message);
    throw new Error('Erro ao abrir/processar o relatório financeiro: ' + err.message);
  }
 
  const idx = buildFinanceiroColumnIndexes(headerRow);
  console.log('[Sync Supabase] Colunas encontradas:', { ci_titulo: idx.ci_titulo, ci_parcela: idx.ci_parcela, data_vencimento: idx.data_vencimento, nro_titulo: idx.nro_titulo, cliente: idx.cliente, valor: idx.valor, situacao: idx.situacao });
  if (idx.ci_titulo < 0 || idx.ci_parcela < 0 || idx.data_vencimento < 0 || idx.nro_titulo < 0 || idx.cliente < 0 || idx.valor < 0 || idx.situacao < 0) {
    const missing = [];
    if (idx.ci_titulo < 0) missing.push('CI Título');
    if (idx.ci_parcela < 0) missing.push('CI Parcela');
    if (idx.data_vencimento < 0) missing.push('Data Vencimento');
    if (idx.nro_titulo < 0) missing.push('Nro Título');
    if (idx.cliente < 0) missing.push('Cliente');
    if (idx.valor < 0) missing.push('Valor');
    if (idx.situacao < 0) {
      missing.push('Situação');
      const norm = headerRow.map(normalizeFinanceiroHeader);
      console.error('[Sync Supabase] Cabeçalhos normalizados (para debug):', norm.map((h, i) => `[${i}]${h}`).join(' | '));
    }
    throw new Error(
      'Relatório Financeiro: colunas obrigatórias não encontradas (' + missing.join(', ') + '). Verifique o cabeçalho.'
    );
  }
 
  const supabase = createClient(url, key);
 
  const rows = [];
  let ignoradasIncompletas = 0;
  const amostraIgnoradas = [];
  for (const row of dataRows) {
    const ciTitulo = idx.ci_titulo >= 0 ? parseInt(String(row[idx.ci_titulo] ?? '').replace(/\D/g, ''), 10) : NaN;
    const ciParcela = idx.ci_parcela >= 0 ? parseInt(String(row[idx.ci_parcela] ?? '').replace(/\D/g, ''), 10) : NaN;
    const dataVencimento = parseDateBR(idx.data_vencimento >= 0 ? row[idx.data_vencimento] : null);
    const nroTitulo = idx.nro_titulo >= 0 ? String(row[idx.nro_titulo] ?? '').trim() : '';
    const cliente = idx.cliente >= 0 ? String(row[idx.cliente] ?? '').trim() : '';
    const valor = parseValorBR(idx.valor >= 0 ? row[idx.valor] : null);
    const situacaoRaw = idx.situacao >= 0 ? String(row[idx.situacao] ?? 'ABERTO').trim().toUpperCase() : '';
    const situacao = situacaoRaw || 'ABERTO';
 
    if (Number.isNaN(ciTitulo) || Number.isNaN(ciParcela) || !dataVencimento || !nroTitulo || !cliente || valor == null) {
      ignoradasIncompletas++;
      if (amostraIgnoradas.length < 20 && !Number.isNaN(ciTitulo)) amostraIgnoradas.push(ciTitulo);
      continue;
    }
 
    const descricao = idx.descricao >= 0 ? normalizeViosText(String(row[idx.descricao] ?? '')) || null : null;
    const dataBaixa = parseDateBR(idx.data_baixa >= 0 ? row[idx.data_baixa] : null);
    const dataVencimentoOrig = idx.data_vencimento_orig >= 0 ? parseDateBR(row[idx.data_vencimento_orig]) : null;
    const textOpt = (i) => (i >= 0 && row[i] != null ? normalizeViosText(String(row[i])) || null : null);
    const numOpt = (i) => (i >= 0 && row[i] != null && row[i] !== '' ? parseValorBR(row[i]) : null);

    rows.push({
      ci_titulo: ciTitulo,
      ci_parcela: ciParcela,
      data_vencimento: dataVencimento,
      data_vencimento_orig: dataVencimentoOrig,
      competencia: textOpt(idx.competencia),
      tipo: textOpt(idx.tipo),
      forma: textOpt(idx.forma),
      nro_titulo: nroTitulo,
      parcela: textOpt(idx.parcela),
      parcelas: textOpt(idx.parcelas),
      nf: textOpt(idx.nf),
      cliente: normalizeViosText(cliente),
      terceiro_titulo: textOpt(idx.terceiro_titulo),
      terceiros_itens: textOpt(idx.terceiros_itens),
      descricao,
      valor: Math.round(valor * 100) / 100,
      valor_atualizado: numOpt(idx.valor_atualizado) != null ? Math.round(numOpt(idx.valor_atualizado) * 100) / 100 : null,
      valor_fluxo: numOpt(idx.valor_fluxo) != null ? Math.round(numOpt(idx.valor_fluxo) * 100) / 100 : null,
      valor_pago: numOpt(idx.valor_pago) != null ? Math.round(numOpt(idx.valor_pago) * 100) / 100 : null,
      valor_titulo: numOpt(idx.valor_titulo) != null ? Math.round(numOpt(idx.valor_titulo) * 100) / 100 : null,
      situacao: situacao === 'PAGO' ? 'PAGO' : 'ABERTO',
      data_baixa: dataBaixa,
      plano_contas: textOpt(idx.plano_contas),
    });
  }

  if (ignoradasIncompletas > 0) {
    console.warn(
      '[Sync Supabase] Parcelas ignoradas (faltou CI, parcela, vencimento, número, cliente ou valor):',
      ignoradasIncompletas,
      '| CIs:',
      amostraIgnoradas.join(', ') || '(sem CI)',
    );
  }

  // Uma linha por ci_titulo: evita "ON CONFLICT DO UPDATE cannot affect row a second time" no mesmo lote.
  const byCiTitulo = new Map();
  for (const r of rows) {
    byCiTitulo.set(String(r.ci_titulo ?? ''), r);
  }
  const rowsDedup = [...byCiTitulo.values()];
  if (rowsDedup.length < rows.length) {
    console.log('[Sync Supabase] financeiro_parcelas duplicatas removidas por ci_titulo:', rows.length, '->', rowsDedup.length);
  }

  const tipos = rowsDedup.reduce(
    (acc, r) => {
      const t = (r.tipo ?? 'RECEBER').toUpperCase();
      acc[t] = (acc[t] ?? 0) + 1;
      return acc;
    },
    /** @type {Record<string, number>} */ ({}),
  );
  console.log('[Sync Supabase] financeiro_parcelas por tipo:', tipos);

  const mode = options.mode === 'upsert' ? 'upsert' : 'replace';
  const p_ci_titulos = rowsDedup.map((r) => r.ci_titulo);
  console.log(`[Sync Supabase] Linhas válidas para sync ${mode}:`, rowsDedup.length);

  const { data: result, error } =
    mode === 'upsert'
      ? await supabase.rpc('sync_relatorio_financeiro_upsert', {
          p_rows: rowsDedup,
        })
      : await supabase.rpc('sync_relatorio_financeiro_replace', {
          p_ci_titulos,
          p_rows: rowsDedup,
        });

  if (error) {
    console.error(`[Sync Supabase] sync_relatorio_financeiro_${mode} error:`, error.message);
    if (error.details) console.error('[Sync Supabase] details:', error.details);
    if (error.hint) console.error('[Sync Supabase] hint:', error.hint);
    throw new Error(`Erro ao sincronizar relatório financeiro (${mode}): ` + error.message);
  }

  const deleted = result?.deleted ?? 0;
  const upserted = result?.upserted ?? rowsDedup.length;
  console.log('[Sync Supabase] financeiro_parcelas | Deleted:', deleted, '| Upserted:', upserted, '| Vinculação executada na RPC.');

  return { upserted, deleted, errors: 0 };
}

// ========== Relatório Financeiro Itens (detalhamento por CI Item, vínculo ci_titulo → financeiro_parcelas) ==========
const RELATORIO_FINANCEIRO_ITENS_COLUMNS = {
  ci_titulo: ['ci titulo', 'ci título', 'ci_titulo'],
  ci_item: ['ci item', 'ci_item'],
  etiquetas_titulo: ['etiquetas titulo', 'etiquetas título'],
  data_cadastro_titulo: ['data cadastro titulo', 'data cadastro título'],
  data_cadastro_item: ['data cadastro item'],
  competencia_titulo: ['data de competencia titulo', 'data de competência título', 'competencia titulo'],
  escritorio: ['escritorio', 'escritório'],
  departamento: ['departamento'],
  tipo: ['tipo'],
  nro_titulo: ['nro titulo', 'nro título', 'nro. título', 'n titulo', 'no titulo'],
  serie_titulo: ['serie titulo', 'série título'],
  cliente: ['fornecedor cliente', 'fornecedor / cliente', 'cliente'],
  terceiro_titulo: ['terceiro titulo', 'terceiro título'],
  terceiros_item: ['terceiros item'],
  reincidencia_titulo: ['reincidencia titulo', 'reincidência título'],
  nfse_titulo: ['nfs-e titulo', 'nº nfs-e', 'nfse titulo', 'no nfs e titulo', 'nfs e titulo'],
  conta_numero: ['conta n', 'conta nº', 'conta numero'],
  plano_contas: ['plano de contas'],
  grupo_conta: ['grupo da conta', 'grupo conta'],
  descricao: ['descrição', 'descricao'],
  valor_item: ['valor item', 'valor - item'],
  valor_fluxo_item: ['valor fluxo item', 'valor fluxo - item'],
  valor_pago_item: ['valor pago item', 'valor pago - item'],
  valor_bruto_titulo: ['valor bruto titulo', 'valor bruto título', 'valor bruto - titulo'],
  valor_liquido_titulo: ['valor liquido titulo', 'valor líquido título', 'valor liquido - titulo'],
  situacao_titulo: ['situacao titulo', 'situação título'],
  data_vencimento: ['data vencimento'],
  data_pagamento: ['data pagamento'],
  contrato: ['contrato'],
  conta_caixa_banco: ['conta caixa banco', 'conta caixa / banco'],
  valor_parcial_aberto: ['valor parcial em aberto'],
};

function compactFinanceiroHeader(h) {
  return normalizeFinanceiroHeader(h).replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildFinanceiroItensColumnIndexes(headerRow) {
  const normalized = headerRow.map(compactFinanceiroHeader);
  const idx = {};
  for (const [key, aliases] of Object.entries(RELATORIO_FINANCEIRO_ITENS_COLUMNS)) {
    idx[key] = normalized.findIndex((h) => aliases.some((a) => h.includes(a) || a.includes(h)));
  }
  if (idx.ci_titulo < 0 && normalized[0]?.includes('ci') && normalized[0]?.includes('tulo')) idx.ci_titulo = 0;
  if (idx.ci_item < 0 && normalized[1]?.includes('ci') && normalized[1]?.includes('item')) idx.ci_item = 1;
  return idx;
}

/**
 * Sincroniza o relatório de itens (CSV) para financeiro_parcelas_itens.
 * Estratégia replace por ci_item. Rode runSyncRelatorioFinanceiro antes (FK em ci_titulo).
 * @param {string} filePathOrCsvContent
 * @param {{ mode?: 'replace' | 'upsert' }} [options]
 * @returns {Promise<{ upserted: number, deleted: number, errors: number, skipped: number }>}
 */
export async function runSyncRelatorioFinanceiroItens(filePathOrCsvContent, options = {}) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env do vios-app.');
  }

  const sourceLabel =
    typeof filePathOrCsvContent === 'string' && (filePathOrCsvContent.includes('\n') || filePathOrCsvContent.includes('\r'))
      ? '(CSV em memória)'
      : filePathOrCsvContent;
  console.log('[Sync Supabase] Relatório Financeiro Itens:', sourceLabel);

  const { headerRow, dataRows } = readRelatorioFinanceiroFile(filePathOrCsvContent);
  const idx = buildFinanceiroItensColumnIndexes(headerRow);
  if (idx.ci_titulo < 0 || idx.ci_item < 0) {
    throw new Error(
      'Relatório Itens: colunas obrigatórias não encontradas (CI Título, CI Item). Cabeçalho: ' +
        headerRow.slice(0, 4).join('; ')
    );
  }

  const supabase = createClient(url, key);
  const rows = [];
  let skipped = 0;

  for (const row of dataRows) {
    const ciTitulo = parseInt(String(row[idx.ci_titulo] ?? '').replace(/\D/g, ''), 10);
    const ciItem = parseInt(String(row[idx.ci_item] ?? '').replace(/\D/g, ''), 10);
    if (Number.isNaN(ciTitulo) || Number.isNaN(ciItem)) {
      skipped++;
      continue;
    }

    const textOpt = (i) => (i >= 0 && row[i] != null ? normalizeViosText(String(row[i])) || null : null);
    const dateOpt = (i) => (i >= 0 ? parseDateBR(row[i]) : null);
    const numOpt = (i) => {
      if (i < 0 || row[i] == null || row[i] === '') return null;
      const n = parseValorBR(row[i]);
      return n != null ? Math.round(n * 100) / 100 : null;
    };

    rows.push({
      ci_item: ciItem,
      ci_titulo: ciTitulo,
      etiquetas_titulo: textOpt(idx.etiquetas_titulo),
      data_cadastro_titulo: dateOpt(idx.data_cadastro_titulo),
      data_cadastro_item: dateOpt(idx.data_cadastro_item),
      competencia_titulo: dateOpt(idx.competencia_titulo),
      escritorio: textOpt(idx.escritorio),
      departamento: textOpt(idx.departamento),
      tipo: textOpt(idx.tipo),
      nro_titulo: textOpt(idx.nro_titulo),
      serie_titulo: textOpt(idx.serie_titulo),
      cliente: textOpt(idx.cliente),
      terceiro_titulo: textOpt(idx.terceiro_titulo),
      terceiros_item: textOpt(idx.terceiros_item),
      reincidencia_titulo: textOpt(idx.reincidencia_titulo),
      nfse_titulo: textOpt(idx.nfse_titulo),
      conta_numero: textOpt(idx.conta_numero),
      plano_contas: canonicalPlanoContas(textOpt(idx.plano_contas)),
      grupo_conta: canonicalGrupoConta(textOpt(idx.grupo_conta)),
      descricao: textOpt(idx.descricao),
      valor_item: numOpt(idx.valor_item),
      valor_fluxo_item: numOpt(idx.valor_fluxo_item),
      valor_pago_item: numOpt(idx.valor_pago_item),
      valor_bruto_titulo: numOpt(idx.valor_bruto_titulo),
      valor_liquido_titulo: numOpt(idx.valor_liquido_titulo),
      situacao_titulo: textOpt(idx.situacao_titulo),
      data_vencimento: dateOpt(idx.data_vencimento),
      data_pagamento: dateOpt(idx.data_pagamento),
      contrato: textOpt(idx.contrato),
      conta_caixa_banco: textOpt(idx.conta_caixa_banco),
      valor_parcial_aberto: numOpt(idx.valor_parcial_aberto),
    });
  }

  const byCiItem = new Map();
  for (const r of rows) byCiItem.set(String(r.ci_item), r);
  let rowsDedup = [...byCiItem.values()];

  const titulosNoCsv = [...new Set(rowsDedup.map((r) => r.ci_titulo))];
  const titulosOk = new Set();
  const TITULO_BATCH = 400;
  for (let i = 0; i < titulosNoCsv.length; i += TITULO_BATCH) {
    const chunk = titulosNoCsv.slice(i, i + TITULO_BATCH);
    const { data: titulosExistentes, error: titulosError } = await supabase
      .from('financeiro_parcelas')
      .select('ci_titulo')
      .in('ci_titulo', chunk);
    if (titulosError) {
      throw new Error('Erro ao validar ci_titulo em financeiro_parcelas: ' + titulosError.message);
    }
    for (const t of titulosExistentes ?? []) titulosOk.add(t.ci_titulo);
  }
  const semParcela = rowsDedup.filter((r) => !titulosOk.has(r.ci_titulo));
  if (semParcela.length > 0) {
    const titulosFaltando = [...new Set(semParcela.map((r) => r.ci_titulo))];
    console.warn(
      '[Sync Supabase] Itens ignorados (ci_titulo ausente em financeiro_parcelas):',
      semParcela.length,
      'linhas |',
      titulosFaltando.length,
      'títulos. Rode runSyncRelatorioFinanceiro antes ou inclua esses títulos no relatório de parcelas.'
    );
    rowsDedup = rowsDedup.filter((r) => titulosOk.has(r.ci_titulo));
    skipped += semParcela.length;
  }

  const mode = options.mode === 'upsert' ? 'upsert' : 'replace';
  const p_ci_items = rowsDedup.map((r) => r.ci_item);

  const tiposItens = rowsDedup.reduce(
    (acc, r) => {
      const t = (r.tipo ?? 'RECEBER').toUpperCase();
      acc[t] = (acc[t] ?? 0) + 1;
      return acc;
    },
    /** @type {Record<string, number>} */ ({}),
  );
  console.log('[Sync Supabase] financeiro_parcelas_itens por tipo:', tiposItens);
  console.log('[Sync Supabase] Itens para sync', mode, ':', rowsDedup.length, '| Ignoradas:', skipped);

  if (mode === 'upsert') {
    const CHUNK = 120;
    let upserted = 0;
    for (let i = 0; i < rowsDedup.length; i += CHUNK) {
      const chunk = rowsDedup.slice(i, i + CHUNK);
      console.log(`[Sync Supabase] itens upsert lote ${i + 1}-${i + chunk.length} / ${rowsDedup.length}`);
      const { data: result, error } = await supabase.rpc('sync_relatorio_financeiro_itens_upsert', {
        p_rows: chunk,
      });
      if (error) {
        console.error('[Sync Supabase] sync_relatorio_financeiro_itens_upsert error:', error.message);
        if (error.details) console.error('[Sync Supabase] details:', error.details);
        throw new Error('Erro ao sincronizar relatório de itens (upsert): ' + error.message);
      }
      upserted += result?.upserted ?? chunk.length;
    }
    console.log('[Sync Supabase] financeiro_parcelas_itens | Deleted: 0 | Upserted:', upserted);
    return { upserted, deleted: 0, errors: 0, skipped };
  }

  const { data: result, error } = await supabase.rpc('sync_relatorio_financeiro_itens_replace', {
    p_ci_items,
    p_rows: rowsDedup,
  });

  if (error) {
    console.error('[Sync Supabase] sync_relatorio_financeiro_itens_replace error:', error.message);
    if (error.details) console.error('[Sync Supabase] details:', error.details);
    if (error.hint) console.error('[Sync Supabase] hint:', error.hint);
    throw new Error('Erro ao sincronizar relatório de itens (replace): ' + error.message);
  }

  const deleted = result?.deleted ?? 0;
  const upserted = result?.upserted ?? rowsDedup.length;
  console.log('[Sync Supabase] financeiro_parcelas_itens | Deleted:', deleted, '| Upserted:', upserted);

  return { upserted, deleted, errors: 0, skipped };
}
 
/**
 * Normaliza nome de coluna do CSV para comparação (minúsculo, sem acento, trim).
 */
function normalizarColuna(h) {
  return String(h ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim();
}

const POESSOAS_CSV_FINANCEIRO_MARKERS = [
  'ci item',
  'ci - item',
  'ci titulo',
  'ci - titulo',
  'ci parcela',
  'data cadastro titulo',
  'data cadastro - titulo',
  'data de competencia',
  'fornecedor / cliente',
  'fornecedor cliente',
  'plano de contas',
  'grupo da conta',
  'valor item',
  'valor - item',
  'valor fluxo item',
  'situacao titulo',
  'situacao - titulo',
  'valor parcial em aberto',
  'data vencimento',
  'data pagamento',
  'data baixa',
];

function compactPessoasHeader(normalizedHeader) {
  return normalizedHeader.replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function headerMatchesMarker(normalizedHeader, marker) {
  const h = compactPessoasHeader(normalizedHeader);
  const m = compactPessoasHeader(marker);
  return h.includes(m);
}

/**
 * Rejeita CSV de relatório financeiro (parcelas/itens) antes de gravar em pessoas.
 * @param {string[]} headerRow
 */
export function validatePessoasCsvHeader(headerRow) {
  const normalized = headerRow.map(normalizarColuna);

  for (let i = 0; i < normalized.length; i++) {
    const h = normalized[i];
    if (!h) continue;
    for (const marker of POESSOAS_CSV_FINANCEIRO_MARKERS) {
      if (headerMatchesMarker(h, marker)) {
        throw new Error(
          `CSV inválido para pessoas: coluna [${i}] "${headerRow[i]}" indica relatório financeiro. ` +
            'Use runSyncRelatorioFinanceiro ou runSyncRelatorioFinanceiroItens.'
        );
      }
    }
  }

  const nomeIdx = normalized.findIndex(
    (h) =>
      h === 'nome' ||
      h === 'razao social' ||
      h.includes('razao social') ||
      (h.startsWith('nome') && !h.includes('fantasia') && !h.includes('apelido'))
  );
  if (nomeIdx < 0) {
    throw new Error(
      'Relatório de pessoas: coluna "Nome" não encontrada no cabeçalho. ' +
        `Cabeçalho: ${headerRow.slice(0, 8).join('; ')}`
    );
  }

  const col3 = normalized[3] || '';
  if (col3.includes('data cadastro') || col3.includes('data de competencia') || col3.includes('nro titulo')) {
    throw new Error(
      `CSV inválido para pessoas: coluna 4 (índice 3) é "${headerRow[3]}", esperado "Nome". ` +
        'O arquivo parece ser relatório financeiro.'
    );
  }

  return { nomeIdx };
}

function assertPessoasRowsNotFinanceiro(rows) {
  const sample = rows.slice(0, Math.min(rows.length, 200));
  if (sample.length < 5) return;

  const dateNamePattern = /^\d{2}\/\d{2}\/\d{4}$/;
  let dateNames = 0;
  let financeTipo = 0;
  let accountingGroups = 0;
  const accountingGroupMarkers = [
    'RECEITAS OPERACIONAIS',
    'RECEITAS FINANCEIRAS',
    'RECEITAS NÃO OPERACIONAIS',
    'COMISSÕES SOBRE VENDAS',
    'DISTRIBUIÇÃO DE LUCROS',
  ];

  for (const r of sample) {
    if (dateNamePattern.test(r.nome ?? '')) dateNames++;
    if (r.tipo === 'RECEBER' || r.tipo === 'PAGAR') financeTipo++;
    if (accountingGroupMarkers.some((g) => (r.grupo_cliente ?? '').toUpperCase().includes(g))) accountingGroups++;
  }

  const ratio = sample.length;
  if (dateNames / ratio > 0.3 || financeTipo / ratio > 0.3 || accountingGroups / ratio > 0.3) {
    throw new Error(
      'CSV rejeitado: amostra parece relatório financeiro (nomes em formato data, tipo RECEBER/PAGAR ou grupo de conta contábil). ' +
        'Confirme que baixou o Relatório de Clientes do VIOS, não o relatório de parcelas/itens.'
    );
  }
}
 
/**
 * Mapeia cabeçalho do relatório de pessoas/clientes (RelatorioPessoas) para índices.
 * CI e Nome são detectados pelo cabeçalho; fallback legado: col 0 = CI, col 3 = Nome.
 * Demais colunas detectadas por nome normalizado.
 */
function buildPessoasColumnIndexes(headerRow) {
  const normalized = headerRow.map(normalizarColuna);
  const map = {
    etiquetas: ['etiquetas'],
    cpf_cnpj: ['cpf/cnpj', 'cpf_cnpj', 'cpf', 'cnpj', 'documento', 'doc'],
    nome_fantasia_apelido: ['nome fantasia', 'nome fantasia apelido', 'apelido', 'nome_fantasia_apelido'],
    tipo: ['tipo'],
    data_cadastro: ['data de cadastro', 'data cadastro', 'data_cadastro'],
    cidade: ['cidade'],
    uf: ['uf'],
    logradouro: ['logradouro'],
    nro: ['nro', 'numero', 'número'],
    complemento: ['complemento'],
    bairro: ['bairro'],
    cep: ['cep'],
    abreviacao: ['abreviação', 'abreviacao'],
    responsaveis: ['responsáveis', 'responsaveis'],
    telefone: ['telefone'],
    email: ['e-mail', 'email'],
    grupo_cliente: [
      'grupo cliente',
      'grupo_cliente',
      'grupo do cliente',
      'grupo de clientes',
      'grupo clientes',
      'grupo economico',
      'grupo empresarial',
    ],
    categoria: ['categoria', 'categorias'],
    contato_1: ['contato 1', 'contato_1'],
    facebook: ['facebook'],
    instagram: ['instagram'],
    linkedin: ['linkedin'],
    site: ['site'],
  };

  const idx = { ci: -1, nome: -1 };
  for (const key of Object.keys(map)) idx[key] = -1;

  const ciIdx = normalized.findIndex(
    (h) => h === 'ci' || (h.startsWith('ci') && !h.includes('item') && !h.includes('titulo') && !h.includes('parcela'))
  );
  if (ciIdx >= 0) idx.ci = ciIdx;
  else if (normalized[0] === 'ci') idx.ci = 0;

  const nomeIdx = normalized.findIndex(
    (h) =>
      h === 'nome' ||
      h === 'razao social' ||
      h.includes('razao social') ||
      (h.startsWith('nome') && !h.includes('fantasia') && !h.includes('apelido'))
  );
  if (nomeIdx >= 0) idx.nome = nomeIdx;
  else if (normalized[3] && !normalized[3].includes('data cadastro')) idx.nome = 3;

  headerRow.forEach((h, i) => {
    const n = normalizarColuna(h);
    if (!n) return;
    for (const [key, aliases] of Object.entries(map)) {
      if (aliases.some((k) => n.includes(k) || k.includes(n))) idx[key] = i;
    }
  });

  if (idx.ci < 0) idx.ci = 0;
  return idx;
}

function getPessoasRow(row, idx) {
  const trim = (v) => {
    const t = v != null ? normalizeViosText(String(v)) : '';
    return t || null;
  };
  const nome = idx.nome >= 0 ? normalizeViosText(String(row[idx.nome] ?? '')) : '';
  if (!nome) return null;
  const dataCadastro = idx.data_cadastro >= 0 ? parseDateBR(row[idx.data_cadastro]) : null;
  return {
    ci: trim(row[idx.ci]),
    etiquetas: trim(row[idx.etiquetas]),
    cpf_cnpj: idx.cpf_cnpj >= 0 ? String(row[idx.cpf_cnpj] ?? '').trim().replace(/\s/g, '') || null : null,
    nome,
    nome_fantasia_apelido: trim(row[idx.nome_fantasia_apelido]),
    tipo: trim(row[idx.tipo]),
    data_cadastro: dataCadastro,
    cidade: trim(row[idx.cidade]),
    uf: trim(row[idx.uf]),
    logradouro: trim(row[idx.logradouro]),
    nro: trim(row[idx.nro]),
    complemento: trim(row[idx.complemento]),
    bairro: trim(row[idx.bairro]),
    cep: trim(row[idx.cep]),
    abreviacao: trim(row[idx.abreviacao]),
    responsaveis: trim(row[idx.responsaveis]),
    telefone: trim(row[idx.telefone]),
    email: trim(row[idx.email]),
    grupo_cliente: trim(row[idx.grupo_cliente]),
    categoria: trim(row[idx.categoria]),
    contato_1: trim(row[idx.contato_1]),
    facebook: trim(row[idx.facebook]),
    instagram: trim(row[idx.instagram]),
    linkedin: trim(row[idx.linkedin]),
    site: trim(row[idx.site]),
  };
}
 
/**
 * Lê CSV (separador ;) ou arquivo .csv e retorna { headerRow, dataRows }.
 * Usado pelo relatório de pessoas (mesmo formato que readRelatorioFinanceiroFile para CSV).
 */
function readPessoasCsvFile(filePathOrContent) {
  const isRawCsv =
    typeof filePathOrContent === 'string' &&
    (filePathOrContent.includes('\n') || filePathOrContent.includes('\r'));
  if (isRawCsv) {
    const raw = filePathOrContent;
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2) throw new Error('CSV do relatório de pessoas sem dados (cabeçalho + pelo menos uma linha).');
    const headerRow = lines[0].split(';').map((c) => c.trim().replace(/^"|"$/g, ''));
    const dataRows = [];
    for (let i = 1; i < lines.length; i++) {
      dataRows.push(lines[i].split(';').map((c) => c.trim().replace(/^"|"$/g, '')));
    }
    return { headerRow, dataRows };
  }
  const filePath = filePathOrContent;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    return readPessoasCsvFile(decodeViosCsvFile(filePath));
  }
  throw new Error('runSyncPessoas espera arquivo .csv ou string com conteúdo CSV.');
}
 
/**
 * Sincroniza o relatório de clientes/pessoas (CSV do VIOS) para a tabela pessoas.
 * Faz replace completo: apaga todos os registros e insere os do CSV.
 * @param {string} filePathOrCsvContent - Caminho do arquivo .csv OU string com o conteúdo CSV.
 * @returns {Promise<{ inserted: number, errors: number }>}
 */
export async function runSyncPessoas(filePathOrCsvContent) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env do vios-app.');
  }
 
  const sourceLabel =
    typeof filePathOrCsvContent === 'string' && (filePathOrCsvContent.includes('\n') || filePathOrCsvContent.includes('\r'))
      ? '(CSV em memória)'
      : filePathOrCsvContent;
  console.log('[Sync Supabase] Pessoas:', sourceLabel);
 
  let headerRow;
  let dataRows;
  try {
    const out = readPessoasCsvFile(filePathOrCsvContent);
    headerRow = out.headerRow;
    dataRows = out.dataRows;
    console.log('[Sync Supabase] CSV lido. Linhas (sem cabeçalho):', dataRows.length, '| Cabeçalho:', headerRow.slice(0, 8).join('; ') + (headerRow.length > 8 ? '...' : ''));
  } catch (err) {
    console.error('[Sync Supabase] Erro ao ler CSV:', err.message);
    throw new Error('Erro ao abrir/processar o relatório de pessoas: ' + err.message);
  }
 
  validatePessoasCsvHeader(headerRow);

  const idx = buildPessoasColumnIndexes(headerRow);
  if (idx.nome < 0) {
    console.error('[Sync Supabase] Cabeçalhos (normalizados):', headerRow.map((h, i) => `[${i}]${normalizarColuna(h)}`).join(' | '));
    throw new Error('Relatório de pessoas: coluna "Nome" (ou Cliente/Razão Social) não encontrada. Verifique o cabeçalho do CSV.');
  }
  console.log('[Sync Supabase] Colunas pessoas: ci=[' + idx.ci + '] nome=[' + idx.nome + ']');
 
  const rows = [];
  for (const row of dataRows) {
    const obj = getPessoasRow(row, idx);
    if (obj) rows.push(obj);
  }

  assertPessoasRowsNotFinanceiro(rows);

  // Uma linha por CI: evita "ON CONFLICT DO UPDATE cannot affect row a second time" no mesmo lote.
  const byKey = new Map();
  for (const r of rows) {
    const key = String(r.ci ?? '');
    byKey.set(key, r);
  }
  const rowsDedup = [...byKey.values()];
  if (rowsDedup.length < rows.length) {
    console.log('[Sync Supabase] Duplicatas removidas por CI:', rows.length, '->', rowsDedup.length);
  }

  console.log('[Sync Supabase] Linhas válidas para pessoas:', rowsDedup.length);
  const supabase = createClient(url, key);

  const UPSERT_KEY = 'ci';
  let upserted = 0;
  let errors = 0;
  const BATCH = 200;
  for (let i = 0; i < rowsDedup.length; i += BATCH) {
    const chunk = rowsDedup.slice(i, i + BATCH);
    const batchNum = Math.floor(i / BATCH) + 1;
    const { error } = await supabase.from('pessoas').upsert(chunk, { onConflict: UPSERT_KEY });
    if (error) {
      console.error('[Sync Supabase] pessoas upsert error (lote ' + batchNum + '):', error.message);
      errors++;
    } else {
      upserted += chunk.length;
      if (batchNum % 5 === 0 || i + BATCH >= rowsDedup.length) {
        console.log('[Sync Supabase] Progresso: ' + upserted + '/' + rowsDedup.length + ' linhas.');
      }
    }
  }

  console.log('[Sync Supabase] pessoas | Upserted:', upserted, '| Erros:', errors);
  return { upserted, errors };
}

// ========== Tarefas Fechamento Ops Legais (Tarefas.csv → sp_tarefas_fechamento) ==========
/** Nomes exatos VIOS — espelham OPS_LEGAIS_FECHAMENTO_TAREFAS no SIOE. */
const FECHAMENTO_TAREFAS_VIOS = [
  'ATUALIZAÇÃO DA PLANILHA DE RATEIOS',
  'VALIDAÇÃO DA PARTICIPAÇÃO DOS SÓCIOS PATRIMONIAIS NOS CONTRATOS NOVOS',
  'VALIDAÇÃO DA MOVIMENTAÇÃO FINANCEIRA',
  'ENVIO DO EXTRATO ADGM',
  'ENVIO DO EXTRATO ADGM - RICARDO',
  'LANÇAMENTO DO EXTRATO ADGM',
  'ENVIO DA MOVIMENTAÇÃO FINANCEIRA',
  'ENVIO TIMESHEET',
  'ENVIO HEADCOUNT',
  'ENVIO FECHAMENTO COMPLETO E DL APURADA',
];

const FECHAMENTO_TAREFAS_SET = new Set(FECHAMENTO_TAREFAS_VIOS);

/** Remove invólucro Excel `="891615"` em colunas numéricas/texto do VIOS. */
function unwrapExcelText(v) {
  if (typeof v !== 'string') return v;
  const m = v.match(/^="(.*)"$/);
  return m ? m[1] : v;
}

function parseCiTarefa(val) {
  if (val == null || val === '') return null;
  const unwrapped = unwrapExcelText(val);
  const digits = String(unwrapped).replace(/\D/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

function detectCsvDelimiter(firstLine) {
  const semi = (firstLine.match(/;/g) || []).length;
  const comma = (firstLine.match(/,/g) || []).length;
  const tab = (firstLine.match(/\t/g) || []).length;
  if (tab > semi && tab > comma) return '\t';
  if (comma >= semi) return ',';
  return ';';
}

/**
 * Lê Tarefas.csv (VIOS) com encoding latin1 e delimitador auto-detectado.
 * @param {string} filePath
 * @returns {unknown[][]}
 */
function readTarefasCsvMatrix(filePath) {
  const text = decodeViosCsvFile(filePath);
  const firstLine = (text.split(/\r?\n/).find((l) => l.trim()) || '').replace(/^\uFEFF/, '');
  const delim = detectCsvDelimiter(firstLine);
  const workbook = XLSX.read(text, {
    type: 'string',
    FS: delim,
    cellDates: true,
    raw: true,
  });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('Nenhuma aba encontrada no Tarefas.csv.');
  const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  if (!data || data.length < 2) {
    throw new Error('Tarefas.csv sem dados (cabeçalho + pelo menos uma linha).');
  }
  console.log(
    '[Sync Supabase] Tarefas.csv: delim=',
    JSON.stringify(delim),
    '| linhas=',
    data.length - 1,
  );
  return data;
}

function buildTarefasFechamentoColumnIndexes(headerRow) {
  const norm = headerRow.map(normalizarColuna);
  const find = (predicates) => {
    for (const pred of predicates) {
      const idx = norm.findIndex(pred);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  return {
    ci: find([(h) => h === 'ci']),
    tarefa: find([(h) => h === 'tarefa']),
    status: find([(h) => h === 'status']),
    usuario_conclusao: find([
      (h) => h.includes('usuario') && h.includes('concluiu'),
      (h) => h.includes('usuário') && h.includes('concluiu'),
    ]),
    data_conclusao: find([
      (h) => h.includes('data') && h.includes('conclus') && !h.includes('para'),
    ]),
    data_para_conclusao: find([
      (h) => h.includes('data') && h.includes('para') && h.includes('conclus'),
    ]),
    data_limite: find([(h) => h.includes('data') && h.includes('limite')]),
  };
}

/**
 * Sincroniza as 9 tarefas de Fechamento financeiro Ops Legais
 * do Tarefas.csv VIOS para sp_tarefas_fechamento (upsert por CI; sem delete).
 * @param {string} filePath - Caminho absoluto do Tarefas.csv
 * @returns {Promise<{ upserted: number, deleted: number, total: number }>}
 */
export async function runSyncTarefasFechamento(filePath) {
  const url = process.env.VITE_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      'Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (ou NEXT_PUBLIC_SUPABASE_*) no .env.',
    );
  }

  console.log('[Sync Supabase] Tarefas Fechamento:', filePath);
  const data = readTarefasCsvMatrix(filePath);
  const headerRow = data[0].map((c) => (c != null ? String(c).trim() : ''));
  const idx = buildTarefasFechamentoColumnIndexes(headerRow);

  if (idx.ci < 0 || idx.tarefa < 0) {
    throw new Error(
      'Tarefas.csv: colunas CI e Tarefa não encontradas. Cabeçalho: ' +
        headerRow.slice(0, 8).join('; '),
    );
  }

  const rows = [];
  let skippedNome = 0;
  let skippedCi = 0;

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const tarefaRaw = idx.tarefa >= 0 ? normalizeViosText(String(row[idx.tarefa] ?? '')) : '';
    if (!tarefaRaw || !FECHAMENTO_TAREFAS_SET.has(tarefaRaw)) {
      skippedNome++;
      continue;
    }

    const ci = parseCiTarefa(idx.ci >= 0 ? row[idx.ci] : null);
    if (ci == null) {
      skippedCi++;
      continue;
    }

    const trimOpt = (colIdx) =>
      colIdx >= 0 && row[colIdx] != null
        ? normalizeViosText(String(row[colIdx])) || null
        : null;

    rows.push({
      ci,
      tarefa: tarefaRaw,
      status: trimOpt(idx.status),
      usuario_conclusao: trimOpt(idx.usuario_conclusao),
      data_conclusao: idx.data_conclusao >= 0 ? parseDateBR(row[idx.data_conclusao]) : null,
      data_para_conclusao:
        idx.data_para_conclusao >= 0 ? parseDateBR(row[idx.data_para_conclusao]) : null,
      data_limite: idx.data_limite >= 0 ? parseDateBR(row[idx.data_limite]) : null,
    });
  }

  const byCi = new Map();
  for (const r of rows) byCi.set(String(r.ci), r);
  const rowsDedup = [...byCi.values()];

  console.log(
    '[Sync Supabase] Fechamento parse:',
    '| filtradas (9 tarefas)=',
    rowsDedup.length,
    '| ignoradas (outras tarefas)=',
    skippedNome,
    '| sem CI=',
    skippedCi,
  );

  const supabase = createClient(url, key);
  const p_cis = rowsDedup.map((r) => r.ci);

  const { data: result, error } = await supabase.rpc('sync_sp_tarefas_fechamento_replace', {
    p_cis,
    p_rows: rowsDedup,
  });
  // p_cis permanece na assinatura da RPC; o delete de CIs ausentes foi removido.

  if (error) {
    console.error('[Sync Supabase] sync_sp_tarefas_fechamento_replace error:', error.message);
    throw new Error('Erro ao sincronizar tarefas Fechamento: ' + error.message);
  }

  const deleted = result?.deleted ?? 0;
  const upserted = result?.upserted ?? rowsDedup.length;
  console.log(
    '[Sync Supabase] sp_tarefas_fechamento | Deleted:',
    deleted,
    '| Upserted:',
    upserted,
    '| Total snapshot:',
    rowsDedup.length,
  );

  return { upserted, deleted, total: rowsDedup.length };
}