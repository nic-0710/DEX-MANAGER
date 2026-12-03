# CAD Workflow

A web app that tracks CAD Operation (Building Design Plans) requests from the Requestor through Admin, Encoder, Checker and the Japan Checker, with role-based logins, DXF/DWG/image/PDF files, notifications, and English and Japanese screens.

- Design: [docs/design.md](docs/design.md)
- Acceptance criteria: the shared "CAD Workflow App: Acceptance Criteria" doc
- Deploying on AWS: [docs/deploy-aws.md](docs/deploy-aws.md)

## Run it on this PC

Needs Node.js 22.13 or newer.

```bash
npm install
node manage.js create-admin admin      # asks for a password (10+ characters)
npm start                              # http://localhost:8000
```

Data is kept in `./data` (database, uploads, backups). Optional sample accounts and plans for trying it out:

```bash
node scripts/seed-demo.js              # demo accounts, password: demo-password-1
```

## Tests

```bash
npm test
```

## Layout

| Path | What it is |
| --- | --- |
| `src/workflow.js` | The rules: which role can move a plan from which status to which |
| `src/routes/` | Pages: requests, plans and queues, admin |
| `src/files.js`, `src/storage.js`, `src/uploads.js` | File checks, local or S3 storage |
| `src/notify.js` | In-app notifications and optional email |
| `src/translations/` | English and Japanese text (`ja.json` is a draft for the Japan team to confirm) |
| `manage.js` | `create-admin`, `backup` |
"# DEX-MANAGER" 
