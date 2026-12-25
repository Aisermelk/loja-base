declare namespace App {
  interface Locals {
    customer?: import('./modules/customer/auth').Customer | null;
    mode?: import('./modules/admin/mode').StoreMode;
    /** Loja de demonstração (TEMPLATE_PREVIEW=1): modelo escolhido pelo link ?modelo=. */
    preview?: import('./modules/shop/display').Template | null;
  }
}
