import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { throttle } from '../../modules/customer/auth';
import { ContactError, contactOptions, readContact, saveContactLead } from '../../modules/shop/contact';

// Bloco Contato (Extras › Blocos): grava nome e WhatsApp como lead em Vendas › Clientes.
export const POST: APIRoute = async ({ request, redirect }) => {
  const json = request.headers.get('Accept')?.includes('application/json');
  const answer = (message: string, status = 200) => json
    ? Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } })
    : redirect('/?contato=' + (status === 200 ? 'ok' : 'erro') + '#contact-title', 303);
  const options = await contactOptions(env.DB);
  if (!options.contact) return answer('Formulário indisponível.', 404);
  const form = await request.formData().catch(() => null);
  if (!form) return answer('Confira os dados.', 400);
  // Campo escondido: robôs preenchem, pessoas não.
  if (form.get('site')) return answer('Recebemos seu contato. Obrigado!');
  try {
    const lead = readContact(form, options.contactInterests);
    if (!await throttle(env.DB, request, 'contact', lead.phone))
      return answer('Muitas tentativas. Tente de novo em alguns minutos.', 429);
    await saveContactLead(env.DB, lead);
    return answer('Recebemos seu contato. Já já a gente chama você no WhatsApp.');
  } catch (error) {
    if (error instanceof ContactError) return answer(error.message, 400);
    throw error;
  }
};
