declare namespace App {
  interface Locals {
    customer?: import('./modules/customer/auth').Customer | null;
    mode?: import('./modules/admin/mode').StoreMode;
  }
}
