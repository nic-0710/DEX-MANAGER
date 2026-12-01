# CAD Workflow App: Design

Date: 2026-11-26
Status: approved 2026-11-26

## Intent

Today, Building Design Plan requests (CAD Operation, task type eES) move between the Requestor, Admin, Encoder, Checker and the Japan Checker by hand. Tracking them means asking people. This app gives every role its own login and screen, keeps all plan files in one place, and lets Admin see where every plan is at a glance.

The app is hosted on AWS so the Japan team can reach it over the internet.

"For now this is simple monitoring": the first version tracks requests, hand-offs, files and status. It does not try to replace the CAD tools.

## Goals

- Separate username and password logins. Admin creates every account and sets its roles.
- The Requestor fills in the Site Plan and Floor Plan specs and attaches files.
- Each hand-off in the flowchart is one button. The plan's status changes, and the next person is notified.
- Files (DXF, DWG, images, PDF) are saved with each plan. Old versions are kept, and every file records who uploaded it and at which step.
- Admin sees a progress board for all plans and can do anything any role can do.

## Non-goals (first version)

- The other task types, DATA (3D Contents / Texture Creation) and TRA (Training). The data model leaves room for them.
- Viewing DWG or DXF files in the browser. These files are downloaded. Images and PDFs open in the browser.
- Self sign-up, customer accounts, billing and time tracking.

## Anti-goals (would count as failure even if it works)

- Losing or overwriting a plan file. Uploads never replace an earlier version.
- Someone seeing or changing work their role should not touch.
- A screen so busy that people go back to tracking by chat and spreadsheet.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Shared Claude page (claude.ai accounts) | Fastest to build, but everyone needs a Claude account and there are no separate logins | Not chosen |
| Google Sheets + Apps Script | Uses Google logins and keeps data in Sheets, but it is clumsy for file uploads and you have to deploy it yourself | Not chosen |
| **Standalone web app on AWS** | Own logins, proper file storage and reachable by Japan, but it needs a server and setup | **Chosen by you** (AWS is already planned for the Japan connection) |

## Roles and what each can do

A user can hold more than one role. The sheet's "Admin/Checker" lane shows that one person may do both.

| Role | Can do |
|---|---|
| Requestor | Create a request with specs and attachments, see their own requests and their status, and answer when Admin returns a request as incomplete |
| Admin | Everything. Accept or return requests, assign the Encoder and Checker, reassign people, manage users and roles, reset passwords, see the progress board and full history |
| Encoder | See plans assigned to them, download the request files, upload the encoded plan, and submit to the Checker |
| Checker | Check the encoded plan, return it to the Encoder with revision notes, upload the finished plan, and send it to Japan. Also handle revisions sent back by Japan |
| Japan Checker | See plans sent to Japan, download the files, then either mark the plan **Completed** or send it back to the Checker with revision notes |

## Workflow (plan status)

```
Submitted ──Admin accepts & assigns──▶ Encoding ──Encoder submits──▶ Checking
    │                                     ▲                            │
    └─Admin returns (incomplete)          └──Checker: needs revision───┤
         ▼                                                             │
    Returned to Requestor ──Requestor resubmits──▶ Submitted     Checker sends
                                                                       ▼
                         Checking ◀──Japan: needs revision──── Sent to Japan
                                                                       │
                                                         Japan: done ──▶ Completed
```

- When Japan sends a plan back, it goes to the Checker (you confirmed this). The Checker fixes it or sends it on to the Encoder.
- Every status change is saved in the plan's history with who made it, when, and an optional comment. Revision notes are required when sending work back.
- Admin can cancel a plan at any step.

## Request form (Requestor)

General: project name or number, requested due date, notes.

Site Plan: tick the items supplied (Triangle, Coordinates, Sketch, GL Height, Road Height), each with an optional value or note.

Floor Plan:

| Item | Choices |
|---|---|
| Foundation | Use as-is data / Provided data specifications |
| Fukakiso Height | Use as-is data / Provided data specifications |
| 150 offset | Use as-is data / Provided data specifications |
| Texture | Follow request / Classification / None |
| Porch | Follow request |
| Outside Equipment | Follow request |
| Roof Solar | With / Without |
| Notes | Free text (additional information) |

Attachments: any number of DXF, DWG, PNG, JPG and PDF files.

## Files

- Allowed types: `.dxf`, `.dwg`, `.png`, `.jpg`, `.jpeg`, `.pdf`. The app checks both the file extension and the file contents.
- Size limit: 100 MB per file (Builder's call, adjustable).
- Each file records the plan, the step it was uploaded at (Request, Encoded, Finished), its version number, who uploaded it and when.
- Storage: a local folder when running on a PC, and Amazon S3 on AWS. The S3 bucket is private, and downloads go through short-lived links that only logged-in users with access to that plan can get.

## Notifications

- In-app: a bell with a list of hand-offs, such as "Plan #123 sent back by Japan Checker: needs revision".
- Email by Amazon SES is built in but switched off until you have a sending address set up (Builder's call).

## Admin progress board

- A count of plans at each status.
- A table of all plans with status, current owner, days at the current step and due date. Overdue plans are highlighted, and the table can be filtered by status, person and date.
- A plan detail page with the specs, all file versions and the full history timeline.

## Technology and hosting (Builder's calls)

- Python with Flask, pages rendered on the server, and a little JavaScript. Easy for one person to maintain.
- SQLite database at first. It can move to Amazon RDS (PostgreSQL) without a rewrite if usage grows.
- Passwords stored hashed. Sessions with secure cookies and CSRF protection. Login attempts are rate-limited.
- Packaged with Docker, so the same app runs on a PC for testing and on one AWS EC2 or Lightsail server behind HTTPS.
- Daily backup of the database and an S3 copy.
## Language (decided)

- The interface is in English and Japanese. Each user has a saved language preference, and a switch in the header changes it at any time. New accounts start in the language Admin picks.
- All labels, buttons, statuses, form items and notifications are translated. Text people type (notes, comments) is shown as written.
- Dates are shown in each user's time zone (Philippines or Japan), set on the account.
- The Japanese terms for Floor Plan items (for example 深基礎高さ for Fukakiso Height) are drafted by the builder and marked for the Japan team to confirm.

## Left to the builder

Page layout and styling, exact database tables, how the code is organised, test setup, the step-by-step AWS deployment guide, and draft Japanese wording.

## Decisions on open questions

1. Language: English and Japanese (you chose this).
2. Email: in-app notifications first. Email by SES is built in but switched off until a sending address is set up (default kept, since you didn't ask for day-one email).
