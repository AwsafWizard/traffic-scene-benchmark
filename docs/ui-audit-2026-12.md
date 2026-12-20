# UI audit, December 2026

A walk through every page as an annotator (azmain) and as the admin, on the local
dev database (4 annotators, 2 sprints, 16 questions). The baseliner page and the
Benchmark results page were read from code: there is no baseliner locally, and the
benchmark snapshot isn't in git. Pages with little data locally will look busier
on the live site, not emptier.

## Pages by role

| Role | Nav tabs | Pages reachable |
|---|---|---|
| Annotator | Home, Write, My questions, Check, My progress, Standings | + question edit, player breakdown |
| Grounder | same minus Write and My questions | |
| Baseliner | Answer | 1 page |
| Admin | Overview, Sprints, Questions, Benchmark, Baseline, Export, Standings, Settings | + sprint, checkers, question review, benchmark answers, model check, annotator detail, Settings tabs (Annotators, Videos, Models, Taxonomy, Account) |

## The main problems

### 1. One sprint is managed from five places

Running a sprint means visiting:

- **Overview** (`/admin`): really "statistics for a sprint", with a sprint picker. Deadlines are set here, though the sprint page shows them.
- **Sprint page** (`/admin/sprints/[id]`): stage, topics, assignment, grounding team, people, pause/rename.
- **Checkers** (`/admin/sprints/[id]/grounding`).
- **Model check** (`/admin/models/check`): sits under Models, has no Settings tab and lights no nav tab.
- **Questions** filtered to the sprint.

The sprint page links to Overview as "Statistics" and to Questions as "Questions", so these
pages are already parts of the sprint, just not laid out as one.

### 2. The same numbers appear in many places

- **One person's stats** appear in 5 places: My progress, the player breakdown
  (`/standings/[player]`), admin annotator detail, the admin Annotators table, and the sprint's People table.
  There are two different 30-day charts: blue bars on My progress, green on annotator detail.
- **Leaderboard**: Standings, plus a copy on admin Overview. The podium repeats the top
  3, who then show again in the list below.
- **Subtype counts** appear 4 times on Overview alone (coverage heatmap, Most written, Thin spots,
  By subtype table), and again on Taxonomy and the sprint's Topics.
- **Sprint people** are listed 3 times on the sprint page: Topics table, Grounding team checkboxes,
  People table.

### 3. The admin nav is flat and doesn't match the pages

- 8 tabs wrap to two lines at 1280px and below, and Sign out wraps too. The annotator nav
  wraps at 1024px.
- "Settings" mixes real settings (Taxonomy, Videos, Account) with people and their
  performance (Annotators) and benchmark machinery (Models, API keys, spend).
- **Bug:** on every Settings tab no nav tab is highlighted. `/admin/settings` redirects to
  `/admin/annotators`, which doesn't start with `/admin/settings`. The same goes for Model check.
- Export is a single 4-field form with its own top-level tab.
- Standings is in the admin nav as well as on Overview.

### 4. Rarely used controls take prime space

- Questions: "Move to another sprint" (bulk move) is always open above the list.
- Baseline: the "New baseliner" form sits above the results.
- Annotators: the "New annotator" form sits above the table.
- Overview: the deadline form is at the top of a statistics page.
- Write / edit: "Capture from a video" takes the top of the page even when video isn't set up.
- The sprint page has paragraphs of explanation in every panel: Writing (2 paragraphs),
  Grounding team, and People.

### 5. Two pages are reports, not dashboards

- **Admin Overview**: about 13 sections. They are stage cards, deadline form, 5 stat tiles, leaderboard,
  status breakdown, category bars, coverage heatmap, most written, thin spots, subtype table,
  V/C/I agreement, flag reasons, model check summary and scene tags.
- **Benchmark results**: about 15 sections. They are effect of leaving questions out, column glossary,
  leaderboard, models and settings, prompt, tiers, breakdowns by facet, checkers vs models,
  letter-position bias, model agreement, difficulty, hardest questions, and the under-60% set.

### 6. Smaller inconsistencies

- Standings: on a tie the podium says 1st/2nd/3rd while the list ranks everyone 1.
- Write / edit: Save sits in the left column. The required scene tags (View\*, Time of day\*)
  only appear in the right column after an image is picked, below the image.
- Admin question review: Accept/Reject sit above the question text and options.
- Phone: the sprint page's 4 stat tiles stack into a full screen before any action.

### Already in good shape

Baseliner page, My questions, Check (incl. empty state), Sprints list, Taxonomy, Export form itself.

## Proposed structure

**Annotator (6 tabs → 5):** Home · Write · Check · My work · Standings

- "My work" = My questions + My progress as two tabs. Your own sprint breakdown (today
  `/standings/[you]`) becomes part of it, with one activity chart.

**Admin (8 tabs → 5):** Sprints · Questions · Results · People · Settings

- **Sprints**: the landing page goes to the live sprint. Each sprint is a hub with tabs:
  Progress (today's Overview statistics), Setup (topics, team, deadlines, pause/rename),
  Checkers, Model check, Standings.
- **Questions**: list and review. Export and Move become buttons that open a panel.
- **Results**: Benchmark, Answers, Human baseline, Models (catalogue, API connections, spend).
- **People**: Annotators and Baseliners. "New …" forms open from a button.
- **Settings**: Taxonomy, Videos, Account and activity log.

## Suggested order (one small PR each)

1. **Nav regroup and highlighting fix.** Cheap, and it gives the biggest gain in coherence.
2. **Sprint hub.** Move Overview stats and deadlines into sprint tabs; fold in Checkers and Model check.
3. **Collapse rare actions.** Move/Export/New-account forms go behind buttons; long help text becomes one line
   plus a "How this works" disclosure. Hide video capture when it isn't set up.
4. **Trim Overview to one subtype view; split Benchmark into tabs.**
5. **Annotator "My work"; fix the podium tie.**
6. **Shared components.** One stat tile, one activity chart, and one person-stats block used everywhere.
