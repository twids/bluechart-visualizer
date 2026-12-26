# BlueChart Viewer

An experimental browser viewer for compatible, user-supplied IMG marine charts.
The backend, chart decoder and overview builder are a standalone Rust application.
The browser provides panning, zooming, chart selection, depth soundings, labels,
tiled 3D terrain, local route planning and an automatically selected chart source.
Controls are available in English and Swedish.

No chart files, extracted chart data, caches or chart screenshots are included.
Supply your own charts. The software license grants no rights to chart content.

## Run with Docker Compose

Docker Compose is the recommended deployment method. Put the default chart at
`charts/chart.img` and additional IMG files anywhere below `charts/`.
Copy `.env.example` to `.env` to configure the chart directory and HTTP Host.

```sh
mkdir -p charts cache
docker compose build
docker compose --profile tools run --rm build-overview
docker compose up -d viewer
```

Open http://localhost:8765. See [DEPLOYMENT.md](DEPLOYMENT.md) for configuration,
per-chart overview caches, reverse proxy setup, updates and rollback.
Charts are mounted read-only; the cache is writable for automatic search indexing.
Both are excluded from images.

## Run with Rust

Install the stable Rust toolchain and a C compiler (for bundled SQLite), then:

```sh
cargo build --release --locked
target/release/bluechart build-overview --chart charts/chart.img --output cache/overview.sqlite3
target/release/bluechart serve --chart charts/chart.img --charts-dir charts --cache-dir cache --overview cache/overview.sqlite3 --chart-config chart-config.example.json
```

The default listener is http://127.0.0.1:8765. On Windows use
`Start-Viewer.ps1 -ChartPath C:/charts/chart.img -ChartsDir C:/charts`.
The script builds the Rust executable if necessary.

## Charts and controls

The selection menu lists charts discovered recursively when the server starts.
**All / Auto** is selected initially and selects one supported
base chart for the entire viewport, using configured priorities and coverage.
It falls back to the default chart, then the largest overlapping supported base.
It does not merge overlapping base charts. The active source is shown below the menu.
Restart the server after adding or replacing files; there is no upload endpoint.

Copy `chart-config.example.json` and edit entries keyed by relative chart path.
Each entry specifies `role` (`base` or `overlay`), `status` (`supported` or `partial`)
and integer `priority` (higher first). An overlay uses `companion_of` to name its
base chart's relative path. Only supported base charts participate in Auto.
Unknown GMP charts start as partial until inspected and verified. Broken extra
files remain listed as unavailable and do not prevent readable charts starting.
The explicit default chart must be readable.

The sample policy uses fictional filenames. Inspect and verify each supplied
file before changing its status from partial to supported. A supplementary file
can be configured as a layer on its base chart rather than a separate base.
No charts, product-specific examples or private deployment configuration are bundled.

### Working with the chart

Drag to pan, scroll or pinch to zoom, and twist with two fingers to rotate.
The compass resets north. Arrow keys pan, plus and minus zoom, and Home restores
the initial view. The coverage button fits the selected chart. On a phone, the
bottom toolbar opens a sheet that you can raise, lower or close. On larger screens,
select the active tab to collapse its panel. Full screen also works as a map-only
layout when the browser's fullscreen API is unavailable.

Zoom buttons and keyboard commands start a read immediately. A wheel gesture
keeps the location under the pointer fixed and combines closely spaced events.
During movement and route playback, some labels and contours are temporarily
hidden. Stop or pause for the full view and feature inspection. The loading
indicator appears only for reads lasting more than 160 ms.

Switch between English and Swedish or between day and night colours in the header.
Those preferences use browser storage. The current view URL includes the chart,
centre, scale and orientation, plus 3D mode and exaggeration when enabled.
The URL excludes saved routes and notes. Location tracking is optional and requires
browser permission. A shared view URL can reveal the location on screen.

In **Tools**, choose **Measure distance** and tap points to read the last leg,
true bearing and total distance. **Compare in 2D** draws a second readable base
chart on the right, with a draggable divider. Both sides share the camera.
Chart inspection follows the divider. Comparison ends when you change the base
chart or enter 3D. Aerial imagery is hidden during comparison.

### Follow my boat

On a phone, open the viewer over HTTPS and tap the crosshair below the zoom
buttons. Allow location access and keep the page visible. The viewer follows
your device in 2D and 3D. **North up** keeps the chart facing north.
**Course up** rotates the chart to put your direction of travel at the top.
Pinch to zoom. Drag or rotate the chart to look around, then tap **Follow boat**
to resume. The crosshair or the close button stops positioning. Starting a
simulated route preview also stops live positioning.

