<p align="center"><img src="public/brand/logo.svg" alt="DhakaDrive-VQA" width="420"></p>

# DhakaDrive-VQA annotation platform

A web app for writing and cross-checking the DhakaDrive-VQA benchmark questions. Annotators upload traffic scenes and write multiple-choice questions on the topics they're given; other annotators then check them without seeing the setter's answer first. The admin runs everything: accounts, the taxonomy, sprints, the model check, statistics and export.

It runs as one Next.js app on Vercel, with Postgres on Supabase and images and videos in a Cloudflare R2 bucket. Live at `dhakadrivevqa.triips.org`.

---

## How it works

### Roles

| | |
| --- | --- |
| **Admin** (one fixed account) | Creates and revokes annotator accounts and resets their passwords; edits the taxonomy and scene tags; runs sprints; settles flagged questions; runs the model check; sees all statistics; exports. |
| **Annotator** | Signs in with the username and password the admin issued. Writes questions on assigned topics; checks other people's questions during verification. |
| **Grounder** (an annotator who only checks, in one sprint) | Added from the sprint's page, at any stage before it closes. In that sprint they can't be given a topic and don't see the Write page; in other sprints they can write as usual. Joins the sprint's grounding team. |
| **Baseliner** (human baseline) | Only answers questions, for the human baseline (below). Can't see the write, check or standings pages. |

There is no sign-up and annotators can't change their own password. A new password is shown to the admin once, with a copy button, and stored only as a hash.

### A sprint

1. **Set up** — the admin assigns each annotator a whole type or specific subtypes, with a target count.

   **Deadlines** — on the sprint's Manage tab the admin can set a writing deadline and a checking (grounding) deadline for the sprint. Each shows as a live countdown that goes negative once it's passed, and stops when its stage ends (verification starting ends writing; closing the sprint ends checking). Annotators see the deadline for the stage they're in on their home page.
2. **Write** — annotators upload images (tagged with view, time of day, weather, density, location) and write questions with 2–5 options and the correct one marked.

   **Marks** — while writing, the setter can draw on the image to point at what the question is about: drag a **box** around an object, or draw freehand with the **pen** (four colours, undo, clear). Marks belong to the question, not the image, so each question on the same image has its own. Everyone answering the question sees them: checkers and the admin get them drawn over the image (and in full screen), models get them drawn into the image they're sent, and "Copy image and question" includes them. The export keeps them as shapes, in fractions of the image's width and height (`marks` in JSON and CSV). The question should name the mark it means ("the car in the red box").

   **Reviewing before checking** — the admin can open any question during writing. There, *Accept* (or a fix) only marks it as reviewed: it still goes to grounding and the checkers decide it. *Reject* still drops it. The Questions page can list written questions by whether the admin has reviewed them.
3. **Start verification** — the admin picks the sprint's **grounding team** on its page: any annotators, writers included. *Assign questions at random* then gives every C and I question two checkers from the team, never the question's own setter, balanced by workload. On the sprint's **Checkers** page the admin can see who checks what (filtered by person, or by questions still missing a checker) and change any question's checkers. Questions written after the draw, or left short when someone is taken off the team, are filled in with *Fill in missing*; *Reassign all at random* starts over. Then the admin starts verification, and writing locks. Checkers can still be changed during verification, for example to bring in someone added to the team late: a check the old checker hadn't answered moves to the new one, and what they'd already answered stays theirs.
4. **Check** — every checker answers **blind** first. What happens next depends on the subtype's verifiability:

   | | Checkers | After the blind answer | Accepted when |
   | --- | --- | --- | --- |
   | **V** verifiable | none: V questions skip grounding | — | as soon as verification starts (resolution `unchecked`) |
   | **C** consensus | 2, both blind throughout | nothing more | all three pick the same option |
   | **I** inferential | 2, in turn | **second** sees the setter's answer and agrees or disagrees; **third** sees both and says whether all three agree | both say yes |

   Anything else is **flagged** for the admin. Every checking screen also offers *None of these is correct* and *Can't tell from the image*, and options are shuffled for every checker and model.
