// Envio de imagens no painel.
// 1. Reduz e converte cada foto para WebP no próprio navegador, antes de enviar.
// 2. Gera uma miniatura de até 800 px, enviada no campo "<nome>__thumb".
// 3. Aceita fotos arrastadas para as áreas marcadas com data-dropzone.
// 4. Mostra uma barra de progresso enquanto o formulário com fotos é enviado.
// Sem JavaScript, os formulários continuam funcionando com as fotos originais.

const photoMax = 1800;
const thumbMax = 800;
const quality = 0.82;
const thumbLimit = 1024 * 1024;
const suffix = '__thumb';
const accepted = ['image/jpeg', 'image/png', 'image/webp'];
const work = new WeakMap<HTMLFormElement, Promise<unknown>[]>();

type Canvas = HTMLCanvasElement | OffscreenCanvas;

function canvas(width: number, height: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function blob(target: Canvas, type: string): Promise<Blob | null> {
  if (target instanceof HTMLCanvasElement)
    return new Promise(resolve => target.toBlob(resolve, type, quality));
  return target.convertToBlob({ type, quality }).catch(() => null);
}

async function encode(bitmap: ImageBitmap, max: number, transparent: boolean) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const target = canvas(width, height);
  const context = target.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  const webp = await blob(target, 'image/webp');
  if (webp?.type === 'image/webp') return webp;
  // Navegadores sem WebP: PNG preserva a transparência da logo; fotos viram JPEG.
  return blob(target, transparent ? 'image/png' : 'image/jpeg');
}

const extension = (type: string) => (type === 'image/webp' ? '.webp' : type === 'image/png' ? '.png' : '.jpg');
const rename = (name: string, type: string) => (name.replace(/\.[^./]+$/, '') || 'foto') + extension(type);

export async function shrink(file: File, max = photoMax) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { file, thumb: null as File | null };
  }
  try {
    const transparent = file.type === 'image/png';
    const [main, small] = [await encode(bitmap, max, transparent), await encode(bitmap, thumbMax, transparent)];
    const fits = Math.max(bitmap.width, bitmap.height) <= max && accepted.includes(file.type);
    const keep = !main || (fits && main.size >= file.size);
    return {
      file: keep ? file : new File([main], rename(file.name, main.type), { type: main.type }),
      thumb: small && small.size <= thumbLimit ? new File([small], rename(file.name, small.type), { type: small.type }) : null,
    };
  } finally {
    bitmap.close();
  }
}

const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB'
    : Math.max(1, Math.round(bytes / 1024)) + ' KB';

function status(input: HTMLInputElement) {
  const id = input.name + '-status';
  let element = input.form?.querySelector<HTMLElement>('[data-upload-status="' + input.name + '"]');
  if (!element) {
    element = document.createElement('p');
    element.className = 'muted upload-status';
    element.dataset.uploadStatus = input.name;
    element.id = id;
    element.setAttribute('role', 'status');
    input.insertAdjacentElement('afterend', element);
  }
  return element;
}

function companion(input: HTMLInputElement) {
  const name = input.name + suffix;
  let field = input.form?.querySelector<HTMLInputElement>('input[type="file"][name="' + name + '"]');
  if (!field) {
    field = document.createElement('input');
    field.type = 'file';
    field.name = name;
    field.multiple = true;
    field.hidden = true;
    field.tabIndex = -1;
    field.dataset.thumbnail = '';
    input.insertAdjacentElement('afterend', field);
  }
  return field;
}

function setFiles(input: HTMLInputElement, files: File[]) {
  const transfer = new DataTransfer();
  files.forEach(file => transfer.items.add(file));
  input.files = transfer.files;
}

async function optimize(input: HTMLInputElement) {
  const files = Array.from(input.files ?? []);
  const thumbs = companion(input);
  setFiles(thumbs, []);
  const note = status(input);
  if (!files.length) {
    note.textContent = '';
    return;
  }
  note.textContent = files.length === 1 ? 'Otimizando a foto…' : 'Otimizando ' + files.length + ' fotos…';
  const max = Number(input.dataset.maxSize) || photoMax;
  const results = [];
  for (const file of files) results.push(await shrink(file, max));
  // O usuário pode ter escolhido outras fotos enquanto estas eram processadas.
  if (input.files?.length !== files.length || Array.from(input.files).some((file, i) => file !== files[i])) return;
  setFiles(input, results.map(result => result.file));
  if (results.every(result => result.thumb)) setFiles(thumbs, results.map(result => result.thumb as File));
  const before = files.reduce((total, file) => total + file.size, 0);
  const after = results.reduce((total, result) => total + result.file.size, 0);
  const label = files.length === 1 ? 'Foto pronta' : files.length + ' fotos prontas';
  note.textContent = after < before ? label + ': ' + size(before) + ' → ' + size(after) + '.' : label + '.';
}

