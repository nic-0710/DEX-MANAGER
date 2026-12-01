# CAD Workflow App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bilingual (English and Japanese) web app with role-based logins that tracks CAD Operation plans from request to Japan sign-off, storing DXF, DWG, image and PDF files.

**Architecture:** A Flask app factory with server-rendered Jinja pages. The workflow is a pure state machine in `app/workflow.py` that all views call. Files go through a `Storage` interface: local disk in development, S3 in production. The app is packaged with Docker for one EC2 or Lightsail host.

**Tech Stack:** Python 3.12, Flask 3, Flask-SQLAlchemy (SQLite), Flask-WTF (CSRF), Werkzeug password hashing, boto3 (S3, SES), pytest, moto (S3 in tests), gunicorn, Docker.

**Spec:** `cad-workflow-app/docs/design.md`

## Global Constraints

- Allowed upload types: `.dxf`, `.dwg`, `.png`, `.jpg`, `.jpeg`, `.pdf`. The extension and the file contents must both match.
- Max upload size: 100 MB per file (`MAX_CONTENT_LENGTH = 100 * 1024 * 1024`).
- Uploads never overwrite. Each upload is a new `PlanFile` row with `version = max(version for plan+stage) + 1`.
- Roles: `requestor`, `admin`, `encoder`, `checker`, `japan_checker`. A user may hold several. Admin may perform every action.
- Statuses: `submitted`, `returned`, `encoding`, `checking`, `sent_japan`, `completed`, `cancelled`.
- Revision notes (the comment) are required on `return`, `revise` and `japan_revise`.
- Languages: `en` and `ja`. Every user-facing string goes through `t(key)`, and no literal UI text appears in templates.
- Time zones: `Asia/Manila` and `Asia/Tokyo`, stored per user. Times are stored in UTC.
- Email is off unless `MAIL_ENABLED=true`.
- Accounts are created only by Admin. There is no sign-up route.
- Login rate limit: 5 failed attempts per username per 15 minutes.

## Review Focus

1. A non-CAD file renamed to `.dwg` (for example an `.exe`) must be rejected with a clear message. Test in Task 5.
2. Double-clicking or a stale page posting an action after the status already changed must give a "this plan has moved on" message and never transition twice. Test in Tasks 4 and 8.
3. A user opening a plan URL or file URL they have no access to gets a 404, not the file. Test in Task 8.
4. A Japanese filename (`配置図.dwg`) saves and downloads under its original name. Test in Tasks 5 and 8.
5. A file over 100 MB shows a translated error page, not a blank 413. Test in Task 8.

---

## File Structure

```
cad-workflow-app/
  app/__init__.py        create_app(config), registers blueprints, error handlers
  app/config.py          Config, TestConfig (env-driven)
  app/models.py          User, Plan, PlanFile, HistoryEvent, Notification, LoginAttempt
  app/i18n.py            t(), current_lang(), format_dt(); loads app/translations/{en,ja}.json
  app/translations/en.json, ja.json
  app/auth.py            auth blueprint, login_required, roles_required
  app/workflow.py        Status, Action, can_perform(), perform(), WorkflowError
  app/files.py           validate_upload(), FileRejected
  app/storage.py         Storage, LocalStorage, S3Storage, get_storage()
  app/notify.py          notify_transition(), send_email()
  app/views/requests.py  new request form, my requests
  app/views/plans.py     queue, plan detail, actions, upload, download
  app/views/admin.py     board, users CRUD, password reset
  app/views/notifications.py  bell list, mark read
  app/templates/...      base.html + one template per page
  app/static/style.css
  manage.py              CLI: create-admin, backup
  tests/conftest.py      app, client, make_user(), login() fixtures
  tests/test_*.py
  Dockerfile, docker-compose.yml, requirements.txt, .env.example
  docs/deploy-aws.md
```

---

### Task 1: Project scaffold and data models

**Files:**
- Create: `app/__init__.py`, `app/config.py`, `app/models.py`, `requirements.txt`, `tests/conftest.py`, `tests/test_models.py`, `.gitignore`

