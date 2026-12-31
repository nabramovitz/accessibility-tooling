# reader-path

Opens one web page in headless Chromium and writes a model of what a
screen reader user gets from it. It also writes a review page that shows
the model.

The model comes from the browser's accessibility tree (roles, accessible
names, descriptions, states, headings, landmarks), the Tab order, and the
axe-core rules (gaps and color contrast values). Each gap has a WCAG 2.2
success criterion and its level.

## Install

With Bun (1.5.0 is the tested version):

```
bun install
bunx playwright install chromium
```

Or with Node.js 22 or later and npm:

```
npm install
npx playwright install chromium
```

`.tool-versions` at the top of the repository names the tested versions
of Bun and Node.js for asdf.

It works on Linux, macOS and Windows, with no POSIX shell needed. The
same commands work in sh, cmd and PowerShell. The workflow in
`.github/workflows/reader-path.yml` runs the tests on all three, with
Bun and with Node.js alone. In PowerShell, if the execution policy
stops `npm` or `npx`, run `npm.cmd` and `npx.cmd`.

## Use

In this directory, with Bun:

```
bun cli.js <url> [--out <dir>] [--storage-state <file>]
  [--ignore-https-errors] [--wait-for <selector>] [--idle <ms>]
  [--settle <ms>] [--no-views] [--act] [--trace]
```

Or with Node.js: `node cli.js <url> ...`. Under Node.js the command
runs itself again with Bun when `bun --version` works, and goes on
with Node.js when it does not. `bun cli.js` always runs with Bun. On
Windows, Bun is looked for in the current directory before the PATH.

On Linux and macOS, `./cli.js <url> ...` also works (it starts with
Node.js). On Windows, `.\cli.js` does not run on its own: use
`bun cli.js` or `node cli.js`, or the `reader-path` command that
`npm install -g .` or `npm link` puts on the PATH.

It writes `<dir>/model.json` and `<dir>/index.html`. Open `index.html`
in a browser. A path to a local file also works for `<url>`, also a
Windows path such as `C:\pages\page.html`.

- `--out <dir>`: the output directory. The default is `reader-path-out`
  in the current directory. The files hold the page's text, and for a
  signed-in page that is the signed-in content: do not run the command
  inside another repository, or pass `--out` to a directory outside it.
- `--storage-state <file>`: a Playwright storage state file, for a page
  that needs a sign-in.
- `--ignore-https-errors`: accept a certificate that the browser does
  not trust, for example a self-signed one on a development stack. Off
  by default; use it only for a site you know.
- `--wait-for <selector>`: after the load event, wait until an element
  that matches the CSS selector is on the page. For a single-page app
  that draws its content late.
- `--idle <ms>`: after the load event (and `--wait-for`), wait until
  the page has had no request in flight for this many milliseconds.
  The default is 500, so a page that gets its content by requests is
  read after they end. `--idle 0` reads the page at the load event.
  After 30 seconds the page is read as it is, with the note
  `Page still loading`. Streams (EventSource, WebSocket) do not count.
- `--settle <ms>`: after that, wait this many milliseconds more. For
  content that comes by a timer, not by a request.
- `--no-views`: read the page in the default view only, with no focus
  measures (see "Views" and "Focus measures").
- `--act`: turn the write guard on for the whole load. Every request
  from the page with a method other than GET, HEAD or OPTIONS is
  aborted before it leaves the browser, and a run note says
  `write blocked: METHOD path` (the path only, with no query). The guard
  is on the browser context, so a window the page opens is guarded too.
  WebSocket opens still go. It does not stop a GET that changes data on
  the server. After everything else the tool then presses the controls of
  the page and records what follows (see "Actions"). `crawl` takes it
  too, and `run.json` records it as `act`. Without `--act` nothing is
  blocked and nothing is pressed.
- `--allow-post <path>`: with `--act`, let a POST to this path through
  the write guard. For a site that takes its queries as POST, where the
  page would stay empty. `*` stands for one part of the path, for example
  `/api/*/search`. Give the option once for each path. Name only paths
  that read: the tool cannot know that, and a path that writes is then
  not guarded. `run.json` lists them as `allowPost`.
- `--not-page <text>`: a page that shows this text is not the page asked
  for, for example the message of a lost connection. Give the option once
  for each text. An answer of 400 or more, a sign-in page in place of
  another page, and a heading that says only `404` or `Page not found`
  count without it. The page command reads such a page and says so in a
  run note; `crawl` leaves it out (see "Crawl").
- `--trace`: write one line to stderr as each part of the read ends,
  with the UTC time first: `loaded <final url>`, `checks done <s>`, and
  with `--act` one `act <part> <s>` line for each action part (the parts
  of the "Action phase times" note). Without it the command writes
  nothing while it runs. The lines have no query, no cookie and no page
  text, only URLs as `finalUrl` has them.

The model has the requested `url`, the `finalUrl` after redirects and
scripts, and the HTTP `status` of the main response. `finalUrl` has no
query, no fragment, no user name and no password, as a redirect can
carry a sign-in token there. Of a page asked for with a query, it has
the parts of the query that were asked for, and no other.
When the final URL is not the requested one (query and fragment left
out), a run note says so. A sign-in page in place of the page you asked for shows up there.

Run notes also say when axe-core could not be added to a frame or did
not run; the tree and the Tab order are still written. A `main`
landmark with no content after the settle time gets the note
`Page content empty`: an empty route, a page behind a gate, or a page
that draws its content late (see `--wait-for` and `--settle`).

The model records `axeVersion`, the axe-core version that read the
page. The report names the axe-core version of every model; a model
written before this field existed is named with the installed version.

Each command takes only its own options: the page command the ones
above, `crawl` those and `--max`, `--urls`, `--add`, `--jobs` and
`--version-url`, and `acr`
`--out`, `--base`, `--evidence` and `--decisions`. An option from another command stops the
command with a usage error.

## Viewer

`viewer/index.html` is the review page with no model in it. Open it
in a browser (from a file or from a web server), choose a `model.json`
that reader-path wrote, or drop it on the box. The page shows the
model the same way the generated `index.html` does. Nothing is
uploaded: the file is read in the browser and the page makes no
requests. To refresh, run reader-path again and choose the new file.

The viewer is published at
https://nabramovitz.github.io/accessibility-tooling/ from `main`.

Until a file is chosen the page says "No model loaded". A file that
is not a reader path model gets a plain message, and the page stays
open for another file.

`viewer/index.html` is built from `review/template.html`, the same
template as the generated page. After a change to the template, run
`node src/render.js` and commit the new file; a test fails when the
two differ.

## Views

After the tree, the axe-core rules and the Tab walk, the page is
measured in six more views, on the same load:

- `narrow`: a window 320 px wide (1.4.10 Reflow).
- `zoom`: a window 640 px wide, the layout of the default window
  (1280 px) at 200 % zoom (1.4.4 Resize Text).
