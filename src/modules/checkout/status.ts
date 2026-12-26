import { statusNames } from '../customer/account.ts';

type Status = keyof typeof statusNames;
/** 'service' = pedido sem entrega (serviço ou produto digital). */
export type Kind = 'pickup' | 'local' | 'national' | 'service' | null;

/** O nome do status muda com a forma de entrega: retirada fica "Pronto para retirar" e "Retirado". */
export function statusLabel(status: string, kind: Kind, channel: 'checkout' | 'vitrine' = 'checkout', pix = false) {
  if (status === 'pending' && channel === 'vitrine') return pix ? 'Aguardando Pix' : 'Aguardando pagamento';
  if (status === 'preparing' && kind === 'service') return 'Em andamento';
  if (status === 'preparing' && kind === 'pickup') return 'Pronto para retirar';
  if (status === 'shipped' && kind === 'local') return 'Saiu para entrega';
  if (status === 'delivered' && kind === 'pickup') return 'Retirado';
  return statusNames[status as Status] ?? status;
}

/** Próximos passos de um pedido pago, conforme a entrega. */
export function nextSteps(status: string, kind: Kind) {
  if (kind === 'service') return status === 'paid' ? [['preparing', 'Iniciar o trabalho']]
    : status === 'preparing' ? [['delivered', 'Marcar como entregue']] : [];
  if (kind === 'pickup') return status === 'paid' ? [['preparing', 'Avisar que está pronto para retirar']]
    : status === 'preparing' ? [['delivered', 'Confirmar retirada']] : [];
  if (kind === 'local') return status === 'paid' || status === 'preparing' ? [['shipped', 'Saiu para entrega']]
    : status === 'shipped' ? [['delivered', 'Confirmar entrega']] : [];
  return status === 'paid' ? [['preparing', 'Iniciar preparação']]
    : status === 'preparing' ? [['shipped', 'Registrar envio']]
    : status === 'shipped' ? [['delivered', 'Confirmar entrega']] : [];
}
