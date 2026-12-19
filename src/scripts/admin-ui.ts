// Padrão do painel: editores em pop-up, switches que salvam na hora, confirmações e menus "⋯".

type Sheet = HTMLDialogElement;
const sheets = () => [...document.querySelectorAll<Sheet>('dialog.sheet')];
const current = () => sheets().find(sheet => sheet.open);

function dirty(sheet: Sheet) {
  return sheet.dataset.dirty === '1' && !confirm('Sair sem salvar as alterações?');
}

function open(sheet: Sheet, push = true) {
  if (sheet.open) return;
  current()?.close();
  sheet.dataset.dirty = '';
  sheet.showModal();
  // O "voltar" do celular fecha o pop-up em vez de sair da página.
  if (push) history.pushState({ sheet: sheet.id }, '');
  // No computador o cursor já vai para o primeiro campo; no telefone não, para não abrir o teclado sozinho.
  if (matchMedia('(pointer: fine)').matches)
    sheet.querySelector<HTMLElement>('[autofocus], .sheet-body input:not([type=hidden], [type=checkbox], [type=radio], [type=date], [type=file]), .sheet-body textarea')?.focus();
  else sheet.querySelector<HTMLElement>('.sheet-head [data-close]')?.focus({ preventScroll: true });
}

// Ao descartar, os campos voltam ao que está salvo, para não irem junto num próximo envio.
function discard(sheet: Sheet) {
  if (sheet.dataset.dirty !== '1') return;
  sheet.dataset.dirty = '';
  // Envio que voltou com erro ou lista montada na tela: recarrega a página limpa.
  if (sheet.hasAttribute('data-open-on-load') || sheet.querySelector('template')) {
    const url = new URL(location.href);
    url.searchParams.delete('abrir');
    location.replace(url.href);
    return;
  }
  for (const field of sheet.querySelectorAll<HTMLInputElement>('input, textarea')) {
    if (field.type === 'checkbox' || field.type === 'radio') field.checked = field.defaultChecked;
    else if (field.type !== 'hidden' && field.type !== 'file') field.value = field.defaultValue;
    else if (field.type === 'file') field.value = '';
  }
  for (const option of sheet.querySelectorAll<HTMLOptionElement>('option')) option.selected = option.defaultSelected;
  for (const field of sheet.querySelectorAll('input, textarea, select')) field.dispatchEvent(new Event('change', { bubbles: false }));
}

function close(sheet: Sheet) {
  if (dirty(sheet)) return;
  discard(sheet);
  if (history.state?.sheet === sheet.id) history.back();
  else sheet.close();
}

addEventListener('popstate', () => {
  const sheet = current();
  if (!sheet) return;
  if (sheet.dataset.dirty === '1' && !confirm('Sair sem salvar as alterações?')) {
    history.pushState({ sheet: sheet.id }, '');
    return;
  }
  discard(sheet);
  sheet.close();
});

document.addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const opener = target.closest<HTMLElement>('[data-open]');
  if (opener) {
    const sheet = document.getElementById(opener.dataset.open!) as Sheet | null;
    if (sheet) {
      event.preventDefault();
      // Botões que abrem o mesmo pop-up para itens diferentes preenchem os campos (data-fill='{"campo":"valor"}').
      if (opener.dataset.fill) {
        const form = sheet.querySelector('form');
        form?.reset();
        for (const [name, value] of Object.entries(JSON.parse(opener.dataset.fill) as Record<string, string>)) {
          const field = sheet.querySelector<HTMLInputElement>(`[name="${name}"]`);
          if (field) field.value = value;
          const text = sheet.querySelector<HTMLElement>(`[data-text="${name}"]`);
          if (text) text.textContent = value;
        }
      }
      open(sheet);
    }
    return;
  }
  const closer = target.closest<HTMLElement>('[data-close]');
  if (closer) {
    const sheet = closer.closest<Sheet>('dialog.sheet');
    if (sheet) close(sheet);
    return;
  }
  // Linha clicável: a linha inteira abre o link dela.
  const row = target.closest<HTMLElement>('.rows > li.link');
  if (row && !target.closest('a, button, summary, input, select, label, form')) {
    row.querySelector<HTMLAnchorElement>('a')?.click();
    return;
  }
  // Clique no fundo escuro fecha.
  if (target instanceof HTMLDialogElement && target.classList.contains('sheet')) close(target);
  // Menus "⋯": fecha os abertos ao clicar fora.
  for (const menu of document.querySelectorAll<HTMLDetailsElement>('details.more[open]'))
    if (!menu.contains(target)) menu.open = false;
});

document.addEventListener('cancel', event => {
  const sheet = event.target as Sheet;
  if (!sheet.classList?.contains('sheet')) return;
  event.preventDefault();
  close(sheet);
}, true);

document.addEventListener('input', event => {
  const sheet = (event.target as HTMLElement).closest<Sheet>('dialog.sheet');
  if (sheet) sheet.dataset.dirty = '1';
});

document.addEventListener('submit', event => {
  const form = event.target as HTMLFormElement;
  if (form.dataset.confirm && !confirm(form.dataset.confirm)) {
    event.preventDefault();
    return;
  }
  // O formulário pode ficar fora do pop-up (campos com form=); limpa todos.
  for (const sheet of sheets()) sheet.dataset.dirty = '';
});

// Switch e seleção segmentada salvam na hora.
document.addEventListener('change', event => {
  const input = event.target as HTMLInputElement;
  const form = input.form;
  if (form && input.closest('[data-autosubmit]') && input.matches('.switch input, .segmented input')) form.requestSubmit();
});

// Envio que voltou com erro: reabre o pop-up e mostra a mensagem dentro dele.
const failed = sheets().find(sheet => sheet.hasAttribute('data-open-on-load'));
if (failed) {
  const alert = document.querySelector('.page > .error[role=alert]');
  const body = failed.querySelector('.sheet-body');
  if (alert && body) body.insertBefore(alert.cloneNode(true), body.firstChild);
  open(failed, false);
  // Só um envio com erro deixa dados por salvar; um pop-up que só mostra algo (o link gerado) fecha direto.
  if (alert) failed.dataset.dirty = '1';
}

// Link direto para um editor: ?abrir=<id do pop-up>.
const requested = new URL(location.href).searchParams.get('abrir');
const target = requested && !failed ? document.getElementById(requested) : null;
if (target instanceof HTMLDialogElement && target.classList.contains('sheet')) open(target, false);
