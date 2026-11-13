# Perspective and Vision format investigation

The viewer has a perspective camera over the existing chart plane. Its **3D view**
button toggles perspective and exposes a keyboard-accessible tilt control (0–60°).
North stays up. Soundings, labels, feature inspection, place search, layer toggles,
dragging and cursor-centred zoom share the camera. Viewport requests include all
four ground corners. Geometry is clipped before perspective division; the scale
bar describes horizontal distance near the bottom of the view. Fit/reset honours
the selected tilt. The mode is retained when changing charts or choosing places.

The viewer now supports geographically indexed overhead/perspective photographs and
terrain/seabed relief decoded from embedded DEM. Heights are converted from the DEM
unit flag to metres and missing values remain gaps. The adjustable height scale is
explicit. Individual building models and Garmin MarinerEye/FishEye rendering are not
reproduced. Chart depth-area colours remain unverified.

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

Further work should establish section semantics and units against independently
decoded chart features before adding bottom geometry. Image support needs an
actual decodable image together with its geographic or POI association.

## References

- [Garmin IMG subfile format notes, 2019-11-16](https://ge0mlib.com/papers/File_Formats/rvrs/Garmin_IMG_Subfiles.pdf): GMP embedded header pointers and MET descriptors. Reverse-engineered reference, not a Garmin specification. Newer or undocumented fields remain unclassified.
- [GPXSee LBL reader](https://github.com/tumic0/GPXSee/blob/master/src/map/IMG/lblfile.cpp): raster index/storage descriptors and image references.
- [GPXSee RGN reader](https://github.com/tumic0/GPXSee/blob/master/src/map/IMG/rgnfile.cpp): raster image association with geographic bounds.

## Validation

```sh
node tests/view.cjs
node tests/features.cjs
node tests/features-browser.cjs
node tests/search-browser.cjs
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
The renderer uses a bounded 49×49 grid and leaves missing data unfilled. DEM can
include positive land and negative bottom elevations. This does not classify
unverified MAR fields as depths or create building meshes.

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
