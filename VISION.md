# Perspective and Vision format investigation

## Camera and relief

A single projected camera provides pan, zoom, rotation and tilt. It projects
labels, features, routes and the 3D terrain using the same view. The four ground
corners determine viewport requests. Geometry is clipped before perspective
division. The scale bar describes horizontal distance near the bottom of the view.

The 2D chart is also the fallback when the browser lacks WebGL 2 or the chart has
no supported DEM. In 3D, the browser loads a local Three.js module. Elevation
tiles follow a fixed geographic grid, with up to 12 tiles per view and 65 or 129
samples per side. Shared edges connect adjacent detail levels. A separate
high-resolution mask uses the ordered land and depth polygons to retain small
islands, even when DEM nodes miss them. Elevation tapers near the shoreline to
limit discrepancies. Heights and coastline data can still disagree.

The browser starts reading heights while the 3D engine loads. It prioritises
the centre and adds tiles over several frames. Overlapping terrain stays
visible during a pan. Each mesh can be reused while its elevation grid and
the ordered polygon types and coordinates within its mask margin are unchanged.
During camera movement the renderer limits the pixel count and pauses detailed
contours. Full resolution and inspection return once the camera settles.

Surface mode keeps the water level and uses depth shading. Seabed mode displaces
the bottom and shows contours interpolated from the elevation field. Ray picking
reports the underlying model value before vertical exaggeration. Chart soundings
are independent observations. Navigation marks are simplified and use neutral
colours. No unverified MAR field is interpreted as a depth or a building.

### Archipelago scenery

The optional surface style uses one 128 × 128 RGBA texture generated locally
on first use. Its channels store two wave slopes, canopy lighting and cloud
cover. The terrain shader samples it in geographic coordinates and approximates
reflections with the viewing direction and the existing padded coastline mask.
The sun, foliage and sky are illustrative. The surface stays level. At very high
zoom the lighting uses a wider slope estimate to reduce banding from heights
rounded to 0.1 m. The mesh positions and elevation samples remain unchanged.

A single instanced mesh draws up to 160 house symbols at charted building
points (point type `0x10304`) on land. Each uses the existing feature hit
test. Another instanced mesh shows decorative tree groups at close range.
The terrain sampler, measurement tools and route checks ignore both meshes.
The plain surface, aerial imagery and seabed use the original materials.

On devices with a coarse primary pointer, scenery limits the WebGL layer to
1.5 pixels per CSS pixel and about 1.2 megapixels. During gestures the limits
drop to 1 and 0.4 megapixels, and the renderer skips the more expensive
reflections. Labels, soundings, routes and live GPS use the separate chart
canvas. Scenery adds no animation timer and requires no external assets.
Once server indexing finishes, the page stops periodic build-status checks.

## Read-only inspection

`tools/inspect_vision.py` uses only the Python standard library:

```sh
python tools/inspect_vision.py charts/chart.img --scan-jpeg > cache/vision-inventory.json
```

The input is opened read-only. Output includes product titles, subfile identifiers,
section offsets and sizes, and aggregate structural checks. It is private chart
metadata: keep reports in an ignored cache directory, outside distributed images
and Git. No extracted images or coordinates are exported. This is a developer
tool, not a server endpoint or a chart-content capability declaration.

The inventory follows IMG allocation chains, including continuation records and
fragmentation. It validates embedded GMP headers and reports TRE/RGN/LBL/NET/NOD/
DEM/MAR/MET presence. LBL image index/storage lengths follow GPXSee's raster
reader. The optional physical JPEG scan validates marker structure through a
supported start-of-frame header, rather than counting arbitrary byte matches.
An empty result cannot rule out fragmented or differently encoded imagery.

An observed 92-byte MAR directory has seven referenced sections. The probe checks
their ranges, adjacency and record alignment. A separate hypothesis interprets
12-byte records in section 3 as an offset into section 2 plus two signed map
coordinates at 28-bit precision. It checks these against the associated TRE
coverage and the section-2 bounds/alignment, reporting counts rather than positions.
These structural checks do **not** establish depth values, bottom triangles,
image references or routing semantics. Other layouts require separate analysis.

MET section descriptors and product metadata can be inventoried independently of
MAR. Product branding alone does not verify which premium payloads are present.
Neither marine format is exposed as new rendering data in this version.

Further work on MAR should verify section semantics and units independently
before exposing those records to the renderer.

## References

