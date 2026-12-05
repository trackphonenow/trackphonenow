# TrackPhoneNow — Carrier-Grade Mobile Geolocation & Recovery Platform

> **Live Production Platform:** [https://trackphonenow.com](https://trackphonenow.com)

TrackPhoneNow is a cloud-based mobile geolocation and device recovery platform built on GSMA & 3GPP carrier lookup architecture, real-time satellite GPS telemetry, and instant pass activation.

---

## Live Platform Endpoints

- **Official Website:** [https://trackphonenow.com](https://trackphonenow.com)
- **Client Console & Dashboard:** [https://trackphonenow.com/dashboard](https://trackphonenow.com/dashboard)
- **Account Sign In / Register:** [https://trackphonenow.com/auth](https://trackphonenow.com/auth)
- **Device Recovery Guides:** [https://trackphonenow.com/blog/](https://trackphonenow.com/blog/)

---

## Key Capabilities

1. **Carrier & HLR Network Resolution:**
   - Identifies active mobile operator, country code, and network routing status across 194 countries.
2. **Real-Time Satellite & Interactive Map Console (`/dashboard`):**
   - Live **Leaflet.js** satellite and street map views with accuracy radius indicator (±3.5m).
   - Real-time **Server-Sent Events (SSE)** updates when target coordinates are received.
   - Offline Auto-Wake Watchdog with WhatsApp and email status alerts.
3. **Zero-App Target Compatibility:**
   - Works across iOS (iPhone) and Android handsets without requiring any target app or APK installation.
4. **Integrated Checkout & Pass Activation:**
   - Supports Visa / Mastercard, Apple Pay, Google Pay, iDEAL, Bancontact, Maestro, Click2Pay, and Cryptocurrency (USDT, BTC, ETH, SOL, LTC).

---

## Local Development

```bash
npm install
npm start
```

By default, the Express server runs on `process.env.PORT || 3000` and syncs with Turso LibSQL / local SQLite (`data/TrackPhoneNow.db`).

---

## Tech Stack

- **Backend:** Node.js, Express.js, Server-Sent Events (SSE), Turso LibSQL / Better-SQLite3
- **Frontend:** HTML5, Tailwind CSS, Leaflet.js, Web Audio API
- **SEO & Discovery:** JSON-LD Product & TechArticle Schema, XML Sitemap, Multi-Repo GitHub Documentation Engine