- `spacing`: the WCAG text spacing (line height 1.5, paragraph spacing
  2 em, letter spacing 0.12 em, word spacing 0.16 em) (1.4.12).
- `dark`: the dark colour scheme asked (`prefers-color-scheme: dark`) at
  the default window (1.4.3 and 1.4.6 contrast). Only the axe-core rules
  `color-contrast` and `color-contrast-enhanced` run, and their result
  is the check `view-dark` of both rows. A gap says "In dark mode:" and
  then the colours and the ratio as axe-core gives them. A page whose
  colours (text, background and border of the root, the body and the
  first 200 elements) do not change in dark mode has no dark mode: a run
  note says "The page has no dark mode" and there is no check. The
  colour scheme is put back after the view. axe-core's
  `color-contrast-enhanced` passes text under 4.5 : 1 (it leaves that
  text to `color-contrast`), so the report makes a 1.4.3 contrast fail,
  in this view or the default one, a 1.4.6 fail too.
- `motion`: reduced motion asked (`prefers-reduced-motion: reduce`)
  (2.3.3). A run note counts the animations that run in the default
  view and those that still run, and for each names up to 10 elements,
  most animations first (`span.dot ×40`). Nothing is
  pressed in this view, so without `--act` the row is for a person. With
  `--act` the presses decide it (`walk-motion-press`).
- `forced`: high contrast mode (`forced-colors: active`), where the
  browser replaces the page's colours and drops its shadows. The Tab walk
  and the shots of "Focus measures" run again. A control that looks the
  same with and without focus is the proposal `view-forced-focus`; a
  control whose box is one plain colour, and is not in the page's own
  colours, is `view-forced-lost` (an icon drawn as a background). Both are
  under 302.2 (With Limited Vision), as WCAG has no criterion for this
  mode. With none of them, and every stop compared, the checks pass and
  nothing is left for a person. A state that only a press shows (a switch
  that is on) is not compared. This view takes about as long as the Tab
  walk.

In each view, text in a box that cuts it (`overflow: hidden` or `clip`)
is a gap when it is not cut in the default view; text that is always
cut (an ellipsis) is not a finding of these rows. The gap says "Text is
clipped" when the box holds the text itself, and "This box (`div.page`)
cuts off its content" when the text is in its children (a container, such as a page
area with `overflow: hidden`); the box is named, because the gap is on
the nearest node of the tree, which can be the page. A container is a gap only when some of its
text lies outside what it shows; one that cuts off only empty space (a
padding, an empty block) is not. Text in a scroll box inside the
container can be scrolled to, so there the scroll box itself must lie
outside. The space that letter spacing adds after the last letter, and a
box of 1 px (text for a screen reader only), do not count. In the narrow view,
a document that scrolls sideways is a gap on the content that is wider
than the window, unless that content is a table, a grid, preformatted
text, an image, a canvas, an SVG or a video (then a person looks).

