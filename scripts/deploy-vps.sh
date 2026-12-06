#!/usr/bin/env bash
set -euo pipefail

# One-command isolated installer for TrackPhoneNow on any Ubuntu/Debian VPS.
# Safe to run on servers hosting other projects (uses /var/www/trackphonenow, port 3099, and a dedicated Nginx vhost).

APP_DIR="/var/www/trackphonenow"
APP_PORT="${APP_PORT:-3099}"
REPO_URL="${REPO_URL:-https://github.com/trackphonenow/trackphonenow.git}"

echo "=== 1. Installing system prerequisites (if missing) ==="
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y build-essential git nginx curl

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  sudo npm install -g pm2
fi

echo "=== 2. Deploying TrackPhoneNow to $APP_DIR ==="
sudo mkdir -p "$APP_DIR"
sudo chown -R "$USER:$USER" "$APP_DIR"

if [ -d "$APP_DIR/.git" ]; then
  cd "$APP_DIR"
  git pull origin main
else
  git clone "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
fi

npm install --omit=dev

echo "=== 3. Starting isolated PM2 process on port $APP_PORT ==="
pm2 delete trackphonenow 2>/dev/null || true
PORT="$APP_PORT" pm2 start server.js --name trackphonenow
pm2 save

echo "=== 4. Configuring isolated Nginx vhost ==="
sudo tee /etc/nginx/sites-available/trackphonenow >/dev/null <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name trackphonenow.com www.trackphonenow.com origin-vps.trackphonenow.com;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/trackphonenow /etc/nginx/sites-enabled/trackphonenow
sudo nginx -t
sudo systemctl reload nginx

echo "=== DONE! TrackPhoneNow is live on port $APP_PORT ==="