The panel shows reported accuracy in metres, speed over ground in knots and
course over ground in degrees clockwise from true north. The symbol follows
the direction of travel. Phone orientation and bow heading are unknown.
If the [browser's location service](https://www.w3.org/TR/geolocation/)
omits speed or course, the viewer can estimate it from recent positions.
Values marked **≈** require movement beyond both reported error radii.
At speeds below 0.5 m/s or with no reliable course, a dot replaces the boat.
Course up keeps the previous orientation while waiting for a new course.

The camera waits for a position within the selected chart's bounds with
reported accuracy of 100 m or better. Positions expire after 20 seconds.
If the provider reports a signal loss, the marker disappears immediately.
A new fix within three seconds of the last one can still use recent movement
to estimate missing course and speed. A longer interruption clears that history.
The viewer suspends location updates when the page is hidden. It keeps recent
fixes in memory only and leaves the share URL unchanged while tracking.
Normal chart requests still send the visible map area to the viewer server.
This is a technical prototype. Do not rely on it for navigation.

### Routes

Use **Automatic route** for an experimental two-point line. The calculation uses
chart features in the area and an approximate margin around decoded land,
shorelines and selected mapped hazards. A single chart must cover the whole
calculation area, including the margin. The usable range depends on chart
detail and the size of the calculation grid. Try shorter legs if a route
exceeds the read budget or would require cells wider than 100 m.

**Plot route** adds points manually. Drag points to adjust them, use **Undo point**
to remove the last point, or **Finish** to end placement. On a phone these
actions are also on the map. Opening the profile or preview pauses placement.
Use **Resume plotting** in **Routes** to continue. Manual lines receive no
obstacle check. Neither mode verifies safe depth, overhead clearance, water
coverage or all hazards.

Changing the chart keeps the points. The viewer reads nearby soundings again and
tries to recalculate automatic routes. If that fails, the previous line stays
dashed with a warning. A source warning also appears when the chart used for the
route differs from the one selected automatically for the visible area.

- Enter knots for estimated time and expand the legs for distances and initial
  true bearings. Time uses constant speed without wind, current or stops.
- Save named routes in this browser or export a GPX file. GPX import reads files
  locally, accepts at most 2 MiB and 2,000 points, and keeps track segments
  separate. Saved and imported lines reopen as editable points. No GPX file or
  personal library is uploaded. Map and depth requests still include the area.
- **Depth profile** plots model depths separately from individual chart soundings
  within 50 m of the route. Move the cursor to identify a location on the map.
  Missing model values break the line. When detailed polygons are available,
  charted land crossings also break the line. Each selected sounding shows its
  distance along the route and its offset. The model alone cannot identify every island.
  The shallowest nearby measurement does not establish a safe minimum depth.
- **Preview in 3D** follows the line at a simulated speed. Pause, seek or change
  playback rate. Close the preview or press Escape to return. Dragging the map
  takes control at the current location.

### 3D and inspection

Choose **3D**, then **Surface** or **Seabed**. Right-drag to rotate and tilt.
On a phone, turn with two fingers and use the slider to change the tilt.
The settings button opens the tilt control (0–60°), land height, seabed scale
and coverage diagnostics. The compass and shared URL reflect camera rotation.
See [VISION.md](VISION.md) for the camera, data formats and inspection tool.

**Archipelago scenery** is on by default in **3D → Surface**. Open the sliders
button and clear the checkbox for the plain surface. The browser remembers
the choice on this device. Showing aerial imagery pauses the effect
automatically. Hide the imagery to restore the selected surface.

The water reflects a stylised sky and nearby shores as the camera moves.
There is no idle animation or live weather feed. Trees are decorative.
Small houses represent existing building points on land. Their shape,
direction and colour are illustrative. Use the chart soundings and inspection
tools for recorded values. Water colour alone cannot tell you the depth.

Hover over or tap points, lines and areas to inspect their readable type, chart
label, available depth and coordinates. Unknown types retain their raw code and
are explicitly marked as unidentified. Marine type names depend on geometry:
the same code can identify different point, line and area features. Boundaries
and symbols are simplified; color bands do not establish numeric depth ranges.
Unidentified polygon outlines, including unverified chart extensions, are
available through the optional **Unidentified areas** layer, which is off by
default.
The optional **Speed limit areas** layer also marks decoded speed-limit text points;
a marker identifies the text location and does not define an area boundary. It highlights chart polygon types
with an explicit speed-limit label, or a supported restricted-area polygon with
a labeled restriction line sharing an exact edge. It uses the selected chart and the current detail level, so areas
without readable labels or matching geometry are omitted. When a detailed view is
reduced by the subdivision limit, the speed layer performs up to four smaller reads
at one additional detail level, up to level 23; it reports incomplete reads as limitations.
When the centre of the view is inside a displayed speed area, its chart label
is also shown above the map, including when the boundary lies off screen. Data can be incomplete
or outdated and is not suitable for determining current regulations.
The separate **Experimental speed limits** layer guesses a possible speed area
when an unlabelled `0x1050e` polygon contains simple speed text from the same
chart tile. Conflicting or conditional speed texts are omitted. This polygon
type also represents other restrictions, so neither the inferred speed nor the
boundary is verified; results change with the loaded area and detail level.
Chart changes clear old objects and cancel superseded requests. Supplementary
contours are detail-only and share the 180-subdivision request budget with the base.

### Place search

The **Find a place** box searches decoded names anywhere in the selected chart,
including outside the current view. **All / Auto** searches supported base charts;
explicit selections also allow partial base charts. Supplementary overlays are excluded.
Use the search box at the top for instant suggestions. One or two characters match
only complete names; three or more also match parts of names. Click a suggestion
or use Up/Down and Enter to select it. Enter
without a highlighted suggestion (or the Search button) opens results in the left
sidebar. Selecting a sidebar result keeps the list available for comparing places;
Back to chart settings restores the controls. Editing the query returns to instant
suggestions. Escape dismisses suggestions first; another Escape or the clear button
clears the search and location highlight. Selecting a result
centres and zooms the map without changing the chart selection. Names match without
case or accents (`Ostergard` matches `Östergård`); exact names rank before prefixes
and substrings. Matching names within 150 m of a group representative can be
expanded in the full results. Each alternative retains its own chart and photos.
Up to 20 groups are shown.

Suggestions start after a 120 ms typing pause. Enter and coordinates bypass
that delay. The current tab reuses up to 32 successful searches for two
minutes, scoped to the selected chart. Warnings and errors always prompt a
fresh lookup the next time you search.

Coordinates use latitude first, for example `59.5, 18.2`, `59,5; 18,2` or
`59° 30′ N 18° 12′ E`. Coordinate input is parsed in the browser. **Places**
shows up to 12 recent selections and saved pins. Use **Drop a pin** or the map
context menu to save a point with a name and a note. Saved places and routes
are local to this browser profile and origin. Clearing site storage removes them.

On every server startup, missing, stale or invalid search indexes are built in the
background for each readable base chart. Existing valid indexes are reused. New or
replaced chart files are discovered on restart. The cache directory must be writable
by the viewer (Docker user `10001:10001`). Map browsing, health checks and searches
against available indexes remain responsive while indexing runs; search warns
when an index is not yet available. Progress and build failures appear in server logs. A normal stop cancels indexing
and removes its temporary file so the next startup can retry.

To force a rebuild manually, use the **same chart discovery arguments and paths**
as the viewer so chart IDs match:

```sh
target/release/bluechart build-search --chart charts/chart.img --charts-dir charts --cache-dir cache --chart-config chart-config.example.json
```

Each `cache/ID.search.sqlite3` scans all non-inherited detail levels in ordinary
marine/base tiles. Fishing/auxiliary tiles and depth soundings are excluded.
Duplicate names within roughly one metre are collapsed; identical names at separate
locations remain separate results. Large charts may take time to index.
The current format adds a trigram index; the previous format remains searchable
while its replacement is built, provided the chart revision is unchanged.
Indexes are published atomically; failed builds preserve the previous index and do
not prevent other charts being indexed. A leftover `.sqlite3.tmp` file requires
inspection before retrying. Chart revisions use chart ID, file size and modification
time. Do not replace charts under a running viewer; restart after changes. Existing
overview caches do not need rebuilding for this feature.

Search uses no external service. Extracted names and indexes are private chart data
and must stay outside Git and distributed images.

## How it works

The decoder supports IMG/FAT continuation records and fragmented allocation,
separate TRE/RGN/LBL subfiles and embedded GMP headers, packed coordinates,
marine depth attributes and label encodings. Reads use file positions without
a shared seek cursor. Tile indexes are loaded on demand and retain four entries
per chart. The geometry LRU has a combined estimated 64 MiB budget across charts;
labels are bounded per request. Active requests and response buffers use additional memory.

At most two map jobs run concurrently. Cache locks cover lookups and insertion,
not entire decodes. Superseded jobs are checked while queued and during decoding.
Broad views use spatially indexed SQLite overview caches with three land-outline levels.
Missing or invalid overview caches are built in the background at startup and become available when complete. Broad views show a warning while a cache is unavailable; check server logs if building fails.

The background worker prepares compact outlines at levels 13 and 15 for the
default chart. Prepared rows share a 12 MiB memory limit. A cold read uses
the SQLite window query immediately. Level 17 always uses SQLite. The
`stats.overview_memory` flag identifies responses using prepared rows.
Versioned browser scripts and styles can be cached privately. HTML, API
responses, chart images and unversioned assets use `Cache-Control: no-store`.

After a pan at a detailed scale, the viewer can warm one narrow strip ahead
of the current view. It requests at most 48 subdivisions when both map workers
are free. The 2D preview uses only polygons. In 3D only the next elevation tile
needs to travel to the browser. Background reads never change Auto selection,
route checks or the current view statistics. A new view cancels this work.
Lookahead is disabled for hidden tabs, data saver and reported 2G connections.

## Read API

- `GET /api/charts`: stable chart IDs, relative names, titles, coverage, support
  status, capabilities, companion relationships and default ID. No absolute paths.
- `GET /api/metadata?chart=ID`: chart metadata, initial view, coverage, overview
  availability and limitations. `chart=auto` returns combined supported coverage.
- `GET /api/features?chart=ID&bbox=WEST,SOUTH,EAST,NORTH&bits=23`: decoded objects,
  warnings, active chart ID/title and statistics. Coordinates use WGS 84.
  `coverage_clipped` indicates that the requested area extends beyond the
  bounds of the active base chart.
- `GET /api/search?chart=ID&q=TEXT`: up to 20 ranked `results` with `chart_id`,
  `chart_title`, `label`, `kind`, `type`, `coordinates` (`[lon,lat]`) and `bounds`
  (`[west,south,east,north]`), plus `warnings` for unavailable indexes.
  Grouped results include `match_count` and up to 12 `alternatives`.
  Omit `chart` for the default or use `auto` for all supported base charts.
  Trimmed queries require 1–100 characters without control characters; malformed
  queries, unknown charts and overlay selections return HTTP 400. Busy search
  workers return HTTP 503. Query text is literal, including SQL wildcard characters.

Omitting `chart` selects the configured default. `chart=auto` selects a base for
the requested viewport. `overlays=ID,ID` adds only configured companions of the
selected base. `fishing=0` skips fishing tiles, `compact=1` removes internal fields
and rounds wire coordinates to six decimals. Responses support gzip.
Client/generation identifiers cancel superseded views (HTTP 409).
The server validates bbox, resolution and Host, serves only explicit web assets
and read APIs, and provides no raw IMG download. Decoded chart content is exposed
to connected clients; configure access according to your chart permissions.

## Validation

```sh
cargo test --release --locked
cargo fmt --check
node tests/run.cjs --unit
node tests/run.cjs --browser
python tests/test_vision.py
```

Feature naming and geometry inspection have synthetic checks that do not need
chart files: `node tests/features.cjs`. The browser regression check is
`node tests/features-browser.cjs` and requires Playwright and Microsoft Edge
(or a Chromium channel selected with `BLUECHART_BROWSER`). It checks the actual
viewer against an in-memory synthetic API, including touch taps and layer toggles.

Synthetic tests cover fragmented files, continuation validation, embedded GMP
headers, signed coordinates, bit boundaries, variable lengths, sounding attributes,
truncation, cache isolation/budget, query validation and catalog selection with
synthetic files, including a deliberately invalid extra file.

`node tests/boat-browser.cjs` uses simulated positions in an isolated browser
to check location permission, follow and pause, zoom, course up, stale readings
and recovery. `node tests/boat.cjs` checks motion estimates and projection.

Optional smoke checks use `node tests/browser-smoke.cjs` with Playwright and a
running viewer. For a known view with DEM, set `BLUECHART_URL` to a shared 3D
view URL and run `node tests/relief-smoke.cjs`. For coverage with DEM, aerial
imagery and two base charts, run `node tests/explore-smoke.cjs`. Those two tests
save private captures under `artifacts/` only when `BLUECHART_CAPTURE=1`.
Use the same detailed view with `node tests/performance-smoke.cjs` to measure
initial and repeat loads, zoom, first relief, settled pans and camera updates
during route playback. Set `BLUECHART_PLACE` to a matching name to measure
suggestions too. Compare runs at the same location on the same hardware.
Timing differences alone do not fail this test.
The default Rust suite uses synthetic data. A separate local regression test
requires the private Norden chart. Set `BLUECHART_NORDEN_SAMPLE` to its path
and run `cargo test --release --locked norden_subdivision_regression -- --ignored`.
No real-chart fixtures, extracted geometry, private fixture manifests or
screenshots are bundled.

`node tests/search-browser.cjs` checks search with a synthetic API and Playwright:
debouncing, keyboard and mouse selection, distant locations, Auto scope, missing
indexes, failures, superseded requests, chart changes and location highlights.
It uses Microsoft Edge by default (`BLUECHART_BROWSER` selects another installed
Chromium channel). Rust search tests cover accent folding, ranking, deduplication,
query validation, scope, result limits, revisions and atomic build failure handling.

Keep generated artifacts private. Use only a small cold/warm detail check and a
two-client check for performance validation; no extensive benchmark suite is required.

## Limitations and licensing

Technical prototype, not for navigation. Symbols are simplified. Depth-area colors
have no verified depth legend. Some labels and attributes are omitted. Light sectors,
NET labels and Huffman coordinates remain unsupported. A chart providing these features can still expose supported 2D content.

See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md). Software is GPL-3.0-only;
chart content retains its own rights. Do not commit charts, extracted geometry,
overview databases or chart screenshots. Docker builds use an explicit source allowlist.

