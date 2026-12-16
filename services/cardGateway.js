/**
 * Card & Instant Payment Gateway Service (via ikwiltegoed.nl Livewire -> Pay.nl)
 * Pure Node.js implementation with CookieJar and optional HTTP/HTTPS/SOCKS5 Proxy support.
 */

const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');

const DIRECT_KEEPALIVE_AGENT = new https.Agent({ keepAlive: true, maxSockets: 16 });

const PRODUCT_URL_25 = 'https://ikwiltegoed.nl/product/playstation-network-card-25-euro';
const PRODUCT_URL = 'https://ikwiltegoed.nl/product/airbnb-giftcard';
const CHECKOUT_URL = 'https://ikwiltegoed.nl/winkelmand';
const LIVEWIRE_UPDATE_URL = 'https://ikwiltegoed.nl/livewire/update';

const PAYMENT_METHOD_IDS = {
  'Visa Mastercard': 6,
  'Apple Pay': 3,
  'Google Pay': 5,
  'iDEAL': 1,
  'Bancontact': 2,
  'Maestro': 7,
  'Click2Pay': 8,
};

const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD_IDS);

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
  'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

/**
 * Normalizes proxy strings including:
 * - http://user:pass@host:port
 * - socks5://user:pass@host:port
 * - host:port:user:pass (auto-converted to http://user:pass@host:port)
 * - host:port (auto-converted to http://host:port)
 */
function normalizeProxyUrl(rawProxy) {
  if (!rawProxy) return '';
  const trimmed = String(rawProxy).trim();
  if (!trimmed) return '';
  if (/^(https?|socks[45]?):\/\//i.test(trimmed)) {
    return trimmed;
  }
  const parts = trimmed.split(':');
  if (parts.length === 4) {
    const [host, port, user, pass] = parts;
    const scheme = (port === '12000' || user.startsWith('geonode_')) ? 'socks5' : 'http';
    return `${scheme}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
  }
  if (parts.length === 2) {
    const scheme = parts[1] === '12000' ? 'socks5' : 'http';
    return `${scheme}://${trimmed}`;
  }
  return `http://${trimmed}`;
}

function createProxyAgent(proxyUrl) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) return DIRECT_KEEPALIVE_AGENT;
  const opts = { keepAlive: true, timeout: 7000 };
  if (/^socks/i.test(normalized)) {
    return new SocksProxyAgent(normalized, opts);
  }
  return new HttpsProxyAgent(normalized, opts);
}

/**
 * Dynamically injects visitor country/city geo-targeting into supported residential proxies (e.g. Geonode)
 * or template URLs ({country}, {city}, {session}).
 */
function buildGeoProxyUrl(rawProxy, { countryCode = '', city = '', sessionId = '', includeCity = true } = {}) {
  const normalized = normalizeProxyUrl(rawProxy);
  if (!normalized) return '';

  const cc = (countryCode || '').trim().toLowerCase();
  const cleanCity = includeCity ? (city || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const sess = (sessionId || '').trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);

  let out = normalized
    .replace(/\{country\}/gi, cc || 'us')
    .replace(/\{city\}/gi, cleanCity || '')
    .replace(/\{session\}/gi, sess || 'tpn');

  // Auto-enhance Geonode usernames (e.g. geonode_USER-country-fr-lifetime-30-session-XXX)
  try {
    const u = new URL(out);
    if (u.username && u.username.startsWith('geonode_') && cc) {
      let uname = u.username;
      if (/-country-[a-z]{2}/i.test(uname)) {
        uname = uname.replace(/-country-[a-z]{2}(-city-[a-z0-9]+)?/i, `-country-${cc}${cleanCity ? `-city-${cleanCity}` : ''}`);
      } else {
        uname = `${uname}-country-${cc}${cleanCity ? `-city-${cleanCity}` : ''}`;
      }
      if (sess && /-session-[a-zA-Z0-9]+/i.test(uname)) {
        uname = uname.replace(/-session-[a-zA-Z0-9]+/i, `-session-${sess}`);
      }
      u.username = uname;
      out = u.toString();
    }
  } catch (_) {}

  return out;
}

class SimpleCookieJar {
  constructor() {
    this.cookies = new Map();
  }

  updateFromSetCookieHeader(setCookieHeader) {
    if (!setCookieHeader) return;
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
    for (const cookieStr of list) {
      const firstPart = String(cookieStr).split(';')[0];
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx > 0) {
        const name = firstPart.slice(0, eqIdx).trim();
        const val = firstPart.slice(eqIdx + 1).trim();
        this.cookies.set(name, val);
      }
    }
  }

  toHeader() {
    if (this.cookies.size === 0) return '';
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'");
}

