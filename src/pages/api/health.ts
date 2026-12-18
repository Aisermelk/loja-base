import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

// Cheap readiness probe. Do not expose customer data or internal errors.
export const GET: APIRoute = async () => {
  let ready = false;
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n, EXISTS(
        SELECT 1 FROM pragma_table_info('orders') WHERE name='payment_provider'
      ) AS payment_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('store_settings') WHERE name='banner_id'
      ) AS banner_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('store_settings') WHERE name='mobile_banner_id'
      ) AS mobile_banner_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('store_settings') WHERE name='logo_id'
      ) AS logo_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('store_settings') WHERE name='public_details'
      ) AS contacts_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('products') WHERE name='video_id'
      ) AS video_schema, EXISTS(
        SELECT 1 FROM pragma_table_info('customers') WHERE name='guest_email'
      ) AS guest_schema
      FROM sqlite_schema WHERE type = ? AND name IN (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        'table',
        'products',
        'variants',
        'admin_sessions',
        'login_limits',
        'media',
        'stock_movements',
        'store_settings',
        'product_images',
        'customers',
        'customer_sessions',
        'addresses',
        'orders',
        'order_items',
        'checkout_quotes',
        'payment_events',
        'order_history',
        'shipping_settings',
        'media_deletions',
        'categories',
        'tags',
        'product_tags',
        'integration_settings',
        'state_freight',
        'customer_crm',
        'leads',
        'store_optimization',
        'storefront_highlights',
      )
      .first<{ n: number; payment_schema: number; banner_schema: number; mobile_banner_schema: number; logo_schema: number; contacts_schema: number; video_schema: number; guest_schema: number }>();
    ready = row?.n === 27 && row.payment_schema === 1 && row.banner_schema === 1 && row.mobile_banner_schema === 1 && row.logo_schema === 1 && row.contacts_schema === 1 && row.video_schema === 1 && row.guest_schema === 1 && typeof env.MEDIA?.head === 'function';
  } catch {
    console.error('Banco do catálogo indisponível.');
  }
  return Response.json(
    { ready },
    {
      status: ready ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
};