- [Garmin IMG subfile format notes, 2019-11-16](https://ge0mlib.com/papers/File_Formats/rvrs/Garmin_IMG_Subfiles.pdf): GMP embedded header pointers and MET descriptors. Reverse-engineered reference, not a Garmin specification. Newer or undocumented fields remain unclassified.
- [GPXSee LBL reader](https://github.com/tumic0/GPXSee/blob/master/src/map/IMG/lblfile.cpp): raster index/storage descriptors and image references.
- [GPXSee RGN reader](https://github.com/tumic0/GPXSee/blob/master/src/map/IMG/rgnfile.cpp): raster image association with geographic bounds.

## Validation

```sh
node tests/run.cjs --unit
node tests/run.cjs --browser
python tests/test_vision.py
cargo fmt --check
cargo test --release --locked
```

Tests use synthetic data. Browser checks require Playwright and Edge, as documented
in README.md. Camera checks cover inversion, clipping through the camera plane,
wide and narrow viewports and separated line segments. Browser checks exercise
tilted feature inspection, fit, layer visibility, cursor zoom and anchored dragging.

## Embedded photographs and DEM

Inspect every file in a chart set: the contour companion can lack imagery while
the base IMG contains photography, raster image tiles and DEM. Product naming
and the companion role alone do not establish which content is available.

The photo reader uses type `0x1070d` extended photo points and their class image
references. Eight-byte LBL index rows hold explicit JPEG start/end offsets;
inter-image gaps contain other data. A fourth class byte distinguishes the
observed perspective-photo records. Labels and geographic positions come from
the chart's detailed point subdivisions. JPEG boundaries and all references are
checked. Thumbnails are read only from bounded JPEG EXIF segments.

DEM is separate from MAR. The DEM reader follows GMP DEM headers and level/block
tables, decodes the headerless JPEG-LS stream, handles constant and missing tiles,
clamps samples according to the level metadata and applies the feet/metres flag.
The original 49×49 request retains nearest-sample behaviour. Interpolated
requests use adjacent native samples, including across block boundaries, and
preserve gaps when a required value is missing. The block cache is bounded per
chart. Positive land elevations and negative bottom elevations are supported.

The route profile queries only cells touched by its samples, with up to 20
tiles and 640 positions. The profile breaks at missing or non-negative model
samples. A separate spatial index finds the nearest leg for each chart sounding
within 50 m. The profile keeps these as individual dots and exposes the lateral
offset. This cannot establish the shallowest depth along the route.

## Embedded aerial imagery

The optional raster reader associates class `0x10613` polygons with image
references in the LBL index. Raster use requires a matching image span,
plausible bounds and an associated footprint. Empty polygons are omitted.
Partial footprints are clipped to their chart polygons. The reader validates
bounded JPEG payloads before serving them. Harbour photos use a separate path.

The viewer decodes up to three independent images at a time, starting near
the centre. Where images overlap, the coarse imagery is drawn before finer
insets. The mosaic updates as images arrive, with intermediate updates at
least 150 ms apart and a final update on completion. It uses a projected
mosaic for the current view and aligns its texture to the 3D surface. Only the
chart supplies this imagery. Internal agreement between records does not
verify absolute registration, acquisition date or the sensor used.

The JPEG-LS implementation is adapted from GPXSee (`jls.cpp`, `jls.h`,
`demfile.cpp`); see THIRD_PARTY.md. Real-chart validation uses private extracted
compressed blocks and a separately compiled GPXSee C++ reference decoder. Those
blocks, images and results must remain outside Git.

## Restriction-point investigation

At the reported Stockholm-area 12-knot example, the G3 chart has an extended
point of type `0x10802` at the same highest-resolution coordinate as the Norden
chart's labelled 12-knot point. Four nearby Norden 5/7-knot labels also correspond
to G3 `0x10802` points within the chart's coordinate quantization. The G3 points
have no ordinary label reference; their class attributes have flag `0xa0` and a
two-byte value that differs by point. The value indexes a variable-length record
in the LBL information section at header offset `0xde`. An observed field uses
the RGN Huffman dictionary and stores its decoded byte length separately. The
12-, 7- and 5-knot points decode to the corresponding English speed texts.
The decoder handles this observed record shape and returns no label for unsupported
records. A speed marker indicates the chart text position only. No nearby G3
restriction polygon was returned in the detailed extraction around the example;
the area boundary remains unverified and requires further investigation.

A follow-up extraction at 24-bit detail covered the extent of an independently
published approximate 12-knot reference area around this location. The selected
G3 marine tile returned no `0x105xx` line or polygon in that rectangle. The
unidentified `0x10108` and `0x10614` polygons occur in small adjacent pieces
and overlap both reference-area and surrounding water; no single polygon
matches the reference area. The position text's observed information record
contains the compressed text field, but this does not establish that other,
undecoded sections cannot contain a boundary.

The independent comparison is the community-maintained
[Hastighetsbegr_SvenskaVatten](https://github.com/PeterBjork12/Hastighetsbegr_SvenskaVatten)
KML, whose author describes chart boundaries as approximate and marks the example
as applying to vessels over 12 metres. It is not part of the Garmin chart and
is not authoritative evidence of the chart's own geometry or current law. It
must not be substituted silently for a decoded Garmin area.

For cross-checking only: the county's 2018 consolidated regulation, item 91,
describes Fällströmmen's western and eastern limiting lines and specifies hull
length **and** breadth thresholds; a 2020 amendment changes the sign wording.
The community KML description abbreviates that condition and is not equivalent.
These documents and the KML establish a separate reference, not a Garmin polygon,
and subsequent legal changes have not been exhaustively checked.
Sources: https://www.lansstyrelsen.se/download/18.2887c5dd16488fe880d65fa4/1538494858083/01FS%202018%20048%20L%C3%A4nsstyrelsen%20i%20Stockholms%20l%C3%A4ns%20f%C3%B6reskrifter%20%2801FS%202001138%29%20om%20sj%C3%B6trafiken%20m.m.%2C%20utom%20vissa%20ankringsf%C3%B6rbud%2C%20inom%20Stockholms%20l%C3%A4n.pdf
and https://www.lansstyrelsen.se/stockholm/om-oss/om-lansstyrelsen-stockholm/lanets-forfattningssamling/forfattningar-2020/forfattningar-2020/2020-04-27-01fs-202010.html

A further raw extended-polygon attribute scan at 24-bit detail across the same
rectangle parsed 188 polygon records without structural errors. The sampled
`0x10108` and `0x10614` polygons respectively shared constant local attribute
patterns and did not contain the 12-knot point's information-record reference.
This weakens the hypothesis that these polygons directly identify that speed
restriction; it does not rule out an indirect link in an undecoded section.

The reported 12-knot `0x10802` point was separately inspected at chart detail
levels 21–24. Each observed point record has subtype `0x82`, no ordinary label
or local attributes, and a two-byte class reference. The three distinct
referenced information records all decode to exactly `Maximum speed, 12 kn`;
the observed record ends after that text field. No vessel-size condition was
found in those point records. This does not exclude related information stored
elsewhere in the IMG or a different Garmin interpretation.
