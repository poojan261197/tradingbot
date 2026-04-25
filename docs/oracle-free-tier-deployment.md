# Oracle Cloud Free Tier Deployment

This runbook is for a fresh Oracle Cloud VM running the `trading-bot` repo. It does not migrate local SQLite data. It starts clean.

## 1. Create The VM

Use Oracle Cloud Console:

- Shape: `VM.Standard.A1.Flex`
- OCPU / RAM: `2 OCPU`, `8 GB RAM`
- Image: Ubuntu 22.04 or 24.04
- Boot volume: 80-100 GB is comfortable
- SSH key: add your public key
- VCN ingress rules: allow `22`, `80`, and `443`
- Do not open app port `5000` publicly. Nginx proxies to `127.0.0.1:5000`.

SSH in:

```bash
ssh ubuntu@YOUR_ORACLE_PUBLIC_IP
```

## 2. Bootstrap The Server

On the VM:

```bash
sudo apt-get update
sudo apt-get install -y git
git clone YOUR_REPO_URL /tmp/trading-bot
cd /tmp/trading-bot
sudo bash deploy/oracle/bootstrap-ubuntu.sh
```

This installs Node 20, PM2, nginx, certbot, SQLite, build tools, and creates the `tradebot` app user.

## 3. Deploy The App

Run the deploy script as the app user:

```bash
sudo su - tradebot
REPO_URL=YOUR_REPO_URL BRANCH=main bash /tmp/trading-bot/deploy/oracle/deploy-app.sh
```

The first run creates `/opt/tradebot/app/.env` and stops so you can fill secrets safely:

```bash
nano /opt/tradebot/app/.env
```

Set at minimum:

```bash
APCA_API_KEY_ID=...
APCA_API_SECRET_KEY=...
FINNHUB_API_KEY=...
ANTHROPIC_API_KEY=...
```

For the first Oracle session, keep:

```bash
OPTIONS_TRADING=false
OPTIONS_MASTER_ENABLE=
```

Then run deploy again:

```bash
REPO_URL=YOUR_REPO_URL BRANCH=main bash /tmp/trading-bot/deploy/oracle/deploy-app.sh
```

## 4. Create The First User

Still as `tradebot`:

```bash
cd /opt/tradebot/app
npx tsx server/scripts/create-user.ts
```

Use a strong password. This creates a local SQLite user for the web login.

## 5. Enable PM2 On Boot

Still as `tradebot`:

```bash
pm2 status
pm2 save
pm2 startup systemd -u tradebot --hp /home/tradebot
```

PM2 prints one `sudo env PATH=... pm2 startup ...` command. Copy and run that command exactly.

## 6. Configure Nginx

As your SSH user:

```bash
sudo cp /opt/tradebot/app/deploy/oracle/nginx-tradebot.conf.template /etc/nginx/sites-available/tradebot
sudo nano /etc/nginx/sites-available/tradebot
```

Replace `example.com www.example.com` with your real domain.

Enable the site:

```bash
sudo ln -sf /etc/nginx/sites-available/tradebot /etc/nginx/sites-enabled/tradebot
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Point your DNS `A` record to the Oracle public IP, then issue HTTPS:

```bash
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

Production cookies are `Secure`, so login works correctly only over HTTPS.

## 7. Backups

Install a daily SQLite backup cron:

```bash
sudo crontab -e
```

Add:

```cron
15 21 * * * APP_DIR=/opt/tradebot/app BACKUP_DIR=/var/backups/tradebot bash /opt/tradebot/app/deploy/oracle/backup-sqlite.sh >> /var/log/tradebot-backup.log 2>&1
```

Check backups:

```bash
sudo ls -lh /var/backups/tradebot
```

## 8. Operations

Useful commands:

```bash
sudo su - tradebot
cd /opt/tradebot/app
pm2 status
pm2 logs trading-bot --lines 150
curl -fsS http://127.0.0.1:5000/api/health
```

Update app after pushing code:

```bash
sudo su - tradebot
REPO_URL=YOUR_REPO_URL BRANCH=main bash /opt/tradebot/app/deploy/oracle/deploy-app.sh
```

Restart only the app:

```bash
pm2 restart trading-bot --update-env
```

## 9. Fresh-Server Sanity Checks

Before market open:

```bash
curl -fsS http://127.0.0.1:5000/api/health
pm2 logs trading-bot --lines 200
```

Confirm:

- The app starts in `NODE_ENV=production`.
- `/api/health` responds locally.
- Nginx serves the login page over HTTPS.
- Admin tuning shows `OPTIONS_TRADING=false` until you intentionally re-enable it.
- The first market session shows signal flow, regime seed logs, and no recovered-position churn.

## 10. Common Gotchas

- `npm run db:push` can say `No changes detected`; that is normal when the current schema already matches the current SQLite DB.
- Do not run PM2 as root. Run it as `tradebot`.
- Do not expose port `5000` in Oracle ingress. Keep it bound to `127.0.0.1`.
- Do not install with `npm ci --omit=dev`; this app currently runs TypeScript through `tsx`, so dev tooling is needed at runtime.
- If login works locally but not through the domain, HTTPS is likely missing or stale. Production cookies require HTTPS.