function extractCsrfAndSnapshot(pageHtml, componentName) {
  const csrfMatch = pageHtml.match(/"csrf":"([^"]+)"/);
  if (!csrfMatch) {
    throw new Error(`Could not find CSRF token for ${componentName}`);
  }
  const token = csrfMatch[1];

  const snapRegex = /wire:snapshot="([^"]+)"/g;
  let match;
  while ((match = snapRegex.exec(pageHtml)) !== null) {
    const decoded = decodeHtmlEntities(match[1]);
    try {
      const obj = JSON.parse(decoded);
      if (obj && obj.memo && obj.memo.name === componentName) {
        return { token, snapshot: decoded };
      }
    } catch (_) {
      // ignore malformed snapshot
    }
  }

  throw new Error(`Could not find Livewire snapshot for ${componentName}`);
}

function requestWithJar(jar, targetUrl, { method = 'GET', headers = {}, body = null, agent = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const reqHeaders = {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'nl-NL,nl;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate',
      Connection: 'keep-alive',
      ...headers,
    };

    const cookieHeader = jar.toHeader();
    if (cookieHeader) {
      reqHeaders['Cookie'] = cookieHeader;
    }
    if (body) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method,
        headers: reqHeaders,
        agent,
        timeout: 7500,
      },
      (res) => {
        jar.updateFromSetCookieHeader(res.headers['set-cookie']);

        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const rawBuf = Buffer.concat(chunks);
          const enc = (res.headers['content-encoding'] || '').toLowerCase();
          const finish = (err, buf) => {
            if (err) return reject(err);
            resolve({ status: res.statusCode || 0, headers: res.headers, text: buf.toString('utf8') });
          };
          if (enc === 'gzip') {
            zlib.gunzip(rawBuf, finish);
          } else if (enc === 'deflate') {
            zlib.inflate(rawBuf, finish);
          } else {
            finish(null, rawBuf);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Gateway request timed out'));
    });
    req.on('error', reject);

    if (body) req.write(body);
    req.end();
  });
}

async function postLivewire(jar, { token, snapshot, updates, method, params = [], referer = PRODUCT_URL, agent }) {
  const payload = JSON.stringify({
    _token: token,
    components: [
      {
        snapshot,
        updates,
        calls: [{ path: '', method, params }],
      },
    ],
  });

  const resp = await requestWithJar(jar, LIVEWIRE_UPDATE_URL, {
    method: 'POST',
    agent,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Livewire': 'true',
      Origin: 'https://ikwiltegoed.nl',
      Referer: referer,
    },
    body: payload,
  });

  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`HTTP ${resp.status}: ${resp.text.slice(0, 250)}`);
  }

  return JSON.parse(resp.text);
}

/**
 * Pre-warmed cart session pool keyed by "<amount>_<countryCode>"
 * Stores { jar, cartToken, cartSnap, agent, isProxy, createdAt } for up to 10 minutes
 * so customer checkout only executes Step 4 (startTransaction) in ~1.5-3.5s.
 */
const WARM_CART_POOL = new Map();
const WARM_TTL_MS = 10 * 60 * 1000;
const WARMING_IN_FLIGHT = new Set();

async function prepareCartSession({ amount = 50, proxyUrl = '', geo = {} }) {
  const countryProxy = buildGeoProxyUrl(proxyUrl, { ...geo, includeCity: false });
  const attempts = [];
  if (countryProxy) attempts.push({ agent: createProxyAgent(countryProxy), isProxy: true });
  attempts.push({ agent: DIRECT_KEEPALIVE_AGENT, isProxy: false });

  let lastError = 'Gateway unavailable';
  for (const { agent, isProxy } of attempts) {
    const jar = new SimpleCookieJar();
    try {
      const useFixed25 = Number(amount) <= 25;
      const targetProdUrl = useFixed25 ? PRODUCT_URL_25 : PRODUCT_URL;
      const prodResp = await requestWithJar(jar, targetProdUrl, { method: 'GET', agent });
      if (prodResp.status < 200 || prodResp.status >= 300) {
        throw new Error(`Product page HTTP ${prodResp.status}`);
      }
      const { token: prodToken, snapshot: prodSnap } = extractCsrfAndSnapshot(prodResp.text, 'product.product-page');

      const addUpdates = useFixed25 ? {} : { value: Number(amount) };
      await postLivewire(jar, {
        token: prodToken,
        snapshot: prodSnap,
        updates: addUpdates,
        method: 'addToCart',
        params: [],
        referer: targetProdUrl,
        agent,
      });

      const cartResp = await requestWithJar(jar, CHECKOUT_URL, { method: 'GET', agent });
      if (cartResp.status < 200 || cartResp.status >= 300) {
        throw new Error(`Checkout page HTTP ${cartResp.status}`);
      }
      const { token: cartToken, snapshot: cartSnap } = extractCsrfAndSnapshot(cartResp.text, 'cart.cart');

      return { jar, cartToken, cartSnap, agent, isProxy, createdAt: Date.now() };
    } catch (err) {
      lastError = err.message || String(err);
      if (isProxy) {
        console.warn('[CardGateway] Proxy prepareCart failed, falling back to direct:', lastError);
        continue;
      }
    }
  }
  throw new Error(lastError);
}