5. **Model check** — the admin draws a sample (10% by default, at least one per subtype) and gets model answers by API or records them by hand (see [Models](#models)).
6. **Review and close** — the admin accepts, fixes, sends back or drops flagged questions (a drop needs a reason, which the setter sees), closes the sprint and exports.

Only one sprint is live (writing or verifying) at a time. To run another sprint while one is still going, the admin **pauses** it from *Sprint settings* on its page. A paused sprint isn't live: annotators don't see it on their home page and can't write, edit or check in it, so the admin can start a new sprint meanwhile. *Resume sprint* puts it back in the stage it was paused in, and is refused while another sprint is live (pause or close that one first). A sprint paused during verification can also be closed without resuming it. Pausing and resuming are recorded in the audit log, and deadlines keep counting down while a sprint is paused.

**Moving questions between sprints** — on the Questions page the admin can tick questions (or take every question matching the filters, on all pages) and move them to a sprint that's being set up or written. They start over there: they arrive unchecked in their setter's topic (a topic on that subtype is added if the setter has none), their old checks are cleared and kept in each question's history, and they're assigned checkers and checked with that sprint's team. Codes and model answers stay; rejected questions aren't moved, and neither are questions whose setter is a grounder in the new sprint.

Setters can keep improving their own questions until one is accepted. Editing a question that's being checked or is flagged resubmits it: the answers so far are cleared (and kept in the question's history) and the question's checkers answer it again on fresh tasks (if one was swapped out, their replacement does). After verification has ended, the edit goes to the admin instead. A question the admin sent back or dropped is fixed and then sent back to the admin.

### Human baseline

To see how ordinary people do on the benchmark, the admin creates **baseliner** accounts on the **Baseline** page. Each baseliner is in one of three groups: *has a driving licence and passed HSC*, *passed HSC without a licence*, or *hasn't passed HSC*. The admin can limit them to one **question list**, such as `hard_1124` (the final dataset), and to some question types. With no list they get every accepted question, and with no type ticked, every type.

A baseliner signs in and answers one question at a time: accepted multiple-choice and true/false questions only (never descriptions), picked at random from their types, with the options shuffled for them (true/false stays True, False). They see nothing about whether they were right and can't change an answer. A question stays the same if they reload, and the time from showing it to answering is recorded.

The annotators count too, through their **blind answers**: what they picked when checking someone else's question, before seeing the setter's answer ("None of these" and "can't tell" count as wrong). The admin files each annotator under a background on their analysis page: *traffic engineering student with a licence*, *traffic engineering student without one*, or *civil engineering student without one*, and can leave them out of the baseline there; their checks still count everywhere else.

The page scores everyone on one set of questions, chosen at the top: the list most baseliners are on (such as `hard_1124`) by default, or every accepted question. Only scores on the same set compare fairly. It shows accuracy for each group, each person's score and median time, and a table by type that opens to subtypes. **Time against accuracy** has a chart for all answers and for each type: answers are sorted by time and split into equal groups, each a dot, with a logistic curve fitted to the single answers and their correlation (`src/server/humanAnalysis.ts`). Answers over 10 minutes are left out of the charts, as the page was probably left open. Opening a person shows the same analysis for them alone, next to everyone else.

Each model is compared with the baseliners on the same questions (the model's latest answer; human accuracy is taken per question, then averaged). Answers on a question that later stops being accepted no longer count. *Baseliner answers (CSV)* downloads every baseliner answer with the options in the order that person saw them.

### Image review

Faces, number plates and phone numbers are blurred before the images are published. A detector runs
outside the app and its boxes are imported on the admin's **Questions → Images** page, where each image is checked:
click a box to switch it off or on, drag over anything missed, and flag or leave out images that need it.
The hard set's images come first, and a filter narrows the list to it, the full dataset or the accepted questions.
**Download reviews** gives the decisions back as a file, from which the blurred copies are made. The
images on the site itself never change. Importing is safe to repeat: a review made on the site is only
replaced by a newer one.

Every image has a permanent number (`images.number`): the hard set is 1 to 1,055, the other accepted
questions' images come next, then the rest, and new uploads carry on from the end. To split the review,
each person sets their own number range on the page and bookmarks it. Several people can work on one
account: a save based on a review someone else has changed since is refused rather than overwriting it.

### Export

The admin's **Export** page downloads one question set as JSON or CSV: a saved list such as the hard set
(`hard_1124`), the full dataset, the accepted questions, or a pick by benchmark results or status. Each
question comes with a link to its original image and one to its blurred copy, plus its answer, checks,
tags, trace, every model's benchmark answer and the human baseline's. Blurred copies are made from the
original and its image review when the link is opened, and `blur_reviewed` says whether anyone has checked
that image. Links are signed with `ENCRYPTION_KEY` and last about six days.

### Question codes

Every question has a code like `07-1.4-003`: setter **07** (annotators are numbered in the order they were created, shown on the Annotators page), subtype **1.4**, and that setter's **3rd** question in the subtype. The database assigns it, so codes never repeat, even after a question is deleted. Moving a question to another subtype gives it a new code (the old one is kept in its history); a question whose subtype is deleted keeps its code while it waits in Uncategorised. The admin's question search accepts a code or the start of one (`07-1.4`). Checkers never see codes, since they name the setter.

### Taxonomy

8 types and 41 subtypes, seeded from the team's category list (`db/migrations/0002_seed_taxonomy.sql`). The admin edits everything on the Taxonomy page: types, subtypes, their verifiability, and scene tag groups. A question keeps the verifiability it was written with, so editing a subtype never changes how existing questions are checked. Until a sprint's verification starts, its page shows how many written questions differ from their subtype's current V/C/I, with a button to bring them in line (each change goes in the question's history). Hiding a subtype keeps it out of annotators' way; deleting one moves its questions (and any topic assigned to it) to a built-in **Uncategorised** type, where each question remembers its old subtype until the admin files it under a new one from the question's page. A type can be deleted once its subtypes are gone. All questions are multiple choice.

### Models

The Models page holds the proposal's catalogue: 74 models (35 proprietary, 32 open-weight, 7 driving-specific), 29 of them funded, with their prices. Everything about them is editable. Deleting a model also deletes the answers recorded for it; to retire a model but keep its answers, untick *In use* instead.

A model is **asked by API** when it's linked to an **API connection** and has its provider model ID; any other model is **answered by hand** (run it anywhere, record the letter it chose). Connections come in three types:

| Type | Covers |
| --- | --- |
| Anthropic | Claude models, through the official SDK |
| Google Gemini | Gemini models |
| OpenAI-compatible | OpenAI, xAI, Mistral, Alibaba (Qwen), Moonshot (Kimi), Z.ai (GLM), DeepSeek, ByteDance, Baidu, Cohere, OpenRouter — and open-weight models you serve yourself on a GPU with vLLM, SGLang or Ollama |

The admin adds a connection with its API key; the key is encrypted with `ENCRYPTION_KEY` and never shown again. "Test key and list model IDs" checks it and lists the exact IDs to paste into each model. Per-model request options (JSON, e.g. `{"reasoning_effort": "high"}`) are merged into every request so settings stay fixed across the run; they can't change the model, prompt or image. Every API answer records its option order, tokens and time, and the Models page shows spend per model against the listed prices.

On the model check page, each API model has a runner that asks every unanswered sample question from the browser, three at a time. Each request is a single question, so slow models never hit Vercel's time limit, and stopping or closing the tab simply stops the run.

---

## Local development

Requires **Node 20.12+**. No Docker needed: a real Postgres 17 runs from `node_modules`.

```bash
npm install
cp .env.example .env.local      # then set ADMIN_PASSWORD (10+ characters)
```

In one terminal, start the database (data lives in `.pgdata/`):

```bash
npm run db:dev
```

In another, create the tables and the admin account, then start the app:

```bash
npm run db:migrate
npm run dev
```

Open http://localhost:3000 and sign in as the admin. With no R2 keys set, images are stored in `.uploads/`.

To try the annotator side quickly, seed four sample annotators and a sprint in its writing stage (local databases only):

```bash
DEV_SEED_PASSWORD=some-long-password npm run db:seed-dev
```

Or, to try verification straight away, a sprint whose questions are all written already (16 questions on generated test images, ready for the admin to draw checkers and start verification):

```bash
npm run db:seed-dev -- --ready-to-check
```

Tests (`npm test`) cover the checking rules, the random question assignment, the agreement statistics, and an end-to-end sprint against a throwaway database (start `npm run db:dev` first; without it that file is skipped).

---

## Deploying

### 1. Supabase (database)

Create a project. Under **Project Settings → Database → Connection string**, copy the **Transaction pooler** string (port 6543) with your database password filled in. That's `DATABASE_URL`.

Only our server talks to the database. Every table has row-level security on with no policies, so Supabase's public API can't read anything even with the anon key.

### 2. Cloudflare R2 (images and videos)

Scene images and the dashcam video library share one **private R2 bucket**. Images sit under `images/<uploader id>/` (each with a ~400 px `-thumb` copy for lists); everything else in the bucket is the video library, where folders show up as groups. The admin adds videos under **Settings → Videos**, and setters capture full-resolution frames from them on the write page. R2 charges nothing for egress, so heavy viewing and streaming cost nothing extra; storage is free up to 10 GB, then about $0.015 per GB a month (images take about 0.2 MB each).

1. **R2 → Create bucket**, e.g. `dhakavqa-videos`. Leave public access and the r2.dev URL off.
2. **Bucket → Settings → CORS policy**. The browser reads frames off the video through a canvas, which only works when the video is served with CORS headers. PUT and the `ETag` header are for setters' image uploads and the admin's video uploads (step 4):
   ```json
   [{
     "AllowedOrigins": ["https://dhakadrivevqa.triips.org", "https://dhakadrivevqa.vercel.app", "https://vqa.factorite.com", "http://localhost:3000"],
     "AllowedMethods": ["GET", "HEAD", "PUT"],
     "AllowedHeaders": ["Range", "Content-Type"],
     "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
     "MaxAgeSeconds": 3600
   }]
   ```
3. **R2 → Manage API tokens → Create API token** with **Object Read only**, applied to that bucket only. Its access key ID and secret are `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`; the account ID on the R2 overview page is `R2_ACCOUNT_ID`; the bucket name is `R2_BUCKET`.
4. A second token, **Object Read & Write** on that bucket only, for setters' image uploads and the **Upload videos** box on **Settings → Videos**. Its access key ID and secret are `R2_UPLOAD_ACCESS_KEY_ID` and `R2_UPLOAD_SECRET_ACCESS_KEY`.

The keys stay on the server: a setter opening a video gets a signed link to that one file, valid for an hour, which the browser streams from R2. Images are shown through signed links too, signed at the top of each hour so the browser's cache of them keeps working. With the upload token set, an admin uploads videos from **Settings → Videos**: the page reads each file's header first and only takes 8-bit H.264 MP4 or MOV (some setters' browsers can't play H.265), then the browser sends the file to R2 in 64 MB parts through signed links (the app's server never handles the video) and adds it to the library. A file already in the bucket is never overwritten. For many files at once, [rclone](https://rclone.org/s3/#cloudflare-r2) with a token that can write works too (keep them out of `images/`). (Google Drive and YouTube were tried and don't work for this: Drive stops serving a heavily streamed file for about a day, and YouTube's player can't be read from.) Without R2, setters can only upload or paste images.

#### Moving images from Cloudinary

Images used to live on Cloudinary. Rows still marked `cloudinary` keep showing from there while the Cloudinary keys are set, so the move happens without downtime:

1. Deploy with the `R2_*` variables set (both tokens). New uploads now go to R2.
2. Put the production `DATABASE_URL`, the Cloudinary keys, `R2_ACCOUNT_ID`, `R2_BUCKET` and the upload token in a file you don't commit (e.g. `.env.move`), then copy the rest across. It's safe to stop and rerun; try `--dry-run` and `--limit 5` first:
   ```bash
   npx tsx --env-file=.env.move --conditions=react-server scripts/move-images-to-r2.mts
   ```
3. Once it reports nothing left on Cloudinary, the Cloudinary keys can go. Nothing is deleted from Cloudinary by the script.

Models get each image at most 1600 px wide as JPEG at quality 90, made with `sharp` now rather than by Cloudinary: the same size and settings, though not byte-for-byte the same file.

#### Moving videos from Hugging Face

Videos used to live in a private Hugging Face dataset repo, read with `HF_TOKEN`. Ones still filed under a Hugging Face repo keep playing from there as long as `HF_TOKEN` is set, so the move can happen without downtime:

1. Copy the files to the bucket, e.g. `rclone copy videos r2:dhakavqa-videos --progress`.
2. Set the `R2_*` variables and deploy. New videos are now added from R2.
3. On **Settings → Videos**, find the bucket's videos and add them, then turn off the Hugging Face groups. Questions already written keep their frames, which are saved images, not links into the video; only each setter's count of frames taken per video starts again on the new rows.
4. Remove `HF_TOKEN` once no video setters can use is on Hugging Face.

### 3. Vercel (the app)

Import the GitHub repository. Under **Settings → Environment Variables**, set:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | the Supabase transaction pooler string |
| `ADMIN_USERNAME` | the admin's username, e.g. `admin` |
| `ADMIN_PASSWORD` | the admin's first password (10+ characters) |
| `ENCRYPTION_KEY` | 32 random bytes, base64 (command in `.env.example`); encrypts the provider API keys added on the Models page |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | the R2 bucket and read token above |
| `R2_UPLOAD_ACCESS_KEY_ID` / `R2_UPLOAD_SECRET_ACCESS_KEY` | the R2 read-and-write token above, for image and video uploads |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | only while images are moving off Cloudinary (see above) |
| `HF_TOKEN` | only while videos are moving off Hugging Face (see above) |

The build runs the database migrations first (`npm run build`), so every deploy brings the schema up to date, and the first one creates the admin account. Under **Settings → Functions**, set the region closest to the Supabase project's region, since every page makes several database queries.

### 4. Domain

In Vercel, **Settings → Domains → Add** `dhakadrivevqa.triips.org`. Vercel shows a CNAME record to create. **Add it in Cloudflare**, which hosts triips.org's DNS (a record added in cPanel has no effect), with the proxy set to *DNS only*.

### 5. Backups

`.github/workflows/backup.yml` dumps the database every night, encrypts it, and keeps it as a workflow artifact for 30 days. Add two repository secrets: `BACKUP_DATABASE_URL` (Supabase's **Session pooler** string, port 5432) and `BACKUP_PASSPHRASE` (keep a copy somewhere safe). Run it once by hand from the Actions tab to check it. Restore instructions are at the top of the workflow file.

Images live in the R2 bucket; keep the source footage as the master copy.

### Admin password recovery

The admin can change their password on the account page. If it's lost, set a new `ADMIN_PASSWORD` and run, against the production `DATABASE_URL`:

```bash
npm run db:migrate -- --reset-admin
```

---

## Security notes

- Passwords: scrypt hashes; sign-in locks for 15 minutes after 5 failures; sessions are stored in the database, so revoking someone or resetting their password signs them out at once.
- Every page and server action checks the session and role on the server. Checkers are never sent answers they aren't allowed to see yet.
- Image uploads go straight from the browser to R2 through PUT links valid for 15 minutes, each naming one new key in the uploader's own folder (Vercel limits request bodies to 4.5 MB); before recording an image the server checks the key is theirs and that the image and its thumbnail arrived with an allowed type and size.
- Admin actions and exports are logged (Admin → account page). Exports contain signed image links, valid for about six days: keep them private.
- Strict security headers and a Content Security Policy are set in `next.config.ts`.

## Layout

```
db/migrations/        schema and seed data, applied in order by scripts/migrate.ts
scripts/              migrate, local database, dev seed
src/server/           everything that touches data: auth, sprints, questions, checks, stats, storage, models, export
src/server/engine.ts  the checking rules (pure, unit-tested)
src/app/              pages: annotator ( /, /write, /questions, /check ) and admin ( /admin/... )
tests/                unit tests and the end-to-end workflow test
```

## Licence

MIT — see [LICENSE](LICENSE).
