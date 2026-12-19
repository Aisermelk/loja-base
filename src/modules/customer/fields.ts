export class AccountError extends Error {}
export const states =
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
export function field(form: FormData, key: string, limit = 100, required = true) {
  const v = String(form.get(key) ?? '').trim();
  if ((required && !v) || v.length > limit || /[\u0000-\u001f]/.test(v))
    throw new AccountError('Confira os campos obrigatórios e o tamanho dos textos.');
  return v;
}
export function emailField(form: FormData) {
  const email = field(form, 'email', 254).toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))
    throw new AccountError('Informe um e-mail válido.');
  return email;
}
export function profile(form: FormData) {
  const name = field(form, 'name');
  const phone = field(form, 'phone', 22, false).replace(/[ ()+-]/g, '');
  if (name.length < 2) throw new AccountError('Informe seu nome.');
  if (phone && !/^(55)?[1-9]\d{9,10}$/.test(phone)) throw new AccountError('Confira o telefone com DDD.');
  return { name, phone };
}
export function newPassword(form: FormData) {
  const password = String(form.get('password') ?? '');
  if (password.trim().length < 12 || password.length > 128)
    throw new AccountError('Use uma senha de 12 a 128 caracteres.');
  if (password !== form.get('confirm')) throw new AccountError('As senhas precisam ser iguais.');
  return password;
}
/** Na entrega local o valor vem do bairro: o CEP fica opcional. */
export function addressFields(form: FormData, postalOptional = false) {
  const postal = field(form, 'postal_code', 9, !postalOptional).replace(/^(\d{5})-?(\d{3})$/, '$1$2');
  const state = field(form, 'state', 2);
  if (((postal || !postalOptional) && !/^\d{8}$/.test(postal)) || !states.includes(state))
    throw new AccountError('Confira o CEP e o estado.');
  return {
    recipient: field(form, 'recipient'),
    postal_code: postal,
    street: field(form, 'street', 150),
    number: field(form, 'number', 16),
    extra: field(form, 'extra', 100, false),
    district: field(form, 'district'),
    city: field(form, 'city'),
    state,
  };
}

/** Contato de quem compra sem conta. Na vitrine o WhatsApp é obrigatório e o e-mail é opcional. */
export function guestContact(form: FormData, vitrine: boolean, nameKey = 'recipient') {
  const name = field(form, nameKey);
  if (name.length < 2) throw new AccountError('Informe seu nome.');
  const rawEmail = field(form, 'email', 254, !vitrine);
  const email = rawEmail ? emailField(form) : '';
  const rawPhone = field(form, 'phone', 22, vitrine).replace(/[ ()+-]/g, '');
  if (rawPhone && !/^(55)?[1-9]\d{9,10}$/.test(rawPhone)) throw new AccountError('Confira o WhatsApp com DDD.');
  const phone = rawPhone && rawPhone.length <= 11 ? '55' + rawPhone : rawPhone;
  return { name, email, phone };
}
