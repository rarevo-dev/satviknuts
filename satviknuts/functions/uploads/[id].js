// Serves product photos uploaded from the admin panel (stored in D1).
export async function onRequestGet({ params, env }) {
  const r = await env.DB.prepare('SELECT type, data FROM images WHERE id=?').bind(String(params.id)).first();
  if (!r) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(r.data), { headers: { 'Content-Type': r.type, 'Cache-Control': 'public, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff' } });
}
