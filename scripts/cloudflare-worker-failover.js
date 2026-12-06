/**
 * Cloudflare Worker: Zero-Downtime Automatic Failover (Linux VPS -> Render Backup)
 *
 * Routes to attach in Cloudflare:
 *   - trackphonenow.com/*
 *   - www.trackphonenow.com/*
 *
 * To switch to a new Linux server anytime, simply update the IP of:
 *   origin-vps.trackphonenow.com (DNS A record, Proxied: OFF)
 */

const VPS_ORIGIN = "http://origin-vps.trackphonenow.com";
const RENDER_ORIGIN = "https://trackphonenow.onrender.com";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const vpsUrl = VPS_ORIGIN + url.pathname + url.search;
    const renderUrl = RENDER_ORIGIN + url.pathname + url.search;

    const clientIp = request.headers.get("CF-Connecting-IP") || "";
    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.set("X-Forwarded-Host", url.hostname);
    if (clientIp) forwardHeaders.set("X-Forwarded-For", clientIp);
    forwardHeaders.delete("host");

    const hasBody = !["GET", "HEAD"].includes(request.method);
    const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);

    try {
      const vpsRes = await fetch(vpsUrl, {
        method: request.method,
        headers: forwardHeaders,
        body: bodyBuffer,
        redirect: "manual",
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (vpsRes.status < 500) {
        const resHeaders = new Headers(vpsRes.headers);
        resHeaders.set("X-Served-By-Origin", "linux-vps");
        return new Response(vpsRes.body, {
          status: vpsRes.status,
          statusText: vpsRes.statusText,
          headers: resHeaders,
        });
      }
    } catch (_) {
      clearTimeout(timer);
    }

    // Automatic instant failover to Render if Linux VPS is down or timed out
    const renderRes = await fetch(renderUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: bodyBuffer,
      redirect: "manual",
    });
    const resHeaders = new Headers(renderRes.headers);
    resHeaders.set("X-Served-By-Origin", "render-backup");
    return new Response(renderRes.body, {
      status: renderRes.status,
      statusText: renderRes.statusText,
      headers: resHeaders,
    });
  },
};
