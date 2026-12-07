/**
 * Ajuste da Baileys dentro da imagem da Evolution: no PAREAMENTO, pedir ao
 * celular o histórico completo LIMITADO por dias e por tamanho.
 *
 * Por que existe (07/12/2026, pedido do dono, caso Varanda Living): o número
 * ficou fora de 30/11 a 07/12 e, ao ler o QR de novo, só voltou o histórico
 * RECENTE (syncType 3), que traz um pedaço de cada conversa: dos ~150-200
 * recados por dia, voltaram 5 a 27. O histórico COMPLETO (requireFullSync)
 * traz tudo, mas sem limite manda ANOS: foi ele que travou o servidor inteiro em
 * 29/09/2026 (Papelaria Visão, ~21 mil conversas). Por isso o Klozzer desliga o
 * `syncFullHistory` antes de todo QR.
 *
 * O protocolo do WhatsApp tem o limite que faltava: `DeviceProps.HistorySyncConfig`
 * aceita `fullSyncDaysLimit` e `fullSyncSizeMbLimit` (os campos estão no
 * WAProto da Baileys 7.0.0-rc.9), mas a Baileys nunca os preenche. Este ajuste:
 *   - lê KLOZZER_HISTORICO_DIAS do ambiente do container (0 ou ausente = nada
 *     muda: a Baileys fica exatamente como era, é a chave de emergência);
 *   - com dias > 0, o registro do pareamento pede `requireFullSync` com
 *     `fullSyncDaysLimit = dias` e `fullSyncSizeMbLimit = KLOZZER_HISTORICO_MB`
 *     (padrão 200, entre 10 e 2048).
 * Vale só para pareamento NOVO (QR lido): reconexão de sessão existente não
 * manda o registro de novo. O `syncFullHistory` da instância continua desligado,
 * então o `shouldIgnoreJid` segue respeitando o `groupsIgnore` (com a flag da
 * instância ligada ele deixaria passar grupos). A Evolution já processa
 * qualquer tipo de histórico (o `historySyncNotification` dela devolve sempre
 * true) e só o grava com DATABASE_SAVE_DATA_HISTORIC=true.
 *
 * O build FALHA se a Baileys não for a 7.0.0-rc.9, se uma âncora não aparecer
 * exatamente uma vez, ou se o arquivo resultante não carregar.
 *
 * Uso (no Dockerfile): node patch-historico-dias.mjs /evolution/node_modules/baileys
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const VERSAO_CONFERIDA = "7.0.0-rc.9";
const MARCA = "KLZ_HISTORICO_DIAS";

const raiz = process.argv[2];
if (!raiz) {
  console.error("patch-historico-dias: informe a pasta da Baileys");
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));
if (pkg.version !== VERSAO_CONFERIDA) {
  console.error(`patch-historico-dias: Baileys ${pkg.version}, conferida só a ${VERSAO_CONFERIDA}`);
  process.exit(1);
}

const arquivo = join(raiz, "lib", "Utils", "validate-connection.js");
let fonte = readFileSync(arquivo, "utf8");

if (fonte.includes(MARCA)) {
  console.error("patch-historico-dias: o arquivo já foi ajustado (imagem reaproveitada?)");
  process.exit(1);
}

/** Troca a âncora, que tem de aparecer exatamente uma vez. */
function trocar(ancora, novo) {
  const partes = fonte.split(ancora);
  if (partes.length !== 2) {
    console.error(`patch-historico-dias: âncora apareceu ${partes.length - 1} vez(es): ${ancora}`);
    process.exit(1);
  }
  fonte = partes.join(novo);
}

trocar(
  "export const generateRegistrationNode",
  "// Klozzer (patch-historico-dias): histórico completo no pareamento, limitado.\n" +
    "const KLZ_HISTORICO_DIAS = Math.max(0, Math.min(365, Math.floor(Number(process.env.KLOZZER_HISTORICO_DIAS) || 0)));\n" +
    "const KLZ_HISTORICO_MB = Math.max(10, Math.min(2048, Math.floor(Number(process.env.KLOZZER_HISTORICO_MB) || 200)));\n" +
    "export const generateRegistrationNode",
);
trocar(
  "requireFullSync: config.syncFullHistory,",
  "requireFullSync: config.syncFullHistory || KLZ_HISTORICO_DIAS > 0,",
);
trocar(
  "storageQuotaMb: 10240,",
  "storageQuotaMb: 10240,\n" +
    "            ...(KLZ_HISTORICO_DIAS > 0\n" +
    "                ? { fullSyncDaysLimit: KLZ_HISTORICO_DIAS, fullSyncSizeMbLimit: KLZ_HISTORICO_MB }\n" +
    "                : {}),",
);

writeFileSync(arquivo, fonte);

// O arquivo ajustado tem de carregar (erro de sintaxe derruba o build, não o servidor).
try {
  const mod = await import(pathToFileURL(arquivo).href);
  if (typeof mod.generateRegistrationNode !== "function") throw new Error("generateRegistrationNode sumiu");
} catch (e) {
  console.error("patch-historico-dias: o arquivo ajustado não carrega:", e instanceof Error ? e.message : e);
  process.exit(1);
}

console.log("patch-historico-dias: ok (KLOZZER_HISTORICO_DIAS liga; 0 ou ausente deixa como era)");
