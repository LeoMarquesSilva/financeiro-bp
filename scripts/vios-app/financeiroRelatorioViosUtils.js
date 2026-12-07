/**
 * Utilitários compartilhados para baixar relatórios financeiros do VIOS (parcelas e itens).
 * Mesmas tabelas; exportação inclui RECEBER e PAGAR na coluna tipo.
 * Módulos atuais do SIOE leem só RECEBER; OPEX (futuro) usará PAGAR.
 */
import { chromium } from 'playwright';
import axios from 'axios';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { decodeViosCsvBuffer } from './sync-vios-to-supabase.js';

export const FINANCEIRO_TIPOS_PADRAO = ['RECEBER', 'PAGAR'];

export function viosConfig() {
  return {
    baseUrl: process.env.VIOS_BASE_URL || 'https://bp.vios.com.br',
    usuario: process.env.VIOS_USER || 'vinicius.marques@bismarchipires.com.br',
    senha: process.env.VIOS_PASS || 'Vinicius123!',
    headless: process.env.VIOS_HEADLESS === 'true',
    dataInicio: process.env.VIOS_FIN_DATA_INICIO || '01/01/1900',
    dataFim: process.env.VIOS_FIN_DATA_FIM || '31/12/2027',
    tipos: (process.env.VIOS_FIN_TIPOS || FINANCEIRO_TIPOS_PADRAO.join(','))
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean),
  };
}

export async function loginVios(page, config) {
  if (!config.usuario || !config.senha) {
    throw new Error('Defina VIOS_USER e VIOS_PASS no .env.');
  }

  await page.goto(`${config.baseUrl}/entrar.php`, { waitUntil: 'domcontentloaded', timeout: 0 });
  await page.fill('input[name="form[usuario]"]', config.usuario);
  await page.fill('input[name="form[senha]"]', config.senha);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 0 }).catch(() => {}),
    page.click('input[type="submit"][name="Entrar"], button:has-text("Entrar")'),
  ]);
}

export async function logoutVios(page, config) {
  await page.goto(`${config.baseUrl}/logout.php`, { waitUntil: 'domcontentloaded', timeout: 0 });
}

