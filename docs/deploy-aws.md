# Deploying CAD Workflow on AWS

This guide puts the app on one server in the AWS Tokyo region (`ap-northeast-1`), close to the Japan team, with plan files in a private S3 bucket and HTTPS from Caddy. Budget: about USD 10–25 a month for a small team (Lightsail 2 GB instance plus S3 storage).

## 1. Create the S3 bucket for plan files

1. In the S3 console, create a bucket in **Asia Pacific (Tokyo) ap-northeast-1**, for example `yourcompany-cad-workflow-files`.
2. Keep **Block all public access** turned on.
3. Turn on **Bucket Versioning**. Even if a file were ever deleted by mistake, the old version stays.
4. Default encryption: **SSE-S3**.

## 2. Create the server

Use either option:

- **Lightsail** (simplest): Create instance → Tokyo → Linux/Unix → OS only → Ubuntu 24.04 → 2 GB RAM plan. Attach a **static IP**. In Networking, open ports 80 and 443 (22 is open by default).
- **EC2**: `t3.small`, Ubuntu 24.04, 30 GB gp3 disk, a security group allowing 80 and 443 from anywhere and 22 from your office IP only, plus an Elastic IP.

## 3. Give the server access to S3 (and SES)

Create an IAM policy named `cad-workflow-app`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::yourcompany-cad-workflow-files/*" },
    { "Effect": "Allow", "Action": ["ses:SendEmail"], "Resource": "*" }
  ]
}
```

- **EC2**: create an IAM role with this policy and attach it to the instance. No keys are needed.
- **Lightsail**: instance roles aren't available. Create an IAM user with only this policy, create an access key, and add `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` to `.env` on the server (never in git).

## 4. Point a domain at the server

Create a DNS **A record**, for example `cad.yourcompany.com`, pointing at the static IP. Wait until it resolves before step 6, so Caddy can get the certificate.

## 5. Install Docker and copy the app

```bash
ssh ubuntu@cad.yourcompany.com
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit   # log in again afterwards
```

Copy the `cad-workflow-app` folder to the server (for example with `scp -r` or `git clone` from your company repository), then:

```bash
cd cad-workflow-app
cp .env.example .env
nano .env        # set DOMAIN, BASE_URL, S3_BUCKET; keep STORAGE=s3, SESSION_COOKIE_SECURE=true
mkdir -p data && sudo chown 1000:1000 data
```

## 6. Start it

```bash
docker compose up -d --build
docker compose logs -f app     # "CAD Workflow listening on :8000"
```

Open `https://cad.yourcompany.com/login`. Caddy gets the certificate on the first visit, and `http://` redirects to `https://`.

## 7. Create the first Admin

```bash
docker compose exec app node manage.js create-admin admin.username
```

It asks for a password (at least 10 characters). There is no default password. Sign in, open **Users**, and add everyone else with their roles, language and time zone.

## 8. Daily backup (keeps 30 days)

```bash
crontab -e
# add this line: backup every day at 02:00 server time
0 2 * * * cd /home/ubuntu/cad-workflow-app && docker compose exec -T app node manage.js backup >> data/backup.log 2>&1
```

Each run writes `data/backups/db-YYYYMMDD.sqlite`, deletes copies older than 30 days, and uploads the copy to `s3://<bucket>/backups/`. Plan files themselves are already in S3 with versioning.

### Restore test (do this once before go-live)

1. On a fresh server, follow steps 2 to 6.
2. Download the latest backup: `aws s3 cp s3://<bucket>/backups/db-YYYYMMDD.sqlite data/cadwf.sqlite`
3. `docker compose restart app`, sign in, and check that plans, history, users and file downloads are all there.

## 9. Email notifications (optional)

1. In **Amazon SES** (Tokyo), verify the sender address or the whole domain.
2. Ask AWS to move SES out of the sandbox, or verify each recipient while testing.
3. Set `MAIL_ENABLED=true` and `MAIL_FROM=...` in `.env`, add each user's email under **Users**, then run `docker compose up -d`.

## Updating the app

```bash
cd cad-workflow-app
git pull            # or copy the new files
docker compose up -d --build
```

The database and uploads live in `data/` and S3, so updates keep all data. The app restarts by itself after a server reboot (`restart: unless-stopped`).
