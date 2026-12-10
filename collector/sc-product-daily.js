// Runs inside a signed-in TikTok Shop Affiliate Center page
// (affiliate-us.tiktok.com for US, affiliate.tiktok.com for UK/DE).
// Same analytics request the CRM collector uses (melaxin-creator-crm/scripts/seller-center/payload.js):
// one call per day, filtered to the given product IDs.
// cfg: { shopRegion, sellerId, tz (seconds east of UTC), products: [pid], days }
async (cfg) => {
  const DAY = 86400;
  const TZ = cfg.tz;
  const LIST = "/api/v1/oec/affiliate/compass/transaction/detail_list/get";
  const AVAILABLE = "/api/v1/oec/affiliate/compass/available_date/get";
  const qs = new URLSearchParams({
    user_language: "en",
    aid: "4331",
    app_name: "i18n_ecom_alliance",
    device_platform: "web",
    shop_region: cfg.shopRegion,
    oec_seller_id: cfg.sellerId,
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = (path, body) =>
    new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("POST", `${path}?${qs}`);
      x.timeout = 30000;
      x.setRequestHeader("content-type", "application/json");
      x.onload = () => {
        try {
          resolve(JSON.parse(x.responseText));
        } catch {
          reject(new Error(`HTTP ${x.status}`));
        }
      };
      x.onerror = () => reject(new Error("network error"));
      x.ontimeout = () => reject(new Error("timeout"));
      x.send(JSON.stringify(body));
    });
  let calls = 0;
  async function api(path, body) {
    let last;
    for (let attempt = 0; attempt < 4; attempt++) {
      calls++;
      try {
        const r = await post(path, body);
        if (r.code === 0 || r.code === 16048003) return r;
        last = `${r.code} ${r.message}`;
      } catch (err) {
        last = String(err && err.message ? err.message : err);
      }
      await sleep(1500 * (attempt + 1));
    }
    return { code: -1, message: last ?? "failed" };
  }
  const td = (start, end) => ({ granularity_type: 1, timezone_offset: TZ, start_time: start, end_time: end, time_option_type: 1, time_context: "" });
  const dayStart = (s) => Date.parse(`${s}T00:00:00Z`) / 1000 - TZ;
  const dayStr = (t) => new Date((t + TZ) * 1000).toISOString().slice(0, 10);
  const num = (m) => (m == null ? 0 : Number(m.amount ?? m.value ?? 0) || 0);
  const METRICS = [1, 3, 2, 4, 9, 20, 13, 14, 19, 6, 24, 22, 16, 17, 18, 25, 26, 23, 5, 15];
  const productList = (start, end, filter, size = 50) =>
    api(LIST, {
      params: { detail_list_type: 2, product_list_params: [{ time_descriptor: td(start, end), metric_types: METRICS, page_param: { page_no: 1, page_size: size }, filter }] },
      module_type: 104,
    });

  // Latest day Seller Center has published.
  let latest = null;
  const r0 = await api(AVAILABLE, { module_types: [104], locale: "en" });
  const ends = (r0.data?.available_time_range_list ?? []).map((m) => Number(m.end_time)).filter(Boolean);
  if (ends.length) latest = dayStart(dayStr(Math.min(...ends) - 1));
  if (latest != null) {
    const r = await productList(latest, latest + DAY, {}, 1);
    if (!(r.code === 0 && (r.data?.product_list_segments?.[0]?.total ?? 0) > 0)) latest = null;
  }
  if (latest == null) {
    let t = dayStart(dayStr(Date.now() / 1000)) - DAY;
    for (let i = 0; i < 8 && latest == null; i++, t -= DAY) {
      const r = await productList(t, t + DAY, {}, 1);
      if (r.code === 0 && (r.data?.product_list_segments?.[0]?.total ?? 0) > 0) latest = t;
    }
  }
  if (latest == null) throw new Error("Seller Center has no recent data (sign-in expired?)");

  const products = {};
  const rows = [];
  const errors = [];
  for (let k = 0; k < cfg.days; k++) {
    const s = latest - k * DAY;
    const r = await productList(s, s + DAY, { product_ids: cfg.products }, 50);
    if (r.code === 16048003) break; // older than Seller Center keeps
    if (r.code !== 0) {
      errors.push(`${dayStr(s)}: ${r.message}`);
      continue;
    }
    const seen = new Set();
    for (const p of r.data.product_list_segments[0].product_performances ?? []) {
      const m = p.product_metrics;
      const id = p.product_base.id;
      seen.add(id);
      products[id] = { id, title: p.product_base.title ?? null, cover: p.product_base.cover?.thumb_url_list?.[0] ?? null };
      rows.push({ day: dayStr(s), pid: id, units: num(m.product_items_sold_cnt), videos: num(m.product_video_cnt), lives: num(m.product_live_cnt), gmv: num(m.product_gmv) });
    }
    for (const id of cfg.products) if (!seen.has(id)) rows.push({ day: dayStr(s), pid: id, units: 0, videos: 0, lives: 0, gmv: 0 });
    await sleep(200);
  }
  return { through: dayStr(latest), calls, products, rows, errors };
}