function rotuloNormalizado(rotulo) {
  return String(rotulo || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * O combo de tipo do VIOS é de escolha única (TODOS | PAGAR | RECEBER).
 * Pedir RECEBER e PAGAR juntos marca os dois no <select>, e o navegador
 * conserva só o último — a tela ficava em RECEBER e o CSV saía sem PAGAR.
 * Nesse caso a opção correta é TODOS.
 */
function alvoTipoTitulo(tipos, opcoes) {
  const pedidos = tipos.map(rotuloNormalizado);
  const querReceber = pedidos.includes('RECEBER');
  const querPagar = pedidos.includes('PAGAR');
  const temTodos = opcoes.some((opcao) => rotuloNormalizado(opcao) === 'TODOS');
  if (querReceber && querPagar && temTodos) return 'TODOS';
  if (pedidos.length === 1) return pedidos[0];
  return null;
}

export async function selectTitulosTipos(page, tipos) {
  const button = page.locator('button[data-id="pesq[titulos_tipos_id]"]').first();
  try {
    await button.waitFor({ state: 'visible', timeout: 60_000 });
  } catch {
    console.warn('Dropdown de tipos não apareceu — seguindo com o padrão da tela.');
    return;
  }

  const resultado = await page.evaluate((tiposSelecionados) => {
    const norm = (rotulo) =>
      String(rotulo || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
    const button = document.querySelector('button[data-id="pesq[titulos_tipos_id]"]');
    const wrap = button?.closest('.bootstrap-select, .btn-group');
    const select =
      wrap?.querySelector('select') ||
      document.querySelector('select[name="pesq[titulos_tipos_id]"]') ||
      document.querySelector('select[id="pesq[titulos_tipos_id]"]');
    if (!select) {
      return { ok: false, opcoes: [], selecionadas: [], alvo: '', motivo: 'select não encontrado' };
    }

    const opcoes = [...select.options]
      .map((opt) => (opt.textContent || opt.label || '').trim())
      .filter(Boolean);
    const pedidos = tiposSelecionados.map(norm);
    const temTodos = opcoes.some((opcao) => norm(opcao) === 'TODOS');
    const alvo =
      pedidos.includes('RECEBER') && pedidos.includes('PAGAR') && temTodos
        ? 'TODOS'
        : pedidos.length === 1
          ? pedidos[0]
          : '';
    if (!alvo) {
      return { ok: false, opcoes, selecionadas: [], alvo, motivo: 'sem opção única para os tipos pedidos' };
    }

    const opt = [...select.options].find((item) => norm(item.textContent || item.label) === alvo);
    if (!opt) {
      return { ok: false, opcoes, selecionadas: [], alvo, motivo: 'opção alvo não encontrada' };
    }
    for (const item of select.options) item.selected = false;
    opt.selected = true;
    select.value = opt.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const jq = window.jQuery || window.$;
    if (jq?.fn?.selectpicker) {
      try {
        jq(select).selectpicker('val', opt.value);
        jq(select).selectpicker('refresh');
      } catch {
        try {
          jq(select).selectpicker('refresh');
        } catch {
          /* o value do select já foi gravado */
        }
      }
    }
    return {
      ok: true,
      opcoes,
      alvo,
      selecionadas: [...select.selectedOptions].map((item) => (item.textContent || item.label || '').trim()),
    };
  }, tipos);

  console.log(`Opções de tipo no VIOS: ${resultado.opcoes.join(' | ') || '(nenhuma)'}`);
  if (resultado.alvo === 'TODOS') {
    console.log('RECEBER e PAGAR não podem ser marcados juntos; selecionando TODOS.');
  }

  let selecionadas = resultado.selecionadas.join(', ');
  let rotuloBotao = ((await button.innerText()) || '').replace(/\s+/g, ' ').trim();
  const telaConfere = () =>
    rotuloNormalizado(selecionadas) === resultado.alvo || rotuloNormalizado(rotuloBotao) === resultado.alvo;

  if (resultado.ok && resultado.alvo && !telaConfere()) {
    await button.click();
    await page.waitForTimeout(400);
    await page.evaluate((alvo) => {
      const norm = (rotulo) =>
        String(rotulo || '')
          .replace(/\s+/g, ' ')
          .trim()
          .toUpperCase();
      const itens = document.querySelectorAll(
        '.bootstrap-select.open li a, .bootstrap-select.show li a, .dropdown-menu.open li a, .dropdown-menu.show a',
      );
      for (const item of itens) {
        const texto = norm(item.querySelector('.text')?.textContent || item.textContent);
        if (texto === alvo) {
          item.click();
          return;
        }
      }
    }, resultado.alvo);
    await page.click('body');
    await page.waitForTimeout(300);
    rotuloBotao = ((await button.innerText()) || '').replace(/\s+/g, ' ').trim();
    if (rotuloNormalizado(rotuloBotao) === resultado.alvo) selecionadas = rotuloBotao;
  }

  console.log(`Tipos marcados: ${selecionadas || rotuloBotao || '(vazio)'}`);

  const cobrePedido =
    resultado.alvo === 'TODOS'
      ? telaConfere()
      : tipos.every(
          (tipo) =>
            rotuloNormalizado(selecionadas) === rotuloNormalizado(tipo) ||
            rotuloNormalizado(rotuloBotao) === rotuloNormalizado(tipo),
        );
  if (!resultado.ok || !cobrePedido) {
    const esperado = resultado.alvo || alvoTipoTitulo(tipos, resultado.opcoes) || tipos.join(' e ');
    throw new Error(
      `O relatório não ficou com ${esperado} marcado (opções: "${resultado.opcoes.join(' | ') || 'nenhuma'}"; tela: "${rotuloBotao}"). A carga sairia incompleta.`,
    );
  }
}

/** Hoje menos 30 dias até hoje (fuso America/Sao_Paulo). */
export function periodoUltimos30DiasBR(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const hoje = new Date(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day'))));
  const inicio = new Date(hoje);
  inicio.setUTCDate(inicio.getUTCDate() - 30);
  const fmt = (data) => {
    const dia = String(data.getUTCDate()).padStart(2, '0');
    const mes = String(data.getUTCMonth() + 1).padStart(2, '0');
    return `${dia}/${mes}/${data.getUTCFullYear()}`;
  };
  return {
    dataInicio: fmt(inicio),
    dataFim: fmt(hoje),
  };
}

async function clickDropdownItem(page, buttonSelector, itemText) {
  const labels = Array.isArray(itemText) ? itemText : [itemText];
  await page.click('body');
  await page.waitForTimeout(200);
  await page.click(buttonSelector);
  await page.waitForTimeout(500);
  const clicked = await page.evaluate(({ wanted, buttonSelector }) => {
    const normalize = (text) =>
      String(text)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
    const targets = wanted.map(normalize);
    const button = document.querySelector(buttonSelector);
    const menu = button?.closest('.bootstrap-select, .btn-group')?.querySelector('.dropdown-menu');
    const items = (menu || document).querySelectorAll('li a, .dropdown-item');
    const opcoes = [];
    const candidatos = [];
    for (const item of items) {
      const label = (item.querySelector('span.text')?.textContent || item.textContent || '').trim();
      if (label) opcoes.push(label);
      const normalized = normalize(label);
      const exato = targets.some((t) => normalized === t);
      const contem = targets.some((t) => normalized.includes(t));
      if (exato || contem) candidatos.push({ item, exato });
    }
    const escolhido = candidatos.find((c) => c.exato) || candidatos[0];
    if (escolhido) {
      escolhido.item.click();
      return { ok: true, opcoes };
    }
    return { ok: false, opcoes };
  }, { wanted: labels, buttonSelector });
  if (!clicked?.ok) {
    const vistas = clicked?.opcoes?.length ? clicked.opcoes.join(' | ') : 'nenhuma';
    throw new Error(`Item de dropdown não encontrado: ${labels.join(' | ')}. Opções na tela: ${vistas}`);
  }
  await page.click('body');
  await page.waitForTimeout(300);
}

async function fillViosDate(page, inputName, value) {
  const selector = `input[name="${inputName}"]`;
  await page.click(selector);
  await page.fill(selector, '');
  await page.type(selector, value);
  await page.click('body');
  await page.waitForTimeout(500);
}

/**
 * @param {object} [options]
 * @param {string} [options.dataInicio]
 * @param {string} [options.dataFim]
 * @param {string|string[]} [options.situacao] — padrão TODAS/TODOS
 * @param {string|string[]} [options.tipoData] — pesq[tp_data], ex. "Última Edição"
 */
export async function configureRelatorioFinanceiroFiltros(page, config, options = {}) {
  const dataInicio = options.dataInicio ?? config.dataInicio;
  const dataFim = options.dataFim ?? config.dataFim;
  const situacao = options.situacao ?? ['TODAS', 'TODOS'];
  const tipoData = options.tipoData;

  console.log(`Configurando tipos de título: ${config.tipos.join(' + ')}...`);
  await selectTitulosTipos(page, config.tipos);

  console.log(`Configurando situação: ${[].concat(situacao).join(' / ')}...`);
  await clickDropdownItem(page, 'button[data-id="pesq[titulos_situacao_id]"]', situacao);

  if (tipoData) {
    console.log(`Configurando tipo de data: ${[].concat(tipoData).join(' / ')}...`);
    await clickDropdownItem(page, 'button[data-id="pesq[tp_data]"]', tipoData);
  }

  console.log(`Configurando data inicial (${dataInicio})...`);
  await fillViosDate(page, 'pesq[idata]', dataInicio);

  console.log(`Configurando data final (${dataFim})...`);
  await fillViosDate(page, 'pesq[fdata]', dataFim);

  console.log('Configurando limite para 9999999...');
  await clickDropdownItem(page, 'button[data-id="pesq[limit]"]', '9999999');

  console.log('Selecionando formato CSV...');
  await clickDropdownItem(page, 'button[data-id="pesq[tprel]"]', 'CSV');
}

export async function baixarCsvRelatorio(page, context, config, { linkSelector, label }) {
  console.log(`Iniciando pesquisa (${label})...`);
  await page.evaluate((selector) => {
    document.querySelectorAll(selector).forEach((el) => el.remove());
  }, linkSelector);
  await page.click('#Pesq');
  console.log('Aguardando link de download...');
  const linkHandle = await page.waitForSelector(linkSelector, { timeout: 0 });
  const href = await linkHandle.getAttribute('href');
  const finalUrl = href.startsWith('http') ? href : `${config.baseUrl}/${href.replace(/^\.\//, '')}`;
  console.log(`URL final do CSV (${label}): ${finalUrl}`);

  const response = await axios.get(finalUrl, {
    responseType: 'arraybuffer',
    headers: {
      Cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; '),
    },
    maxBodyLength: Infinity,
    onDownloadProgress: (progressEvent) => {
      if (progressEvent.total) {
        const percent = ((progressEvent.loaded / progressEvent.total) * 100).toFixed(2);
        process.stdout.write(`\r📦 ${label}: ${percent}% baixado`);
      } else {
        process.stdout.write(`\r📦 ${label}: ${(progressEvent.loaded / 1024 / 1024).toFixed(2)} MB`);
      }
    },
  });
  console.log(`\nCSV baixado (${label}).`);
  return decodeViosCsvBuffer(Buffer.from(response.data));
}

function resolveChromiumExecutable() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const candidates = [
    path.join(
      cache,
      'chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    ),
    path.join(
      cache,
      'chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell',
    ),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

export async function withViosBrowser(run) {
  const config = viosConfig();
  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: config.headless,
    ...(executablePath ? { executablePath } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 950 } });
  const page = await context.newPage();
  page.setDefaultTimeout(0);
  page.setDefaultNavigationTimeout(0);

  try {
    console.log('Abrindo navegador e fazendo login...');
    await loginVios(page, config);
    console.log('Login concluído.');
    return await run({ browser, context, page, config });
  } finally {
    try {
      await logoutVios(page, config);
      console.log('Logout realizado.');
    } catch {
      // ignore
    }
    await browser.close();
  }
}

export async function abrirRelatorioFinanceiro(page, config, relPath) {
  const rel = relPath.startsWith('/') ? relPath : `/${relPath}`;
  const url = `${config.baseUrl}/?pag=${rel.replace(/^\//, '')}&menu_lateral=true`;
  console.log('Acessando relatório:', url);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      await page
        .locator(
          'button[data-id="pesq[titulos_tipos_id]"], button[data-id="pesq[titulos_situacao_id]"], #Pesq',
        )
        .first()
        .waitFor({ state: 'visible', timeout: 60_000 });
      return;
    } catch (err) {
      if (attempt === 3) throw err;
      console.warn(`Falha ao abrir relatório (tentativa ${attempt}/3):`, err.message);
      await page.waitForTimeout(2000 * attempt);
    }
  }
}
