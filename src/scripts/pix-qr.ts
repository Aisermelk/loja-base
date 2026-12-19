import qrcode from 'qrcode-generator';

// Desenha o QR code do Pix no navegador do comprador: o servidor só monta o texto do BR Code.
export function qrSvg(text: string) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const margin = 4;
  let path = '';
  // Módulos escuros seguidos na mesma linha viram um só retângulo.
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      if (!qr.isDark(row, col)) continue;
      let run = 1;
      while (col + run < size && qr.isDark(row, col + run)) run++;
      path += `M${col + margin} ${row + margin}h${run}v1h-${run}z`;
      col += run - 1;
    }
  const total = size + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code do Pix"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

for (const box of document.querySelectorAll<HTMLElement>('[data-pix-qr]')) box.innerHTML = qrSvg(box.dataset.pixQr ?? '');
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    const target = document.getElementById(button.dataset.copy ?? '') as HTMLTextAreaElement | null;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.value);
    } catch {
      target.select();
      document.execCommand('copy');
    }
    const label = button.textContent;
    button.textContent = 'Código copiado';
    setTimeout(() => { button.textContent = label; }, 2500);
  });
}