function prewarmCartInBackground({ amount = 50, proxyUrl = '', geo = {} }) {
  const cc = (geo.countryCode || 'FR').toUpperCase();
  const key = `${amount}_${cc}`;
  if (WARMING_IN_FLIGHT.has(key)) return;
  WARMING_IN_FLIGHT.add(key);
  prepareCartSession({ amount, proxyUrl, geo })
    .then((sess) => {
      WARM_CART_POOL.set(key, sess);
    })
    .catch(() => {})
    .finally(() => {
      WARMING_IN_FLIGHT.delete(key);
    });
}

/**
 * Generates a real Pay.nl checkout redirect URL via ikwiltegoed.nl Livewire.
 * Uses pre-warmed cart session when available (~1.5-3.5s), then replenishes in background.
 */
async function generateCardPaymentLink({
  email,
  firstName,
  lastName,
  method = 'Visa Mastercard',
  amount = 50,
  proxyUrl = process.env.PAYMENT_PROXY_URL || '',
  geo = {},
}) {
  if (!PAYMENT_METHOD_IDS[method]) {
    return { ok: false, method, error: `Unsupported payment method: ${method}` };
  }

  const cc = (geo.countryCode || 'FR').toUpperCase();
  const poolKey = `${amount}_${cc}`;
  let session = WARM_CART_POOL.get(poolKey);
  if (session) {
    WARM_CART_POOL.delete(poolKey);
    if (Date.now() - session.createdAt > WARM_TTL_MS) {
      session = null;
    }
  }

  // Trigger background replenishment for the next customer immediately
  setImmediate(() => prewarmCartInBackground({ amount, proxyUrl, geo: { ...geo, countryCode: cc } }));

  const tryFinishCheckout = async (sess) => {
    const res = await postLivewire(sess.jar, {
      token: sess.cartToken,
      snapshot: sess.cartSnap,
      updates: {
        email: email.trim(),
        emailConfirmation: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        paymentMethodId: PAYMENT_METHOD_IDS[method],
      },
      method: 'startTransaction',
      params: [],
      referer: CHECKOUT_URL,
      agent: sess.agent,
    });

    const comp = (res.components && res.components[0]) || {};
    const redirectUrl = comp.effects && comp.effects.redirect;
    if (redirectUrl) {
      return { ok: true, method, url: redirectUrl, proxied: sess.isProxy };
    }

    const errors = (comp.memo && comp.memo.errors) || {};
    const flatErrors = Object.values(errors).flat().map(String);
    if (flatErrors.length > 0) {
      return { ok: false, method, error: flatErrors.join(' | ') };
    }
    return { ok: false, method, error: 'No payment redirect URL returned by gateway.' };
  };

  if (session) {
    try {
      const fastRes = await tryFinishCheckout(session);
      if (fastRes.ok) return fastRes;
    } catch (err) {
      console.warn('[CardGateway] Warm session failed, retrying fresh:', err.message);
    }
  }

  try {
    const freshSession = await prepareCartSession({ amount, proxyUrl, geo });
    return await tryFinishCheckout(freshSession);
  } catch (err) {
    return { ok: false, method, error: err.message || String(err) };
  }
}

module.exports = {
  PAYMENT_METHOD_IDS,
  PAYMENT_METHODS,
  normalizeProxyUrl,
  buildGeoProxyUrl,
  prewarmCartInBackground,
  generateCardPaymentLink,
};
