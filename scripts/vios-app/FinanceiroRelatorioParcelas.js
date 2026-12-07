/**
 * Baixa o Relatório de Parcelas do VIOS (opção TODOS) e sincroniza financeiro_parcelas.
 * Duas pesquisas de hoje menos 30 dias até hoje, as duas em upsert:
 *   1. Última Edição + situação ABERTO — título em aberto alterado no mês
 *   2. Pagamento + situação PAGO — título pago no mês cuja edição ficou fora desse recorte
 * Sem a segunda, a baixa aparece na planilha e o item é descartado porque o CI
 * ainda não existe em financeiro_parcelas.
 *
 * Uso no vios-app:
 *   node FinanceiroRelatorioParcelas.js
 */
import 'dotenv/config';
import { runSyncRelatorioFinanceiro } from './sync-vios-to-supabase.js';
import {
  abrirRelatorioFinanceiro,
  baixarCsvRelatorio,
  configureRelatorioFinanceiroFiltros,
  periodoUltimos30DiasBR,
  withViosBrowser,
} from './financeiroRelatorioViosUtils.js';

const REL_PATH = process.env.VIOS_FIN_REL_PARCELAS_PATH || 'sys/financeiro/rel-parcelas.php';
const LINK_SELECTOR =
  process.env.VIOS_FIN_REL_PARCELAS_LINK ||
  "a[href*='rel-parcelas'][href$='.csv'], a[href*='parcelas'][href$='.csv']";

async function main() {
  await withViosBrowser(async ({ page, context, config }) => {
    await abrirRelatorioFinanceiro(page, config, REL_PATH);
    const periodo = periodoUltimos30DiasBR();
    const cortes = [
      {
        label: 'última edição',
        tipoData: ['Última Edição', 'Ultima Edicao'],
        situacao: ['ABERTO'],
      },
      {
        label: 'pagamento',
        tipoData: ['Pagamento'],
        situacao: ['PAGO', 'TODAS'],
      },
    ];

    for (const corte of cortes) {
      console.log(`Baixando parcelas por ${corte.label} (${periodo.dataInicio} a ${periodo.dataFim})...`);
      await configureRelatorioFinanceiroFiltros(page, config, {
        ...periodo,
        situacao: corte.situacao,
        tipoData: corte.tipoData,
      });
      const csvData = await baixarCsvRelatorio(page, context, config, {
        linkSelector: LINK_SELECTOR,
        label: `parcelas ${corte.label}`,
      });

      console.log(`Sincronizando financeiro_parcelas (${corte.label})...`);
      const result = await runSyncRelatorioFinanceiro(csvData, { mode: 'upsert' });
      console.log(
        `Supabase atualizado (${corte.label}). Upserted: ${result.upserted}, deleted: ${result.deleted}, erros: ${result.errors}`,
      );
    }
  });

  console.log('Script de parcelas finalizado.');
}

main().catch((err) => {
  console.error('Erro fatal:', err);
  if (err.stack) console.error(err.stack);
  process.exit(1);
});