In each view, text that overlaps other text is also a gap when it does
not overlap in the default view. The boxes are the lines of each text
node (as the browser lays them out), cut to the boxes that scroll or clip
them. Hidden text, text scrolled out of its box, lines of the same text,
and text in the same element are left out. The overlap is a gap when it
is at least a quarter of the smaller box ("Text overlaps other text
(div.card)"); a box of a line reaches above the capitals and below the
descenders, so a smaller overlap often does not touch a glyph. It is a
run note instead ("Text overlaps a little ..."), and the row is for a
person. Text in a fixed or sticky box (a header, a bottom panel) over
other text is not a gap either: the text under it can scroll into view.
A run note names the pair ("Text under a fixed or sticky box ...") and
the row is for a person. A page with more than 10000 text boxes is not
compared (a note).

A view with no finding, no content that may scroll sideways, no small
overlap and no text under a fixed or sticky box is a pass of its row. The model lists the views in `views`. The
page is not loaded again for a view, so a page that picks its layout only
at load is measured in its wide layout. Content inside a shadow root is
not measured.

## Focus measures

At each Tab stop of the Tab walk, with focus put there by the Tab key:

- 2.4.7 Focus Visible: a shot of the control and 8 px around it with
  focus, and one after focus has moved away. When no pixel differs, the
  control has a gap. When the outline is cut off (by an edge of the
  window, or by a box that clips its content), the gap names what cuts
  it, as the 2.4.13 gap does. Animations stand still and the text caret is
  hidden in both shots, so a text field whose only change is the caret
  is for a person, not a gap. When pixels differ but none by 1.5 : 1 or
  more (a background a shade darker), the change may not be seen: the
  stop is for a person, and a run note names it ("Focus change too
  faint to see for a person").
- 2.4.11 and 2.4.12 Focus Not Obscured: a grid of about 200 points over
  the part of the focused control in the window is tested for an
  element on top that is fixed or sticky (a header, a footer bar). The
  gap gives the share of the control that shows. None of it showing is
  a 2.4.11 gap; any part hidden is a 2.4.12 gap. Content smaller than a
  grid cell can fall between the points.
- 2.5.5 Target Size (Enhanced): a control narrower or lower than 44 px
  is a gap. A small link in a line of text, the browser's own control
  (a checkbox, radio, range, colour, file input or select that is not
  restyled) and a control with a label (the label can be a part of the
  target) are for a person; a run note names them. A larger control for
  the same function (an exception of 2.5.5) is not looked for, so a gap
  can be false for that reason.
- 2.4.13 Focus Appearance (AAA): the same two shots are decoded by a
  canvas in the page, with no image library. The pixels that change by
  3 : 1 or more between the shot with focus and the one without are
  counted, and their area is compared with the area of a 2 px
  perimeter of the control. The perimeter follows the control's
  rounded corners (`border-radius`), so a 2 px ring drawn inside a
  rounded control is the whole perimeter. Both numbers are measures of a picture, so
  there is a margin of error: a gap only when clearly under, that is
  when even the pixels at 2.5 : 1 cover less than three quarters of
  the perimeter. Between that and the full area, or for a text field
  whose only change is the caret, the stop is for a person; a run note
  names it. 2.5 : 1 allows for anti-aliasing, a box on a fractional
  pixel and colour management, which lighten an edge by about that
  much; three quarters allows for the same blur at the ends of a ring.
  Only the 8 px around the control is seen: an indicator further out
  is not counted.
  When the outline would reach past an edge of the window that the page
  cannot scroll past, or past an ancestor that scrolls or clips its
  content, and the measure is not a
  pass, the stop is a gap that names what cuts the outline off: "The
  focus outline is cut off by the left edge of the window: 1024 of
  1200 px² show. Draw it inside the control (a negative
  outline-offset)." The cause is known, so it is not left to a person.
- 1.4.11 Non-text Contrast (AA): the shot without focus of a field (a
  text input, textarea or select) and of an icon button or link (a
  button or link with no text). The edge of a field is compared with the background 6 to
  7 px outside it; the best line from 3 px outside to 3 px inside the
  edge counts, so a border, a fill or a shadow all serve. So does a line
  of another element under the field: at most 3 px high, about as wide as
  the field, up to 16 px below it, in a box with no other field; and the
  border of a box round the field, at most 16 px outside it, that holds no
  other field. A line that is out of view is not read. An icon
  button or link also counts its strongest pixel against its own fill. Under
  2.5 : 1 is a gap (the same margin as above); 2.5 to 3 is for a
  person. A background that is not one colour (an image) or a side at
  the edge of the shot is not read. The row is never a pass: other
  graphics (a chart, a state, an icon that is not a Tab stop) are not
  measured, and only Tab stops are looked at.

A stop whose page or box scrolled out of view between the two shots, or
that stayed beside the focus to the end of the walk, is compared again
after the walk: focus is put on it, then taken off it, with a shot of
each. A stop that is gone by then, or takes no focus, is not compared; a
run note names it and 2.4.7 goes to a person.
With no scroll, the second shot is of the same area of the screen, so
a control that moves or appears only with focus (a skip link) is
compared as any other. A layout change by other content at the same
moment also counts as a change. The
measures stop after 150 Tab stops, with a run note. No shot is written
to disk. The rule ids are `focus-visible`, `focus-obscured`,
`focus-target`, `focus-appearance` and `focus-contrast`.

## Checks that ask a person

Six rows need a person when the page has something to decide, and pass
when it has not. They are measured in the default layout, after the Tab
walk and before the views; `--no-views` turns them off with the other
measures. What is found is a proposal (see "Proposals and decisions"),
never a fail. The text and picture measures are run notes too, for example
`1.4.8 line height under 1.5: 4 text blocks: p.cell ×3 (line height
1.2), p#one (line height 1.3)`, or end in `none`: the elements are
grouped by name, the largest group first (up to 10 groups), each with
its measured value. A question about the page itself (1.4.8, 2.3.2) has
the same key on every page, so one decision holds for all of them.

- 1.4.8 Visual Presentation (AAA), for each block of text: lines over
  80 characters, line height under 1.5, justified text. One question for
  each of the three that found something. The line
  length is an estimate (the width of the box over the mean width of a
  letter in its font), for blocks with more than 80 characters of
  their own text. A line height of `normal` counts as 1.2. Line height
  and justified text count only for text on two lines or more.
- 1.4.5 Images of Text (AA) and 1.4.9 Images of Text (No Exception)
  (AAA): is there text in it? Asked for each raster image, canvas and
  CSS background image (on an element with no text) of 24 × 24 px or
  more. The run notes name raster images more than 3 times as wide as
  high, often banners with text. SVG images are not looked at.
- 2.3.2 Three Flashes (AAA): the picture of the window is watched for
  1.2 s with no action. More than 6 changes in a second (three flashes
  are six changes) is a question; a spinner is one too. What a press
  starts is not watched.
- 2.4.10 Section Headings (AAA): more than 1500 characters of
  paragraphs and list items with no heading between. Text in a table, a
  form or a navigation does not count.
- 3.3.5 Help (AAA): a drawn field to type in that has a label and no
  description, title or placeholder, once for each label (up to 10). A
  search field is not asked about. Fields in a dialog are not seen.

Content inside a shadow root is not measured. The rule ids are
`list-text`, `list-images` (1.4.5), `list-images-enhanced` (1.4.9),
`list-flash`, `list-headings` and `list-help`.

## Crawl: a run over a site

```
bun cli.js crawl <url> [--out <dir>] [--max <n>] [--urls <file>] [--add <file>] [--jobs <n>] [--version-url <url>] [page options]
```

This finds the pages of a site from `<url>` by their links, breadth
first, and reads each one as above. It follows links only (`a[href]`
on the same site): it never presses a button or sends a form, so a
page reached only that way (a stepper, a dialog) is not in the run
unless `--urls` or `--add` names it. Paths with `login` or `logout` are skipped,
and a sign-in page in place of a page stops the crawl with a note.

One page stands for each route shape: a path segment that is a UUID
or all digits counts as `id`, so `/apps/<guid>/routes` is read once.
To find the pages, the crawl opens up to two instances of a shape and
follows the links of both; the run keeps the instance with more links
to the same site (the first, if they are equal). An empty first
instance thus does not hide the pages below it. If the first two
instances are both empty, name the pages with `--urls`.
The page options (`--storage-state`, `--ignore-https-errors`,
`--wait-for`, `--idle`, `--settle`, `--no-views`, `--act`, `--trace`) apply to every page, when the
crawl looks for links and when it reads the page. An element named by
`--wait-for` must be on every page of the site.

- `--out <dir>`: the run directory. The default is `reader-path-run`.
  Each page goes to `<dir>/pages/<shape>/` (`model.json` and
  `index.html`; `<shape>` is the path with `/` as `_` and ids as `id`;
  the model holds its `shape` too),
  and `<dir>/run.json` lists the pages, the pages dropped because they
  landed on another page of the run, and the URLs skipped. A page is
  dropped when it lands on a page in the list (a default tab) or on a
  page an earlier one landed on (two tabs that now go to one); it is
  not read past its load, so it costs only the load. The same care as
  for `--out` above: the models hold the signed-in content.

  A page whose tree shows a progress bar, a status or alert that says
  "Loading", or a busy element gets the run note `Page shows a loading
  sign`: it was probably read before its content came, so its numbers
  are wrong. `run.json` lists these pages under `loading`, and the
  command prints how many. Pages where link discovery still had a
  request open when its wait gave up are listed under
  `discoverStillLoading`, with a printed line: links on them may have
  been missed.
- `--max <n>`: the most pages to read. The default is 100.
- `--urls <file>`: one URL a line; the crawl reads these and finds no
  others. An address keeps its query, so `/list?view=a` and
  `/list?view=b` are two pages: their shapes are `list_view=a` and
  `list_view=b`, with ids as `id`. Do not list an address with a token
  in its query: the query is in the model and in the name of the folder.
  Two listed pages of one shape get a folder each, the second `<shape>_2`.
  Links that the crawl finds by itself are followed without their query.
- `--add <file>`: one URL a line; the crawl finds pages as usual and
  reads these as well. Use it for pages no link reaches: a page a
  button opens, or a tab that shows only on some items (an app that
  uses the autoscaler). A listed page stands for its shape, in place
  of the page the crawl found for it. Its links are not followed.
- `--jobs <n>`: read this many pages at the same time, each in its own
  browser. The default is 1. The pages in `run.json` keep the order in
  which they were found. More jobs put more load on the computer and
  on the site, so a page can seem done while it still loads: look in
  the models for a "Loading" status before you use the numbers. When a
  page fails, no new page starts.
- `--version-url <url>`: a URL that names the site's build (Stratos:
  `/pp/v1/version`). The crawl reads it before the first page and after
  the last and writes both answers to `run.json` under `build` (`before`
  and `after`; JSON when it parses). A shared site can be redeployed
  while a run reads it; when the two answers differ, the command says
  so. With `--trace` the crawl also reads it at each page start, and a
  `BUILD CHANGED <answer>` line marks the first page read on a new build.

With `--trace` the crawl writes `build <answer>` (with `--version-url`),
`found <n> page(s)`, and for each page `page <i>/<n> start <url>`, the
page lines above after `page <i>/<n>`, and `page <i>/<n> done <s>` (or
`dropped: lands on <url>`). With `--jobs` above 1 the lines of pages
read at the same time mix; the `page <i>/<n>` names them apart.

A page that is not the page asked for (see `--not-page`) is not read past
its load and has no folder; nor has a page that does not load or fails
half way. `run.json` lists it under `wrong` with the
reason, and the command prints the list and exits with an error. After
three in a row the run stops; `notRead` lists the pages left. The other
pages are written, but look at the cause before you use them.

Then `bun cli.js acr <dir>/pages/*/model.json --out <file.yaml>`
writes the report for the run.

## OpenACR draft

```
bun cli.js acr <model.json>... [--base <yaml> [--evidence <file>]] [--decisions <file>] --out <file.yaml>
```

This reads the `model.json` of one or more pages (made by this
version or later: it needs the `checks` table) and writes a draft
OpenACR report in YAML, with one row for each WCAG 2.2 criterion and
each Section 508 chapter 3 provision (302.1 to 302.9). Only the `web`
component (`none` for chapter 3) is written. The rows come from the
catalog in `catalog/`, a copy of the GSA/openacr catalog (see
`catalog/NOTICE`).

The tool writes three levels. It never proposes a level that its
checks do not support; when in doubt it writes `not-evaluated`.

- `supports`: a check passed, every page has a result for the row (a
  pass, or a rule with nothing to check), and no check failed or needs
  review on any page. 4.1.1 is always `supports`; the note links the
  W3C texts that say why.
- `partially-supports`: a check failed on at least one page. The note
  names the page and the gap. A gap (the same role, name and text)
  on at least half of the pages, and on two or more, is one line,
  `On 48 of 48 pages: Collapse sidebar: ...`, before the per-page
  lines; its per-page lines are left out. A control whose name changes
  from page to page stays a per-page line.
With two or more models from one run, the tool also runs its own
checks over the whole run, beside the axe-core rules, the Tab walk (`tab-walk`,
2.1.2), the views (`view-narrow`, `view-zoom`, `view-spacing`,
`view-motion`), the focus measures (`focus-visible`,
`focus-obscured`, `focus-target`, `focus-appearance`,
`focus-contrast`) and the checks that
ask a person (`list-text`, `list-images`, `list-images-enhanced`,
`list-flash`, `list-headings`, `list-help`): `run-title` (2.4.2: the same title on every page is a fail),
`run-navigation` (3.2.3: each navigation landmark, by name; shared
items in a different order are a fail, items on some pages only go to
review),
`run-identification` (3.2.4: a component that appears once on a page
with different names on different pages goes to review), `run-help`
(3.2.6: a help or documentation link on every page, some pages, or
none), `run-ways` (2.4.5: navigation plus a search on every page, else
review), `run-location` (2.4.8: with `--act`, a breadcrumb or a current
item in a navigation on every page is a pass, else review), and
`run-media` (1.2.1 to 1.2.9 and 1.4.7: audio and video
elements counted; none found is evidence for the person, never a level).
A run is the models under one `<run>/pages/` directory, one user's
pages: `acr` given several runs compares pages within each run, never
across runs, since users with different roles see different navigation.

Each page also counts its media (`media` in the model: `video`,
`audio`, `object`, `embed`, `iframe` from a known player host, and
`audio` or `video` with `autoplay`); a page that has any gets a run
note, `Media elements: 1 video, 1 autoplay`. The 1.2.1 to 1.2.9, 1.4.2
and 1.4.7 notes carry one line from all the pages: `No media elements
on 12 pages`, or the pages that have some, with `none on 3 other
pages`. The tool does not write not-applicable: a person does, with
that line as the evidence. The player hosts: youtube.com,
youtube-nocookie.com, youtu.be, vimeo.com, dailymotion.com, wistia.com,
wistia.net, soundcloud.com, spotify.com, twitch.tv (and their
subdomains).

- `not-evaluated`: anything else. The note says what a person must
  look at, after `Needs a person:`: no automated check covers the row;
  a page has no result for it (for example, axe-core did not run
  there, or did not check a frame of the page); axe-core could not
  decide (also when other rules passed); or
  the rules found nothing to check, so a person says if the row is not
  applicable.

The tool never writes `does-not-support` (whether a gap hits "the
majority of product functionality" is for a person to say) and never
writes `not-applicable` (an axe-core rule with nothing to check does
not show that the criterion does not apply).

A chapter 3 row (302.x) takes the worst level of its related WCAG rows,
in this order: `does-not-support`, `partially-supports`,
`not-evaluated`, `supports`, `not-applicable`. The related rows are the
ones in the report, base rows included, so a chapter 3 row can be
`does-not-support` or `not-applicable` only when a person wrote that
for its WCAG rows. A base level that is not an OpenACR level counts as
`not-evaluated`, and the command prints the row. 302.1 and 302.9 also
have a part that no WCAG row covers (the rule of comparable
information, the reading level), so they are never `supports`. The
tool's own checks filed under a chapter 3 row (the 302.1 proposals)
count as a related row: a decided defect makes 302.1
`partially-supports`, and their lines are in its note. A
chapter 3 row built with a level from a person's row ends with "from
automated checks and the base file".

Notes are Markdown, as OpenACR renders them: each line is a paragraph,
and Markdown punctuation in a title from the page is escaped. A local
page (a `file:` URL) is named by its file name only.

A person confirms every row before the report is published. A report
cannot be published with `not-evaluated` at level A or AA; the command
prints how many such rows remain, how many rows it proposed as
`supports` from automated rules only, and each model file where
axe-core did not run, or did not check a frame.

- `--out <file.yaml>`: required.
- `--base <yaml>`: a report that a person owns, for example an earlier
  draft that a person edited. Its top-level fields are kept as they
  are, except `catalog` and `report_date`, which the tool always sets,
  and `evaluation_methods_used`, which the tool writes again while it
  still starts with the tool's own text. The base is read as plain
  YAML (an unquoted date stays text), and every `num` is written as a
  string. Chapters that the tool does not write (hardware, software,
  support documentation) are kept from the base.

  A row is the person's once its note no longer ends with the
  "Proposed by reader-path ..." line. To take a row as your own,
  change the level and delete that line. A person's row is kept as it
  is. Rows that still end with that line are the tool's, and they are
  proposed again on every run, from the new evidence. When a person's
  row has a better level than the new evidence (in the order above),
  the command prints the row number and both levels, for example
  `base row 1.4.3: supports; new evidence: not-evaluated`. The line
  is printed only when the new evidence has something to say: a
  failing rule, a rule that needs review, a page with no result for
  the row, or an unchecked frame. A row that no rule covers prints
  nothing.

Without `--base`, `title`, `product.name` and `author.email` are
placeholders to fill in.

- `--evidence <file>`: what the answers in `--base` rest on, so an answer
  given once is asked again only when there is a reason. The first run
  writes the file: for each row a person owns, the result of every rule,
  the proposals, and for the media rows whether a page has media. A later
  run compares, and prints each row to answer again and why, for example
  `base row 2.5.8: answer it again, its evidence changed: target-size was
  pass, now fail`. That is: a rule with a worse result, or one that no
  longer fails; a proposal that was not there; media where there was none.
  The row is printed on every run until its level or its note changes (a
  new date in the note is enough); then the evidence of that run is kept.
  Keep the file beside the base file. With it, the line for a row whose
  new evidence is only `not-evaluated` is not printed.
- `--decisions <file>`: a person's verdicts on the proposals (below).

### Actions (`--act`)

With `--act`, after the tree, axe-core, the Tab walk, the views and the
text passes, an action phase loads the page again and presses its
controls. The tree, axe and focus results are from the page before any
action. Every request that writes is blocked (above), so a press can
only open a step, or try a write that does not leave the browser.

**What is pressed.** One press for each distinct control that is
visible and enabled: buttons, `role` button, menu item, tab, switch,
checkbox and radio, `summary`, input buttons, and links that act in the
page (`href` to `#...`, `javascript:` or the same page). A link to
another page is not pressed: the crawl follows it. A select is changed
to another option. The list is read again after each press, so the
items of a menu that a press opened are pressed too. There is no fixed
number of actions; a press that does not go idle in 10 s is cut off.

**Rows.** The same control in each row of a list is one action,
pressed on the first row: a control inside a `tr`, `li`, `role=row`,
`role=listitem` or `role=option` is told by its place in the row and the
first word of its name (digits alike), so "Delete row 1" and
"Delete row 2" are one. Elsewhere a control is told by its role and name.

**Order and reload.** Sign out and log out are pressed too, last. Each
action starts from the page as loaded: the page is loaded again when the
address changed, or a dialog is still open after Escape; else the next
action runs on the same page. After a press that opened a dialog, Escape
is pressed; a dialog still open after the idle limit is the event
`dialog did not close`, and the page is loaded again. If an action lands
on a `/login` page, the event `signed out by the action` is recorded,
the cookies of the saved storage state are put back (its local storage
is not), and the walk goes on. The SSH terminal page (a path with `/ssh`,
or a `.xterm` element) is not acted on: a run note says so.

**The rules on what opened.** axe-core reads the page as loaded, so a
dialog, a menu or a list that a press opens was not there. After a press
it runs again on what the press opened: a dialog, menu, list box, tree,
grid or popover drawn now and not before, and the element that the
control names in `aria-controls` once it is expanded. The list of a
combobox is read when Down opens it. What it finds is a gap on the
control ("In what "Open" opens, on input#name: ..."), and its rules count
for the rows as those of the page do. A run note says how many presses
were read this way. Content that opens inside a shadow root is not found.
A small target (2.5.8) that is too close only to a control the opened
content covers, all but its edge, is left out.

**The recorder.** From a mark before the press to 2 s after the page is
idle again (`AFTER_IDLE` in `src/act.js`), the events are:

- `focus`: the active element before and after; where focus lands after
  a dialog opens, and after it closes (back on the control, or not). A
  control in an open popup (a menu item: `aria-haspopup` and
  `aria-expanded=true` on the button that holds or controls it) may be
  gone when the dialog closes; focus back on that button is a return too.
- `live`: new text inside a live region (`aria-live`, `status`,
  `alert`, `log`); `text`: new text outside any live region. Not
  counted: text in a dialog or in a node that holds one (an overlay),
  text hidden from readers (`aria-hidden`, such as an icon word) or not
  drawn, text that was on the page before the press (drawn again; both
  read the same way, numbers alike, and a run of numbers with time units
  is one mark, so a clock that ticks or drops a zero part ("52m", then
  "52m 1s") is not new), and text after a control that states
  its own change (`aria-expanded`, `aria-pressed`, a tab, a checkbox), and text in the pressed
  control or in the control that has focus after the press (its own new
  name: "Show secrets" to "Hide secrets").
  Text in nodes put into a parent that lost a block of 40 or more
  characters in the same press (cards swapped for a table) is content
  the person asked for, not a status message: a `note` `view replaced:
  ...`, and no `text` event.
- `context`: the address changed, a dialog opened, a new window. On
  focus alone (the control is focused before it is pressed; the change
  makes an action of kind `focus`) or on input alone (a select, checkbox,
  radio or switch changed) it is a finding.
- `write`: `write blocked: METHOD path`, from the guard, for this action.
- `dialog`, `note`: `dialog closed by Escape`, `dialog did not close`,
  `signed out by the action`, `could not press: ...`.

**Hover and focus content (1.4.13).** Before the presses, each distinct
control is hovered and then focused, from the page as loaded. The list
is wider than the presses: it adds elements with `aria-describedby`,
`mattooltip`, `data-tooltip` or a `tabindex` (an icon with a tooltip),
and links, which are hovered and not followed. The pointer is moved to
the control's centre and focus is set; nothing is pressed. New content is
the first element that was not drawn before (not drawn at all, or added)
and now is, with text, outside a dialog; the tool looks for it for 0.6 s
(`HOVER_WAIT`). A control with no new content leaves no action. With
content the tool records, in order: `content` (the text); `persist`: does
it stay 1 s with no move; `dismiss`: is it gone after Escape, pointer and
focus unmoved; and, for hover, after loading the page again, `hoverable`:
does it stay when the pointer moves onto it. Each of the last three has
`ok: true` or `false`. Dismiss and hoverable are tested only when the
content stayed the 1 s. The action has kind `hover` or `focus`. After
a new address, a dialog, or content that is still there with the
pointer and focus away, the page is loaded again (for the hoverable
test too); content that goes when they leave needs no load. The text
found is not counted as a status message (4.1.3) when the control is
pressed later. Hovers are bounded apart from presses, by the same
`ACTION_MAX` (note `hovers stopped at 200`); the options `actHover`,
`actHoverOnto` (ms) set the waits for tests. A page with many controls
costs about 1 s a control for the two waits.

**Reads with no action.** First of all, on the page as loaded, before
any action:

- *Pointers.* The listeners of every node and of `window`, through the
  DevTools protocol (`DOMDebugger.getEventListeners`). A `touchmove` or
  `gesture...` listener on an element (2.5.1), an element that can be
  dragged (`draggable`, a `dragstart` listener, a `cdk-drag` class;
  2.5.7), a `devicemotion` or `deviceorientation` listener on `window`
  (2.5.4), and `touch-action: none` on the page (2.5.6) are proposals.
  Listeners on the document, `html` or `body` are left out (a page-wide
  "click outside" listener does not act on a control).
- *Mouse down (2.5.2).* Each control with a `pointerdown`, `mousedown`
  or `touchstart` listener on it or on a box around it is tried: the
  pointer goes onto it, the button goes down, and the page is read 0.3 s
  after idle; then the pointer moves away and the button comes up there,
  so no click fires. New text, a dialog, a new address or window, a
  blocked write or a change of `aria-expanded` while the button is down
  is an action of kind `down` and a proposal. A listener that only draws
  (a ripple) changes none of these. With no such control, 2.5.2 gets no
  walk check.
- *Order (1.3.2).* The blocks of main with their own text, in reading
  order. A block drawn wholly above the block before it in the same
  column (more than a line higher), or wholly before it on the same line,
  is a proposal (at most 5 a page). Columns read one after the other are
  not: the later column does not overlap the earlier one. Text only for
  screen readers (a box of 1 px that clips it) is left out: it has no
  place on the screen.
- *Words (1.3.3).* A sentence of main that points by place ("on the
  right", "above", "below") or by shape or colour ("the round button",
  "the red icon") is a proposal (at most 5 a page).
- *Location (2.4.8).* `model.location`: `breadcrumb` (a navigation or
  box named or classed breadcrumb), `current` (an `aria-current` item in
  a navigation) or `null`. The run check `run-location` reads it.
- *The session (2.2.1, 2.2.3, 2.2.5, 2.2.6).* With `--storage-state`,
  the cookies the saved sign-in holds are read after the load (the
  server may have renewed them): the soonest end is a run note (the
  cookie's name, never its value). An end less than 20 hours away is a
  proposal for each of the four rows: a person checks the warning, the
  way to extend, and that the work goes on after a new sign-in. The tool
  does not wait for the session to end (D5). The session is the site's,
  not a page's: in a crawl the four proposals stay on the first page
  that has them, and each other page gets a run note that names it
  (its rows are still review).
- *The sign-in page (3.3.8, 3.3.9).* The page itself when it has a
  password field; else, with `--storage-state`, the same address in a
  fresh context with no cookies (writes blocked there too; up to 5 s for a
  password field to show, `SIGN_IN_WAIT`), with a run note. A paste
  event is sent to the password field: a handler that cancels it is a
  proposal. A `canvas`, a captcha box or frame, or a `data-sitekey` is a
  puzzle, a proposal. The sign-in page is read once a page, not once a
  run.

**Updates by themselves (2.2.2, 2.2.4).** Then the page as
loaded is watched for 10 s with no action (`WATCH`). A drawn block (a
section, list, table, paragraph, form, or a region, log, timer, feed or
status role) whose text changes at least twice is an update; one change
is a late load and is not counted. Each update is an action of kind
`idle`, named by the block's label (its `aria-label`, or the heading of
its section), with the events `update` (how many changes, and the text)
and `control`: is there a pause, stop or hide control (or an "auto
refresh" switch) in the block or up to three parents above it, with
`ok: true` or `false`. A clock that ticks is an update too: a person
decides it once for the run.

**Forms (3.3.1, 3.3.3).** After the presses, each `form` (or
`role=form`) with a submit control is submitted, from the page as
loaded: once with every text field empty, then once for each typed
field (`number`, `email`, `url`, a `pattern`, or a numeric
`inputmode`) with a wrong value typed in (`e` in a number field, `x` in
an address field, `abc` in a pattern field) and the other fields safe
(below). Every write is blocked, so nothing is sent. A field is marked
in error when `aria-invalid` turns true, its border, outline, shadow or
class changes (not while it has focus: a focus ring is not an error
mark), or, with no `novalidate`, the browser's own check fails. Its error
text is the text linked to it (`aria-describedby`, `aria-errormessage`),
the browser's message, or new text on the page. Each form is one action
of kind `submit`, with a `submit` event for each case and an `error`
event for each field marked in error.

**Steppers (3.3.7).** When the page has a control named Next or
Continue (not "Next page", a list paginator), the steps are walked: the empty fields of each step are filled
with safe values, and Next is pressed, until there is no Next, after 10
steps (`STEP_MAX`), or when Next does not go on (the step's fields are
the same; a `note` event). Each step is a `step` event with its field
labels. A label asked again in a later step, empty and with nothing to
choose from (a select, a list, a combobox), is a finding. The last
step's submit is not pressed. The action has kind `steps`.

**Safe values (D4).** `a11y-test` for a text field,
`a11y-test@example.com` for an address, `https://example.com` for a
URL, `1` for a number or telephone field, the first option of a select;
date, range, colour and file fields are left as they are.

**Single keys (2.1.4).** After the forms, from the page as loaded,
each of `a`–`z`, `0`–`9`, `?`, `/` and `.` is pressed once (`KEYS`).
Before each key, focus is taken off the active element and the tool
checks that it is on the page body; if focus does not stay there, the
keys stop with the run note `Single keys stopped: focus does not stay on
the page body`, so a key never types into a field. The recorder runs as
for a press, but watches 0.3 s after the page is idle, not 2 s
(`KEY_AFTER`): a shortcut acts at once, and a request it starts is
waited for; an effect that a timer draws later than that is missed. A key after which focus left the body, the address changed,
a dialog or window opened, a write was blocked or new text came is an
action of kind `key` (name `Key "s"`), and the page is loaded again. On
a page that updates by itself, new text after a key is not counted (the
watch saw that text change with no key). The 39 keys cost about
0.3 s each, about 12 s a page; with the watch, `--act` adds about 22 s
a page.

**Comboboxes (2.1.1).** Last, on a page that has one, from the page as
loaded (loaded again before each), each drawn, enabled `role=combobox` is
worked by keys
only, as the APG combobox pattern sets out: focus it, Down opens its
list, Down moves, Enter picks. A list that does not open, no current
option (`aria-activedescendant`, or an option with focus), or a pick
the combobox does not then show is a `walk-combobox-keys` proposal. In a
list of several choices (`aria-multiselectable`), a pick is a change of
the option's `aria-selected` or `aria-checked`. A
list of one option, or a current option that is disabled or already
shown, is not judged. Each step waits for the page to be idle and at
least 0.5 s, so a list that loads its options, or shows the current
option late, is read once it has.

**Model.** `model.actions[]`: `{ id, kind, node, name, events }`. `kind`
is `press`, `focus`, `hover`, `down`, `submit`, `steps`, `key` or `idle`; `node` is the tree node with that name; each event is
`{ t, type, text, ... }`, `t` in ms after the mark. An old model with no
`actions` still reads everywhere. The options `actAfter` and `actIdle`
(ms) of `generate()` set the two times, for tests; no command line option.
`actWatch` (ms, `0` for none) and `actKeys` (the keys, `''` for none)
do the same for the watch and the keys, and `actSignIn` (ms) for the
wait for a password field.

**When the walk ends.** Each distinct control is pressed once, so a
control that comes back is not pressed again; a control with no name
is told by its path of tags and classes, so adding controls before it
does not make it new. A page that makes a new, different control with
each press would never run out, and no reading of the page can tell
that from a large page, so the walk stops after 200 presses on one page
with the run note `actions stopped at 200` (`actMax` sets the number,
for tests).

**What it costs.** The run note `Action phase times:` gives the time of
each part of the walk (reads, watch, hover, mouse down, presses, forms,
steps, keys), with the number of controls hovered, mouse-down tests,
presses and forms.

**Checks.** Each is a proposal (never a fail) with a `walk-` rule, and
the row is review. When the action showed the good case and the rule has
no proposal, the check is a pass for that page.

| Rule | Row | When it proposes |
|---|---|---|
| `walk-focus-return` | 2.4.3 | focus is not on the control after its dialog closes |
| `walk-dialog-focus` | 2.4.3 | a dialog opens and focus stays outside it |
| `walk-focus-lost` | 2.4.3 | focus moves to the body after a press (no new page or dialog); not when the control could not be pressed |
| `walk-motion-press` | 2.3.3 | a press starts a transition, a keyframe animation or an `animate()` call of 50 ms or more that changes place, size or turn, although reduced motion is asked for; it is asked for through all actions (AAA) |
| `walk-live-missing` | 4.1.3 | new text with no live region, on the same page and with no live text in the same action (a pass when live text came). Not the words of controls and of labels that came with them, and not one more row of a list |
| `walk-popup-role` | 4.1.2 | a control with `aria-haspopup` was pressed and is expanded, but the popup it controls (or, with no `aria-controls`, any drawn element) has no role that `aria-haspopup` names (`true` is a menu) |
| `walk-opened-cover` | 2.4.11 | a press opened content (`aria-expanded` to true, with `aria-controls`); Tab on, up to 20 stops, reaches a control outside it that does not show at all past it (the same grid as the focus measures). Escape is pressed there, twice when the first one leaves the content open (it can be for a tooltip), and the finding says whether the content closed and focus stayed (2.4.11 Note 2, informative). A warning, not a gap: the person opened the content. An opened dialog is left to the dialog checks |
| `walk-opened-cover-enhanced` | 2.4.12 | the same, for any part of the control hidden (AAA) |
| `walk-context-focus` | 3.2.1 | focus alone opens a dialog or window or changes the address |
| `walk-context-input` | 3.2.2 | changing a select, checkbox, radio or switch changes the context; not another query of the address on the same page (not loaded again, same path, title and `h1` headings), such as a filter kept there |
| `walk-write-no-confirm` | 3.3.4 | a write was blocked, with no dialog or confirming text before it (not for sign out, and not for a toggle that undoes itself: `aria-pressed`, a switch or checkbox role, or a name such as "Add to favorites", "Pin", "Follow"; a note instead) ; the finding names the three cases 3.3.4 covers, so a person rules) |
| `walk-write-no-confirm-reversal` | 3.3.6 | the same finding, for AAA; both say the write was blocked, so an undo shown after a success was not seen |
| `walk-hover-persist` | 1.4.13 | content that appeared on hover or focus is gone within 1 s with no move |
| `walk-hover-dismiss` | 1.4.13 | the content stays after Escape |
| `walk-hover-hoverable` | 1.4.13 | hover content is gone when the pointer moves onto it |
| `walk-error-no-text` | 3.3.1 | after a submit, a field is marked in error with no text |
| `walk-error-unnamed` | 3.3.1 | the error text is not linked to the field and does not name it |
| `walk-error-no-suggestion` | 3.3.3 | after a wrong value, the error text has no word of how to fix it (enter, must, such as, format, ...) |
| `walk-redundant-entry` | 3.3.7 | a later step asks again, empty, for a field an earlier step asked for |
| `walk-combobox-keys` | 2.1.1 | a combobox's list does not open with Down, shows no current option, or Enter does not choose it (a pass when a combobox was worked to a pick and none failed) |
| `walk-single-key` | 2.1.4 | a key alone, with focus on the body, does something (a pass when every key was tried and none did) |
| `walk-update-no-pause` | 2.2.2 | a block updates by itself with no pause, stop or hide control near it |
| `walk-update-no-pause-interrupt` | 2.2.4 | the same finding, for AAA |
| `walk-gesture` | 2.5.1 | an element listens for a swipe or a multi-touch gesture |
| `walk-down-event` | 2.5.2 | a control acts while the mouse button is down |
| `walk-motion` | 2.5.4 | the page listens for device motion or orientation |
| `walk-input-limited` | 2.5.6 | `touch-action: none` on the page (AAA) |
| `walk-drag` | 2.5.7 | an element can be dragged: is there a single-pointer way? |
| `walk-order` | 1.3.2 | a block is drawn above or before the block it follows in the reading order |
| `walk-sensory` | 1.3.3 | an instruction points by place, shape or colour |
| `walk-session-timeout` | 2.2.1 | the session ends in less than 20 hours (never a pass) |
| `walk-session-timing` | 2.2.3 | the same, for AAA |
| `walk-session-reauth` | 2.2.5 | the same, for AAA |
| `walk-session-warning` | 2.2.6 | the same, for AAA |
| `walk-signin-paste` | 3.3.8 | the sign-in page cancels a paste into the password field |
| `walk-signin-paste-enhanced` | 3.3.9 | the same, for AAA |
| `walk-signin-puzzle` | 3.3.8 | the sign-in page shows a puzzle (a canvas or captcha) |
| `walk-signin-puzzle-enhanced` | 3.3.9 | the same, for AAA |

A person decides each proposal (see "Proposals and decisions"). The tool
writes no `not-applicable` or `does-not-support`.

**Timeline.** The review page has a "Timeline" section after the
proposals: each action of the page with its events in order. It is
hidden when the model has no actions.

### Proposals and decisions

Some findings need a person: whether a link name says where it goes,
whether a heading describes its section. The tool writes these as
proposals in the model (`proposals`: the WCAG row, the check, the box,
the finding and a suggested fix), never as a fail. The review page
lists them under "Proposals". For each one, press Defect or Fine and,
if you like, write a note. Type your name and press "Save decisions":
the browser saves `decisions.json`. To add to an earlier file, load it
first with "Decisions file to add to"; a decision made on the page
replaces the loaded one for the same page and proposal.

```json
{ "version": 1, "decided": [
  { "page": "applications_id_id_summary", "key": "...", "verdict": "defect",
    "note": "", "by": "A. Person", "date": "2026-11-12" } ] }
```

`page` is the page's shape (as in the run folder), or `null` for every
page with that proposal; a decision for the page wins over a `null`
one. A model with no shape (one page read on its own) takes only the
`null` decisions. The key is the check, the role, the name and the
text, with numbers as `#`, so it stays the same from run to run.

In the report, per page and check: a defect is a fail of its row (the
row is at most `partially-supports`) with the finding, who decided and
when as a gap line; an open proposal keeps the row `not-evaluated`; a
check whose proposals are all fine passes. The row note counts them:
`3 proposals for a person (1 decided defect, 1 fine, 1 open)`, and
names who decided. A decision that no proposal matches any more is
printed as stale, unless its page is not in this run. A base row a
person wrote still wins.

#### Link purpose (2.4.4, 2.4.9)

After the views, a pass over the tree reads each link's name and target
(`href` on the link node, saved without its query or fragment, as a
query can hold a token; so links that differ only in their query are
one target). It runs with or without views, on the same
page and load, and proposes; it never fails a row. Each finding is
proposed for 2.4.4 and again, under the same rule id plus `-alone`,
for 2.4.9 (the name read without its context).

- `text-link-same-name`: links with the same name go to different
  pages. Names compare in lower case without ends of punctuation; two
  spellings of one page (a fragment, a trailing slash) are one target.
  A link in a table cell has its column header as context: when the
  headers tell the links apart, the finding is for 2.4.9 only.
- `text-link-vague`: the name is "click here", "here", "more", "read
  more", "learn more", "link" or "this link".
- `text-link-url`: the name is only a URL. A URL can be the purpose, so
  a person decides.
- `text-link-footer-differs` (a run check): a link outside `main` with
  the same name goes to different pages on different pages of the run.
  The proposal sits on the first page.

A link with no target is not compared. Links that share a name inside
one card list are the usual false positive: the heading above each is
the context 2.4.4 allows, so a person marks them Fine once.

#### Headings, labels and names (`text-` checks)

After the views, a text pass reads the built tree and, in one script in
the page, which text sits in an icon-font element (a ligature word such
as `home` or `more_vert`). It runs with or without views. Each finding
is a proposal and never a fail. Proposals with the same key on a page
are one proposal with a count `n` (a delete icon on 40 rows is one).

For 2.4.6 Headings and Labels:

- `text-empty-heading`: a heading with no words.
- `text-icon-label`: a heading or field label whose name has an icon
  word beside its real text ("home Home").
- `text-label-same`: two fields in one form with the same label (radios
  are left out: a group shares a label). Needs a `form` in the tree.
- `text-main-no-heading`: a main with content and no heading.

For the tool's own rule (the rule of comparable information), reported
under row 302.1, the row it belongs to, as it has no WCAG number:

- `text-icon-name`: an icon word in the name of a control. A name that
  is only a plain word (`delete`) is left alone; `more_vert` is not.
- `text-focus-nameless`: a box with `tabindex` 0 or more, no role and
  no name.
- `text-card-group`: a card (`mat-card`, or a `card` class, with two or
  more parts) with no role and no name for the whole. A card inside a
  button or a link is read as one name and is left out.

Each carries a suggested name in `propose`, from the `title`, the
visible text or the nearest heading. An icon that is `aria-hidden`, or
inside a control with `aria-label`, is not read, so it is not proposed.

#### Use of colour (1.4.1)

axe-core's `link-in-text-block` covers links in text. The tool adds one
check by style, not by picture: small boxes (24 px or less) among
siblings of the same tag, size and shape, with a shared class, that
differ only in colour and have no text and no name (status dots). It
becomes the proposal `text-colour-only`, with the colours named
(`green #2e7d32, red #c62828`) and a count of the boxes. It is never a
fail by itself. A box with text, `aria-label`, `aria-labelledby`,
`title` or `alt`, or beside text in the same parent, is not counted.
The proposal sits on the nearest box the model keeps (a dot with no
name is often not in it). The check runs with views on or off.

#### Language and words (`text-` checks)

Three checks read the text of the page after the views, with or
without views, and write proposals (never a fail):

- `text-language-part` (3.1.2, AA): a stretch of three words or more in
  a script other than the page's (Greek on an English page), with no
  `lang` on its element or an ancestor other than `html`. Names of
  controls and links are not checked, nor stretches of one or two
  words. Text in the same script as the page (French on an English
  page) cannot be told apart.
- `text-reading-level` (3.1.5, AAA): the Flesch-Kincaid grade of the
  prose in `main` (runs of six words or more, not in controls), for an
  English or unmarked page with at least 100 words. Above grade 9 it is
  a proposal with the grade. Syllables are vowel groups, less a silent
  final e and a final ed not after t or d.
- `text-abbreviation` (3.1.4, AAA; the same list serves 3.1.3 and
  3.1.6): words in capitals of 2 to 6 letters with no `abbr` that has a
  `title` and no expansion in brackets beside them. One proposal per
  page lists the words. `OK`, `ID`, `AM`, `PM` and `NA` are left out,
  as is a line with no lower-case letter. Short, well-known words such
  as API or URL are listed too: a person marks the proposal fine.

#### Purpose of fields and regions (1.3.6, AAA)

Two checks, both proposals (`sc` 1.3.6), never a fail:

- `text-purpose-field`: a field for a person's own data with no
  `autocomplete` (or `autocomplete="off"`). It is that kind of field by
  its type (`email`, `tel`, `password`) or by its label, `aria-label`,
  placeholder, name or id: user name or login, email, phone, first or
  last name, or "name" alone ("Application name" is not). The suggested
  fix is the token, for example `autocomplete="given-name"`. A field
  with an `autocomplete` token is not proposed.
- `text-purpose-region`: a `div` with no `role` whose class or id is
  the name of a landmark (`header`, `nav`, `navbar`, `navigation`,
  `sidebar`, `footer`, `search`, `banner`, `main`, with `site-`,
  `page-`, `top-`, `side-` or `main-` before it) and that is not inside
  a landmark. Only the outermost such `div` is proposed.

They run in `generate()` after the views, with or without `--no-views`,
from one script in the page.

## Tests

```
bun run test
```

Or `npm test`. Both run `test/run.mjs`, which runs the tests with
`bun test` when `bun --version` works, else with `node --test`. Both
run the test files in parallel. A plain `bun test` also works, but
runs the files one after another and stops a test after 5 seconds;
`bun run test` gives each test 2 minutes.

## Limits

- One page for each run.
- Chromium only. No other browser and no screen reader is used.
- Without `--act` nothing is clicked or typed. With it, content that
  appears after an action is checked but is not in the tree.
- No events in time: live region messages are not recorded.
- No frames: the content of an iframe is not read. A run note says so.
- The Tab walk stops at 500 Tab stops; a run note says so. Focus that
  does not move, or that goes round a loop without coming back to the
  start, is a 2.1.2 gap. For focus that does not move, a note names the
  control and its description, which may tell the way out (2.1.2 allows
  a way out that the person is told). A walk that stops at 500, or that passes an
  iframe whose Tab stops it does not read, puts 2.1.2 in review.
- Gaps come from the axe-core rules, the views and the focus measures.
  A rule cannot judge whether a name or a text is a good one.
- The results need a person to confirm them.