### Harbour photographs and DEM relief

The **Harbour photographs** layer shows camera markers and a list for the visible
area. Open a marker to view embedded overhead and perspective photographs, switch
views, inspect thumbnails and zoom the photograph. No external photo service is used.

Place search also includes named photo locations. Results with photographs show a
camera badge, image count and overhead/perspective availability. In the full result
list, **View photos** opens the photographs directly. Photo names are matched
without accents; matching names at separate locations remain separate results.
Photo search uses the chart media catalog and does not require rebuilding the
existing place indexes.

The viewer loads Three.js locally on demand. WebGL 2 renders the embedded DEM on
world-aligned tiles. The vector coastline controls the visible boundary. Source
spacing is shown separately from display resolution. Land height defaults to 2×,
seabed relief to 3×. Both controls range from 1× to 10×. Surface mode keeps
water level. Seabed mode replaces flat depth contours with model isolines at
5 m intervals down to 30 m, then 10 m intervals. The coverage option marks
missing cells in amber. Missing elevation data or an unavailable GPU leaves
the chart plane visible. The viewer has no building footprints or measured
building heights.

**Aerial imagery** is opt-in. Supported embedded raster references are aligned
to checked chart bounds and cropped where needed. Imagery appears under the
vector overlays in 2D and on the 3D surface. Age, sensor and absolute geographic
accuracy are unverified. Missing coverage leaves the chart visible. No remote
imagery service or persistent image cache is used.

- `GET /api/photos?chart=ID&bbox=WEST,SOUTH,EAST,NORTH`: up to 250 geographically
  indexed photographs, labels, positions, image IDs and overhead/perspective status.
- `GET /api/photo?chart=ID&tile=TILE&image=N&thumbnail=1`: one indexed JPEG or its
  embedded EXIF thumbnail; omit `thumbnail` for the full photograph. Only known
  photo references are accepted; arbitrary IMG bytes/files are not served.
- `GET /api/terrain?chart=ID&bbox=WEST,SOUTH,EAST,NORTH`: a bounded 49×49 grid in
  metres with null for missing values, geographic bounds and source `chart_dem`.
  Request `size=65` or `size=129` for interpolation and estimated source spacing.
- `GET /api/rasters?chart=ID&bbox=WEST,SOUTH,EAST,NORTH&bits=24` returns up to
  96 registered chart image references, coarse layers before fine insets.
- `GET /api/raster?chart=ID&tile=TILE&image=N` serves an indexed image from
  that set. Both aerial endpoints require an explicit base chart ID.

Image and DEM parsing happen on demand in bounded workers. Images are read from
the original chart allocation chains, without extracting a persistent photo library.