**Interfaces:**
- Produces: `create_app(config_class=Config) -> Flask`; `db` (Flask-SQLAlchemy).
- `User(id, username unique, password_hash, display_name, roles: str comma-separated, language='en', timezone='Asia/Manila', active=True)` with `has_role(r) -> bool`, `set_password(p)`, `check_password(p) -> bool`.
- `Plan(id, project_name, due_date: date|None, status: str='submitted', requestor_id, encoder_id|None, checker_id|None, specs: JSON dict, sent_to_japan: bool=False, status_changed_at, created_at)`.
- `PlanFile(id, plan_id, stage in {'request','encoded','finished'}, version: int, original_name, storage_key, size, content_type, uploaded_by, uploaded_at)`.
- `HistoryEvent(id, plan_id, actor_id, action, from_status, to_status, comment, created_at)`.
- `Notification(id, user_id, plan_id, action, read=False, created_at)`.
- `LoginAttempt(id, username, created_at)`.
- Fixtures: `app`, `client`, `make_user(username, roles: list[str], password='pw-123456') -> User`, `login(client, username, password='pw-123456')`.

- [ ] **Step 1:** `git init` in `cad-workflow-app/`; add `.gitignore` (`instance/`, `uploads/`, `.env`, `__pycache__/`, `.venv/`).
- [ ] **Step 2: Write failing tests** `test_user_roles` (`make_user('a', ['admin','checker']).has_role('checker') is True`, `has_role('encoder') is False`), `test_password_hashed` (`password_hash != 'pw-123456'`, `check_password('pw-123456')`), `test_plan_defaults` (new plan `status == 'submitted'`, `sent_to_japan is False`).
- [ ] **Step 3:** Run `pytest tests/test_models.py -v`. Expected: FAIL (import error).
- [ ] **Step 4:** Implement the config, factory and models. `TestConfig` uses in-memory SQLite, `WTF_CSRF_ENABLED=False`, `STORAGE='local'` with a tmp dir.
- [ ] **Step 5:** Run the tests. Expected: PASS.
- [ ] **Step 6:** Commit `feat: scaffold app and data models`.

### Task 2: Translations (English and Japanese)

**Files:** Create `app/i18n.py`, `app/translations/en.json`, `app/translations/ja.json`, `tests/test_i18n.py`

