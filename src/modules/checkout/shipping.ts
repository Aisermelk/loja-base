import { store } from '../../config/store.ts';
import { decryptSetting, integrationSettings, type IntegrationEnv } from '../admin/integrations.ts';
import { AccountError } from '../customer/fields.ts';
import { shippingSettings, type ShippingDefaults } from './shipping-settings.ts';

// kind separa retirada, entrega local e nacional; days é opcional (retirada, entrega local, tabela sem prazo).
export type ShippingOption = { id: string; label: string; cents: number; days: number | null; kind: 'pickup' | 'local' | 'national'; eta?: string };
export type ShippingConfig = ShippingDefaults & IntegrationEnv & {
  SHIPPING_TOKEN?: string;
  SHIPPING_SANDBOX?: string;
  SHIPPING_CONTACT?: string;
};
type Item = { id: string; quantity: number; price_cents: number };
const carrierSettings = ['shipping_services', 'shipping_contact', 'shipping_token'];

class CarrierQuoteError extends AccountError {
  readonly status: number;

  constructor(status: number) {
    super('Não foi possível calcular o frete. Tente novamente.');
    this.status = status;
  }
}

export async function quoteShipping(db: D1Database, config: ShippingConfig, destination: string, items: Item[], state?: string) {
  const settings = await integrationSettings(db, ['shipping_mode', ...carrierSettings]);
  const mode = settings.get('shipping_mode') ?? 'carrier';
  if (mode === 'fixed') {
    const rate = state && await db.prepare('SELECT cents,days FROM state_freight WHERE state=?')
      .bind(state).first<{ cents:number; days:number | null }>();
    return rate ? [{ ...rate, id:'fixo-' + state, kind:'national' as const, label:'Frete fixo · ' + state }] : [];
  }
  return quoteCarrier(db, config, destination, items, settings);
}

export async function carrierConfiguration(db: D1Database, config: ShippingConfig, settings?: Map<string, string>) {
  const fields = settings ?? await integrationSettings(db, carrierSettings);
  const token = fields.has('shipping_token') ? await decryptSetting(config, 'shipping_token', fields.get('shipping_token')) : config.SHIPPING_TOKEN;
  const contact = fields.get('shipping_contact') || config.SHIPPING_CONTACT;
  const host = config.SHIPPING_SANDBOX === '1' ? 'sandbox.melhorenvio.com.br' : 'melhorenvio.com.br';
  return { token, contact, host };
}

async function quoteCarrier(
  db: D1Database, config: ShippingConfig, destination: string, items: Item[], settings: Map<string, string>,
) {
  // Sem escolha salva em Entregas, vale o mesmo que o painel mostra marcado: PAC e SEDEX.
  return carrierQuote(db, config, destination, items, await carrierConfiguration(db, config, settings), settings.get('shipping_services') || 'PAC,SEDEX');
}

export async function testCarrierQuote(db: D1Database, config: ShippingConfig, cep: string) {
  const destination = cep.replace(/^(\d{5})-(\d{3})$/, '$1$2');
  if (!/^\d{8}$/.test(destination)) return 'Informe um CEP de destino válido.';
  try {
    const settings = await integrationSettings(db, carrierSettings);
    const options = await quoteCarrier(db, config, destination, [{ id: 'teste', quantity: 1, price_cents: 6990 }], settings);
    if (!options.length) return 'O Melhor Envio não retornou opções para este CEP. Confira os serviços selecionados e a embalagem.';
    return 'Cotação disponível para este CEP: ' + options.map(option => option.label).join(', ') + '.';
  } catch (error) {
    if (!(error instanceof CarrierQuoteError)) {
      return error instanceof AccountError ? error.message : 'Falha de comunicação com o Melhor Envio. Tente novamente.';
    }
    if (error.status === 401 || error.status === 403)
      return 'O Melhor Envio recusou a autenticação (HTTP ' + error.status + '). Confira o token, o ambiente e a permissão de cotação.';
    if (error.status === 400 || error.status === 422)
      return 'O Melhor Envio rejeitou os dados da cotação (HTTP ' + error.status + '). Confira os CEPs, o peso e as dimensões.';
    return 'O Melhor Envio não concluiu a cotação (HTTP ' + error.status + ').';
  }
}

async function carrierQuote(db: D1Database, config: ShippingConfig, destination: string, items: Item[],
  { token, contact, host }: Awaited<ReturnType<typeof carrierConfiguration>>, services?: string,
) {
  if (!token || !contact)
    throw new AccountError('As entregas ainda não estão disponíveis.');
  const settings = await shippingSettings(db, config);
  const parcel = {
    width: settings.width_cm, height: settings.height_cm,
    length: settings.length_cm, weight: settings.weight_grams / 1000,
  };
  // Pacote do produto (aba Mais do cadastro); o que faltar usa a embalagem padrão da loja.
  const own = new Map((await db.prepare(`SELECT v.id,p.weight_g,p.length_cm,p.width_cm,p.height_cm FROM variants v
    JOIN products p ON p.id=v.product_id WHERE v.id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(items.map(i => i.id))).all<{ id: string; weight_g: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null }>()).results
    .map(row => [row.id, row]));
  const packageOf = (id: string) => {
    const row = own.get(id);
    return {
      width: row?.width_cm ?? parcel.width, height: row?.height_cm ?? parcel.height,
      length: row?.length_cm ?? parcel.length, weight: row?.weight_g ? row.weight_g / 1000 : parcel.weight,
    };
  };
  const response = await fetch(`https://${host}/api/v2/me/shipment/calculate`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': store.name + ' (' + contact + ')',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: { postal_code: settings.postal_code },
      to: { postal_code: destination },
      products: items.map(i => ({ id: i.id, ...packageOf(i.id), quantity: i.quantity, insurance_value: i.price_cents / 100 })),
    }),
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new CarrierQuoteError(response.status);
  const rates = await response.json<{
    id: number; name: string; price: string; delivery_time: number; company?: { name: string }; error?: string;
  }[]>();
  const options: ShippingOption[] = [];
  for (const rate of rates) {
    if (rate.error || !Number.isSafeInteger(rate.id) || !/^\d{1,7}(\.\d{1,2})?$/.test(rate.price) ||
        !Number.isSafeInteger(rate.delivery_time) || rate.delivery_time < 1 || !rate.company?.name || !rate.name)
      continue;
    // Correios: só os serviços marcados (PAC, SEDEX). Outras empresas (Jadlog, Loggi…): só com "Transportadoras" marcado.
    if (services) {
      const chosen = services.split(',');
      const correios = rate.company.name.trim().toLowerCase() === 'correios';
      if (correios ? !chosen.includes(rate.name.trim().toUpperCase()) : !chosen.includes('TRANSPORTADORAS')) continue;
    }
    options.push({
      id: String(rate.id), kind: 'national', label: rate.company.name + ' · ' + rate.name,
      cents: Math.round(Number(rate.price) * 100), days: rate.delivery_time,
    });
  }
  return options.sort((a, b) => a.cents - b.cents);
}