const canTransfer = (() => {
  try {
    return typeof DataTransfer !== 'undefined' && !!new DataTransfer().items;
  } catch {
    return false;
  }
})();

function isPhotoInput(target: EventTarget | null): target is HTMLInputElement {
  return target instanceof HTMLInputElement && target.type === 'file' && !('thumbnail' in target.dataset) &&
    target.accept.includes('image') && !!target.form;
}

if (canTransfer) {
  document.addEventListener('change', event => {
    if (!isPhotoInput(event.target)) return;
    const input = event.target;
    const form = input.form!;
    const task = optimize(input).catch(() => {
      status(input).textContent = 'As fotos serão enviadas sem otimização.';
    });
    work.set(form, [...(work.get(form) ?? []), task]);
  });

  for (const zone of document.querySelectorAll<HTMLElement>('[data-dropzone]')) {
    const input = document.getElementById(zone.dataset.dropzone ?? '') as HTMLInputElement | null;
    if (!input) continue;
    zone.addEventListener('dragover', event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      zone.classList.add('dropping');
    });
    zone.addEventListener('dragleave', event => {
      if (!zone.contains(event.relatedTarget as Node | null)) zone.classList.remove('dropping');
    });
    zone.addEventListener('drop', event => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      zone.classList.remove('dropping');
      const dropped = Array.from(event.dataTransfer.files).filter(file => file.type.startsWith('image/'));
      if (!dropped.length) return;
      const current = input.multiple ? Array.from(input.files ?? []) : [];
      setFiles(input, input.multiple ? [...current, ...dropped] : dropped.slice(0, 1));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
}

function progress(form: HTMLFormElement) {
  let box = form.querySelector<HTMLElement>('.upload-progress');
  if (!box) {
    box = document.createElement('div');
    box.className = 'upload-progress';
    box.setAttribute('role', 'status');
    box.innerHTML = '<progress max="100" value="0"></progress><span></span>';
    form.appendChild(box);
  }
  return { bar: box.querySelector('progress')!, text: box.querySelector('span')!, box };
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.enctype !== 'multipart/form-data') return;
  const withFiles = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"]'))
    .some(input => !('thumbnail' in input.dataset) && input.files?.length);
  if (!withFiles || typeof XMLHttpRequest === 'undefined') return;
  event.preventDefault();
  if (form.dataset.sending) return;
  form.dataset.sending = '1';
  const buttons = Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="submit"], button:not([type])'));
  buttons.forEach(button => (button.disabled = true));
  const { bar, text, box } = progress(form);
  text.textContent = 'Preparando fotos…';
  await Promise.all(work.get(form) ?? []);
  let data: FormData;
  try {
    data = new FormData(form, event.submitter);
  } catch {
    data = new FormData(form);
  }
  // getAttribute: um campo chamado "action" encobre form.action.
  const action = new URL(form.getAttribute('action') || location.href, location.href).href;
  const request = new XMLHttpRequest();
  request.open('POST', action);
  request.upload.addEventListener('progress', item => {
    if (!item.lengthComputable) return;
    const percent = Math.round((item.loaded / item.total) * 100);
    bar.value = percent;
    text.textContent = percent < 100 ? 'Enviando… ' + percent + '%' : 'Salvando…';
  });
  request.addEventListener('load', () => {
    if (request.responseURL && request.responseURL !== new URL(action, location.href).href) {
      location.assign(request.responseURL);
      return;
    }
    document.open();
    document.write(request.responseText);
    document.close();
  });
  request.addEventListener('error', () => {
    delete form.dataset.sending;
    buttons.forEach(button => (button.disabled = false));
    box.remove();
    alert('Não foi possível enviar. Confira a conexão e tente novamente.');
  });
  request.send(data);
});