**Interfaces:**
- Produces: `t(key: str, **params) -> str` (uses `current_lang()`; falls back to `en`, then to the key itself); `current_lang() -> 'en'|'ja'` (logged-in user's language, otherwise `session['lang']`, otherwise `'en'`); `format_dt(dt_utc, tz: str) -> str` (`YYYY-MM-DD HH:MM`); both registered as Jinja globals.
- Key naming: `status.<status>`, `action.<action>`, `role.<role>`, `spec.site.<item>`, `spec.floor.<item>`, `spec.choice.<choice>`, `notify.<action>`, `error.<code>`, `ui.<name>`.

- [ ] **Step 1: Write failing tests** `test_en_ja_same_keys` (the key sets in en.json and ja.json are equal), `test_t_params` (`t('notify.revise', plan=12)` contains `12` in both languages), `test_fallback_to_key` (`t('missing.key') == 'missing.key'`), `test_format_dt_tokyo` (`format_dt(datetime(2026,1,1,0,0,tzinfo=UTC),'Asia/Tokyo') == '2026-01-01 09:00'`).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement and fill both JSON files for every status, action, role and spec item in the design. Japanese drafts for the spec items: Triangle 三斜, Coordinates 座標, Sketch スケッチ, GL Height GL高さ, Road Height 道路高さ, Foundation 基礎, Fukakiso Height 深基礎高さ, 150 offset 150オフセット, Texture テクスチャ, Porch ポーチ, Outside Equipment 屋外設備, Roof Solar 屋根太陽光, Notes 備考. Add `"_review": "Japanese wording to be confirmed by Japan team"` to ja.json (it is excluded from the key-equality test).
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: English/Japanese translations`.

### Task 3: Login, logout and role checks

**Files:** Create `app/auth.py`, `app/templates/base.html`, `app/templates/login.html`, `app/static/style.css`, `tests/test_auth.py`

**Interfaces:**
- Consumes: `User`, `LoginAttempt`, `t()`.
- Produces: routes `GET/POST /login`, `POST /logout`, `POST /lang/<code>` (sets `user.language`, or `session['lang']` when logged out); decorators `login_required`, `roles_required(*roles)` (admin always passes; others get 404); `current_user() -> User|None` (Jinja global). `base.html` holds the header with language switch, bell count and role-based nav. Session cookie settings: `HttpOnly`, `SameSite=Lax`, `Secure` when `SESSION_COOKIE_SECURE=true`.

- [ ] **Step 1: Write failing tests** `test_login_success_redirects_home`, `test_login_wrong_password_shows_error` (the response contains `t('error.bad_login')`), `test_inactive_user_cannot_login`, `test_rate_limit_after_5_failures` (the 6th attempt is refused even with the correct password), `test_roles_required_404_for_wrong_role`, `test_admin_passes_any_role`, `test_lang_switch_persists` (after `POST /lang/ja`, `user.language == 'ja'` and the page shows the Japanese login text), `test_no_signup_route` (`GET /register` returns 404).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Failures are counted from `LoginAttempt` rows in the last 15 minutes, and the rows for that username are cleared after a successful login.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: login, roles, language switch`.

### Task 4: Workflow engine

**Files:** Create `app/workflow.py`, `tests/test_workflow.py`

**Interfaces:**
- Produces: `can_perform(plan, user, action) -> bool`; `perform(plan, user, action, comment: str = '', expected_status: str | None = None, encoder_id=None, checker_id=None) -> HistoryEvent` (commits); `WorkflowError(code)` with codes `not_allowed`, `stale`, `comment_required`, `assign_required`, `file_required`; `available_actions(plan, user) -> list[str]`.
- Rules table (action: from status → to status, who):

| action | from | to | who |
|---|---|---|---|
| accept | submitted | encoding | admin (requires encoder_id and checker_id) |
| return | submitted | returned | admin (comment required) |
| resubmit | returned | submitted | the plan's requestor |
| submit | encoding | checking | the assigned encoder (requires an `encoded` file uploaded after the last entry into `encoding`) |
| revise | checking | encoding | the assigned checker (comment required) |
| send_japan | checking | sent_japan | the assigned checker (requires a `finished` file uploaded after the last entry into `checking`); sets `sent_to_japan=True` |
| complete | sent_japan | completed | any japan_checker |
| japan_revise | sent_japan | checking | any japan_checker (comment required) |
| cancel | any except completed/cancelled | cancelled | admin |

Admin may perform every action. `perform` updates `status_changed_at`, writes a `HistoryEvent` and calls `notify_transition` (Task 6; import lazily, stub until then).

- [ ] **Step 1: Write failing tests**: one test per row, covering the allowed actor and that the status changes; `test_wrong_actor_not_allowed` (an encoder who is not assigned → `not_allowed`); `test_comment_required` (revise with `''` → `comment_required`); `test_submit_requires_new_encoded_file`; `test_send_japan_requires_finished_file`; `test_stale_action` (`expected_status='checking'` when the plan is `encoding` → `stale`, and no new HistoryEvent); `test_full_happy_path` (submitted → completed writes 5 history events); `test_japan_revise_returns_to_checker` (status `checking`, checker unchanged).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement the rules as one data table that `can_perform`, `perform` and `available_actions` all read.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: plan workflow state machine`.

### Task 5: File checks and storage

**Files:** Create `app/files.py`, `app/storage.py`, `tests/test_files.py`, `tests/test_storage.py`

**Interfaces:**
- Produces: `validate_upload(filename: str, head: bytes) -> str` (returns the normalized extension, or raises `FileRejected('type')`). Content signatures: PDF `%PDF`; PNG `\x89PNG\r\n\x1a\n`; JPEG `\xff\xd8\xff`; DWG `AC10` followed by two digits; DXF is text (decodes as UTF-8 or cp932) whose first 2 KB contains `SECTION`.
- `Storage.save(stream, key: str, content_type: str) -> None`, `Storage.open(key) -> IO[bytes]`, `Storage.download_url(key, filename: str) -> str|None` (S3 returns a 5-minute presigned URL with `Content-Disposition` set to the RFC 5987 filename; local returns None and the view streams the file). `get_storage() -> Storage` picks the class from `STORAGE` (`local` or `s3`), `S3_BUCKET` and `AWS_REGION`.
- Storage key: `plans/<plan_id>/<stage>/v<version>-<uuid4>.<ext>`. The original name is kept only in the database.

- [ ] **Step 1: Write failing tests** `test_accepts_each_type` (a valid head for every type), `test_rejects_renamed_exe` (`'x.dwg'` with head `MZ...` → FileRejected), `test_rejects_unknown_extension` (`.zip`), `test_case_insensitive_ext` (`A.PDF`), `test_japanese_filename_ok` (`'配置図.dwg'` with a valid head returns `'dwg'`), `test_local_roundtrip`, `test_s3_roundtrip_and_presigned_name` (moto; the URL contains `filename*=UTF-8''%E9%85%8D...`).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: upload validation and storage backends`.

### Task 6: Notifications

**Files:** Create `app/notify.py`, `app/views/notifications.py`, `app/templates/notifications.html`, `tests/test_notify.py`

**Interfaces:**
- Produces: `notify_transition(plan, action, actor)`, which creates `Notification` rows for the recipients below (never for the actor) and calls `send_email` per recipient when `MAIL_ENABLED`; `send_email(user, subject, body)` (SES via boto3, in the recipient's language); routes `GET /notifications` and `POST /notifications/read-all`; `unread_count(user) -> int` (Jinja global).
- Recipients: accept → encoder, checker, requestor; return → requestor; resubmit → admins; submit → checker; revise → encoder; send_japan → all japan_checkers and the requestor; japan_revise → checker and admins; complete → requestor, encoder, checker and admins; cancel → requestor, encoder and checker.
- Messages render as `t('notify.<action>', plan=plan.id, project=plan.project_name)` in the viewer's language at display time.

- [ ] **Step 1: Write failing tests** `test_recipients_per_action` (parametrized over the list above), `test_actor_not_notified`, `test_email_off_by_default` (`send_email` is not called), `test_email_on_uses_recipient_language` (with `MAIL_ENABLED`, the SES client is mocked and the subject is in Japanese for a `ja` user), `test_read_all_clears_count`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement, and replace the stub hook from Task 4.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: in-app notifications, optional SES email`.

### Task 7: Request form (Requestor)

**Files:** Create `app/views/requests.py`, `app/templates/request_form.html`, `app/templates/my_requests.html`, `tests/test_requests.py`

**Interfaces:**
- Consumes: `validate_upload`, `get_storage`, `PlanFile`, `t()`.
- Produces: `GET/POST /requests/new` (also `/requests/<id>/edit` while the plan is `returned`; saving it performs `resubmit`), `GET /requests` (the requestor's own plans with status). Each section of the form is in `SPEC_FIELDS` in `app/views/requests.py`:
  - `site`: items `triangle, coordinates, sketch, gl_height, road_height`, each `{checked: bool, note: str}`.
  - `floor`: `foundation, fukakiso_height, offset_150` with choices `as_is | provided_specs`; `texture` with `follow_request | classification | none`; `porch, outside_equipment` with `follow_request`; `roof_solar` with `with | without`; `notes` as free text.
- `specs` is saved as `{"site": {...}, "floor": {...}}`. Attachments are saved with stage `request`.

- [ ] **Step 1: Write failing tests** `test_requires_project_name`, `test_saves_specs_shape` (posted form → `plan.specs['floor']['texture'] == 'classification'`), `test_invalid_choice_rejected` (`texture='blue'` → form error), `test_attachments_saved_as_request_stage`, `test_bad_file_rejects_whole_submit` (no Plan is created), `test_only_own_requests_listed`, `test_edit_returned_resubmits`, `test_non_requestor_404`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: requestor request form`.

### Task 8: Work queues, plan page, actions and file transfer

**Files:** Create `app/views/plans.py`, `app/templates/queue.html`, `app/templates/plan_detail.html`, `tests/test_plans.py`

**Interfaces:**
- Consumes: `perform`, `available_actions`, `WorkflowError`, `get_storage`, `validate_upload`.
- Produces:
  - `GET /` shows "My work": for an encoder, plans assigned to them in `encoding`; for a checker, plans assigned to them in `checking`; for a japan_checker, plans in `sent_japan`; for a requestor, a link to `/requests`; for an admin, a redirect to `/admin`.
  - `GET /plans/<id>` shows specs, files grouped by stage (newest version first), history timeline, and the action buttons from `available_actions`. Each form carries `expected_status`.
  - `POST /plans/<id>/action` takes `action`, `comment`, `expected_status`, `encoder_id`, `checker_id`.
  - `POST /plans/<id>/upload` takes `stage`, where encoder → `encoded` and checker → `finished`.
  - `GET /files/<file_id>` downloads the file.
  - `POST /plans/<id>/assign` (admin only) changes `encoder_id` and/or `checker_id` on a plan that is not completed or cancelled. It writes a `HistoryEvent` with action `reassign` and notifies the new assignee.
  - `user_can_view(plan, user) -> bool`: admin; the plan's requestor; the assigned encoder or checker; a japan_checker when `plan.sent_to_japan`.
  - `WorkflowError` codes flash `t('error.<code>')` and redirect back. A 413 renders `error.html` with `t('error.too_large')`.

- [ ] **Step 1: Write failing tests** `test_encoder_queue_shows_only_assigned`, `test_japan_queue_shows_sent_japan`, `test_detail_404_for_unrelated_user`, `test_file_download_404_for_unrelated_user`, `test_japan_cannot_see_before_sent`, `test_upload_creates_new_version` (two uploads give versions 1 and 2, and both are kept), `test_japanese_filename_download` (`Content-Disposition` contains `filename*=UTF-8''%E9%85%8D%E7%BD%AE%E5%9B%B3.dwg`), `test_double_submit_is_stale` (the second POST with the same `expected_status` flashes `error.stale`, and the history count is unchanged), `test_too_large_shows_message` (`MAX_CONTENT_LENGTH` set to 10 bytes in the test → 413 page contains `t('error.too_large')`), `test_revise_without_comment_flashes_error`, `test_buttons_match_role` (a checker on a `checking` plan sees the revise and send_japan buttons but not complete), `test_admin_reassign_encoder` (the new encoder sees the plan in their queue, the old encoder gets 404, and the history has a `reassign` event).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: queues, plan page, actions, file transfer`.

### Task 9: Admin board and user management

**Files:** Create `app/views/admin.py`, `app/templates/admin_board.html`, `app/templates/admin_users.html`, `app/templates/admin_user_form.html`, `manage.py`, `tests/test_admin.py`

**Interfaces:**
- Produces:
  - `GET /admin` shows a count per status and a table of plans with status, current owner, days at the current step (from `status_changed_at`) and due date. Overdue means `due_date < today` and status is not completed or cancelled; it gets the `overdue` CSS class. The table can be filtered with `?status=&person=&from=&to=`.
  - `GET /admin/users`, `GET/POST /admin/users/new`, and `GET/POST /admin/users/<id>` edit display name, roles, language, time zone and active.
  - `POST /admin/users/<id>/password` resets the password (minimum 10 characters).
  - Admin can't deactivate or remove their own admin role.
  - `python manage.py create-admin <username>` asks for the password and creates the first admin.

- [ ] **Step 1: Write failing tests** `test_board_counts_per_status`, `test_overdue_flag`, `test_filter_by_status`, `test_days_at_step`, `test_create_user_with_roles`, `test_duplicate_username_rejected`, `test_password_min_length`, `test_admin_cannot_demote_self`, `test_non_admin_404`, `test_create_admin_cli`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: admin board and user management`.

### Task 10: Docker, AWS deployment and backups

**Files:** Create `Dockerfile`, `docker-compose.yml`, `.env.example`, `docs/deploy-aws.md`; modify `manage.py` (add `backup`); create `tests/test_backup.py`

**Interfaces:**
- Produces:
  - Image: `python:3.12-slim` running `gunicorn -w 3 -b 0.0.0.0:8000 "app:create_app()"`, with the database in the volume `/data`.
  - Compose: an `app` service and a `caddy` service (automatic HTTPS for `DOMAIN`).
  - `.env.example` lists `SECRET_KEY, DATABASE_URL, STORAGE, S3_BUCKET, AWS_REGION, MAIL_ENABLED, MAIL_FROM, SESSION_COOKIE_SECURE, DOMAIN`.
  - `python manage.py backup` copies the SQLite database with the `sqlite3` backup API to `backups/db-YYYYMMDD.sqlite`, and also uploads it to `s3://$S3_BUCKET/backups/` when `STORAGE=s3`.
  - The deploy guide covers: Lightsail or EC2 in `ap-northeast-1` (Tokyo, close to the Japan team), a private S3 bucket with versioning, an IAM role scoped to that bucket and to SES send, a domain and HTTPS, a daily cron for the backup, creating the first admin, and updating the app.

- [ ] **Step 1: Write a failing test** `test_backup_creates_file`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the backup, Docker files and guide.
- [ ] **Step 4:** Run `pytest -q`. Expected: all pass. Then run `docker compose up --build`, open `http://localhost:8000/login`, and confirm the login page renders in both languages.
- [ ] **Step 5:** Commit `feat: docker packaging, backups, AWS guide`.
