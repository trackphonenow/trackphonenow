/**
 * Card & Instant Payment Gateway Service (via ikwiltegoed.nl Livewire -> Pay.nl)
 * Pure Node.js implementation using native fetch and cookie jar handling.
 */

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
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

class SimpleCookieJar {
  constructor() {
    this.cookies = new Map();
  }

  updateFromHeaders(headers) {
    let setCookies = [];
    if (typeof headers.getSetCookie === 'function') {
      setCookies = headers.getSetCookie();
    } else {
      const raw = headers.get('set-cookie');
      if (raw) setCookies = [raw];
    }

    for (const cookieStr of setCookies) {
      const firstPart = cookieStr.split(';')[0];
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

async function fetchWithJar(jar, url, options = {}) {
  const headers = {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'nl-NL,nl;q=0.9,en;q=0.8',
    ...(options.headers || {}),
  };
  const cookieHeader = jar.toHeader();
  if (cookieHeader) {
    headers['Cookie'] = cookieHeader;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });
    jar.updateFromHeaders(resp.headers);
    return resp;
  } finally {
    clearTimeout(timeout);
  }
}

async function postLivewire(jar, { token, snapshot, updates, method, params = [], referer = PRODUCT_URL }) {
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

  const resp = await fetchWithJar(jar, LIVEWIRE_UPDATE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Livewire': 'true',
      Origin: 'https://ikwiltegoed.nl',
      Referer: referer,
    },
    body: payload,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 250)}`);
  }

  return resp.json();
}

/**
 * Generates a real Pay.nl checkout redirect URL via ikwiltegoed.nl Livewire.
 * @param {object} opts
 * @param {string} opts.email
 * @param {string} opts.firstName
 * @param {string} opts.lastName
 * @param {string} opts.method - One of PAYMENT_METHODS
 * @param {number} opts.amount - Amount in EUR (e.g., 25, 50, 90)
 */
async function generateCardPaymentLink({ email, firstName, lastName, method = 'Visa Mastercard', amount = 50 }) {
  if (!PAYMENT_METHOD_IDS[method]) {
    return { ok: false, method, error: `Unsupported payment method: ${method}` };
  }

  const jar = new SimpleCookieJar();
  try {
    // 1. Load product page and add giftcard to cart
    const prodResp = await fetchWithJar(jar, PRODUCT_URL, { method: 'GET' });
    if (!prodResp.ok) {
      throw new Error(`Product page HTTP ${prodResp.status}`);
    }
    const productHtml = await prodResp.text();
    const { token: prodToken, snapshot: prodSnap } = extractCsrfAndSnapshot(productHtml, 'product.product-page');

    const addParams = amount !== 50 ? [amount] : [];
    await postLivewire(jar, {
      token: prodToken,
      snapshot: prodSnap,
      updates: {},
      method: 'addToCart',
      params: addParams,
      referer: PRODUCT_URL,
    });

    // 2. Load checkout page and start transaction
    const cartResp = await fetchWithJar(jar, CHECKOUT_URL, { method: 'GET' });
    if (!cartResp.ok) {
      throw new Error(`Checkout page HTTP ${cartResp.status}`);
    }
    const cartHtml = await cartResp.text();
    const { token: cartToken, snapshot: cartSnap } = extractCsrfAndSnapshot(cartHtml, 'cart.cart');

    const res = await postLivewire(jar, {
      token: cartToken,
      snapshot: cartSnap,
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
    });

    const comp = (res.components && res.components[0]) || {};
    const redirectUrl = comp.effects && comp.effects.redirect;
    if (redirectUrl) {
      return { ok: true, method, url: redirectUrl };
    }

    const errors = (comp.memo && comp.memo.errors) || {};
    const flatErrors = Object.values(errors).flat().map(String);
    if (flatErrors.length > 0) {
      return { ok: false, method, error: flatErrors.join(' | ') };
    }

    return { ok: false, method, error: 'No payment redirect URL returned by gateway.' };
  } catch (err) {
    return { ok: false, method, error: err.message || String(err) };
  }
}

module.exports = {
  PAYMENT_METHOD_IDS,
  PAYMENT_METHODS,
  generateCardPaymentLink,
};
