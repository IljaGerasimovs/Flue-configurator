# Flue configurator

A small rule-based configurator that picks a chimney (flue) system for a given appliance, explains why each option fits or does not, and produces a parts list with a price. It comes with a catalog data-quality check that catches the mistakes that would otherwise turn into wrong kits.

**Live demo:** https://iljagerasimovs.github.io/Flue-configurator/

![The configurator: the form, the systems that fit with the reasons, and the numbered drawing of the kit](docs/img/configurator.png)

Two other cases the drawing handles: a single-wall PP pipe lined into an existing brick chimney, and a twin-wall flue with two offsets.

![Two drawings: a PP condensing pipe inside a brick chimney, and a twin-wall flue with two offsets of two 45° elbows each](docs/img/drawing-cases.png)

![Two drawings of the sectional liner inside a brick chimney: connected straight from below, and from the side through a tee](docs/img/drawing-liner.png)

The catalog check tab, here with the optional test catalog: 13 errors and 3 warnings found in 477 rows.

![The catalog check with 16 planted defects: a table of findings and the list of the 16 checks](docs/img/catalog-check.png)

The page always starts on a clean, working catalog. If you are curious how the catalog check behaves, there is an optional test catalog with 16 planted defects on the *Catalog check* tab. It is off by default and only for that purpose; see [The catalog check](#the-catalog-check).

The brand ("Fluewise") and the products are fictional and generated. The technical rules follow public standards and manufacturer documents where I found a source, and are marked as assumptions where I did not. See [Where the values come from](#where-the-values-come-from) and the [Disclaimer](#disclaimer).

## Why I built it

A shorter write-up is in [CASE_STUDY.md](CASE_STUDY.md).

On an e-commerce site I worked on, a three-question quiz helped visitors choose a chimney system. It worked as a lead form: five answers for the first question, then up to two more, ending on one of seven pre-written recommendation cards and a contact form. Nothing in it touched the product catalog, so it could not say which exact parts a customer needed, and it could not say why one system was wrong.

This project asks the same question, *which flue system fits?*, as a data problem:

- the **catalog** is structured data (systems, diameters, parts, prices, EANs),
- the **rules** are separate from the interface and each one can explain itself,
- the **result** is a bill of materials, not a brochure page,
- and a **validator** checks the data before it is trusted.

## What it does

1. You describe the job: appliance, outlet diameter, a new flue or a liner in an existing chimney, inside or on the facade, height in metres, sideways offsets, and what matters most. The flue diameter is picked automatically (the smallest size that suits the outlet) or chosen from the sizes offered, and for a liner in an existing chimney you give the shape of its channel (rectangular or square, or round) and its size. Two optional sections, the roof and the wall with the floors, choose the right flashing and wall brackets and run the Latvian roof-height rule. Every question has a short explanation, so it also works for someone who has never seen a chimney. A glossary and a decoder for the product code (what `T600 N1 D V3 L50050 G75` means) are on the page.
2. Nineteen rules run against every system. Fifteen of them accept or reject: a system that passes all of those is a match, and a system that fails shows the rules that stopped it, in plain words. Four rules only warn (the distance to combustibles compared with the Latvian reference, the wall gap you entered, the minimum flue size for solid fuel, and the height above the roof), so a match can carry a "check before you rely on this" note.
3. For each match, the engine builds a parts list from the catalog:
   - **Basic set:** adapter, pipes, elbows (two for each offset), wall brackets (chosen by the gap to the wall), roof flashing (chosen by roof pitch, not for a liner) and rain cap.
   - **By system:** for a liner, a top clamp and plate set (it hangs from it) and a lower support bracket when it is taller than 15 m or stands on a tee (both are rules of this demo model). With the parts at the foot described below, every liner kit ends up with that bracket.
   - **Back or side outlet:** a tee takes the place of the appliance adapter. The flue height is measured from the axis of its side branch, so only the part of the tee above that axis counts; the axis is taken to be half way up the tee (an assumption of this demo, and the same for the built-in tee of the ceramic base element, which is as tall as the other tees so that an inlet as wide as the flue fits into it). Under it goes a cleaning section with a door and a drain at its lowest point, closed with a plug supplied with it (a condensing appliance drains through a siphon instead). The section adds no height because it is below the connection. It is the cleaning access whatever the fuel, because a flue that turns through a tee is not a short straight one. The section is a part of its own, so that its door can be turned to face the room instead of the wall. The horizontal pipe from the appliance to the tee is 500 mm if not given and at most 2000 mm. For the two insulated systems it rises towards the flue by 20 mm per metre: the tee stands that much higher than the appliance outlet, the rise is part of the flue height, and the parts list and the drawing take it from the same plan. The maker's manual for insulated chimneys gives the figure without saying which end is higher; the direction is taken from its manual for single-wall chimneys, where the tee connection must not be lower than the appliance connection, so it is an assumption for the insulated systems. The manuals do not cover the polypropylene system, whose pipe is planned level with a note to follow the appliance's instructions.
   - **Floors and roof:** inside, a rain collar, a rafter and joist support at each ceiling and one at the roof, and a square plate at each ceiling; on the facade, one plate at the wall. Wall brackets stay below the roof covering when a roof is entered. A rigid roof brace kit when more than 1500 mm of a twin-wall or polypropylene flue stands free above a roof you entered (without a roof, a note says it may be needed). A single-wall pipe fitted in an existing masonry chimney gets none of these fixings, because the masonry carries it and passes the floors and the roof; a liner has its own set (lower support, top clamp and plate) and no roof flashing, because the existing chimney has its own roof passage.
   - **On the facade:** the appliance is indoors and the flue outside, so every facade kit goes through the wall into the tee, whichever side the outlet is on. A top outlet first turns towards the wall with two 45° elbows (counted as 300 mm of the height, an assumption). The elbows also take 300 mm of the horizontal section: the manuals limit it to 2000 mm and do not say whether elbows count, so they are counted, which leaves 1700 mm of straight pipe. The horizontal pipe is never shorter than the wall (300 mm, assumed) plus the gap to the flue. The wall sleeve itself is not in the catalog.
   - **Top outlet, inside:** two parts stand in line above the appliance adapter, and both count in the flue height. The lower one is a condensate collector: a short piece with a gutter round an open bore and a side outlet, so that liquid running down the walls does not reach the appliance. A closed cup cannot go there, because the flue gas comes up through this point. It does not hold soot. On a condensing appliance its outlet drains through a siphon, otherwise it stays closed with a plug. Above it is an inspection tee with a door. The collector is an assumption of this demo, and its height (150 mm), price, weight and class are invented. The ceramic chimney needs neither part and has no appliance adapter: it stands on its own foundation, so every appliance joins its base element from the side (a top outlet through a connecting pipe and a bend, which are not in the catalog), and the base element has a door and a drain closed with a plug. Every system measures the height from the appliance outlet, so for a top outlet the form asks how far above it the side inlet of the block stands (500 mm if not given, from 200 to 2000 mm, and never so much that less than 500 mm of the height is left for the chimney). That rise is part of the height.
   - **Cleaning access:** point 53 of the Latvian norm names no fuel and lets a straight flue of up to 7 m do without a door. This project puts the door in every top-outlet kit anyway, so that the flue can be cleaned from the room, and the note on the part says which case applies. Where the foot already has a door (the cleaning section under the tee, or the ceramic base element), only offsets add an inspection tee. With offsets every kit has one above the first offset, besides the door at the foot. The inspection tee has a height of its own and takes the place of pipe, so the pipes are picked for what is left. A note repeats the 200 mm that point 54.3 asks around a hatch, for appliances up to 120 kW in all; the power is not asked and the distance is not calculated.
   - **What is left to the site:** the notes of a kit say what the catalog does not have or cannot know: a transition at the appliance when its outlet is narrower than the flue, a soot door in the brickwork where a cleaning door or a drain is inside a masonry chimney, a siphon on a condensate drain, a look into the appliance manual to see whether soot may fall towards it, and about 600 mm from the floor to the axis of the appliance outlet so that the cleaning section and drain fit below a tee (this project's own estimate; the outlet height is not asked). In the condensing mode a note says that the tightness of the bottom parts is assumed, not declared.
4. Matches are ranked by your priority (lowest price, longest life, looks). The first one is drawn next to the form as a numbered section drawing in the style of a manufacturer's installation scheme: floor, wall, the floors the flue passes, the roof at the pitch you entered, brackets, flashing, cap and the base fittings, with a legend that says what each numbered part is and how many are needed. An offset is drawn where the installation plan has it, as two 45° elbows with a diagonal pipe between them, and an appliance with a back or side outlet stands beside the flue, joined to the tee by a pipe drawn at the length of the run. Small parts are drawn larger than their real size, and the drawing says so. Cleaning doors are drawn facing the viewer, and what is done on site (an opening in the brickwork, the drain hose and siphon) is dashed.
5. You can download the parts list as CSV, or the whole request as JSON.
6. The page is in English and Russian (switch at the top; the choice is remembered). A button resets every answer to the starting values.

## 3D view

The page offers a 3D view under **Show 3D** for an insulated chimney indoors or on the facade (the twin-wall 316 system, 80 to 250 mm), for a new single-wall polypropylene chimney inside a house (PP Condens), and for a polypropylene or stainless liner let down an old masonry chimney, each straight or with one or two offsets, on a top or a back outlet. Where the flue is wider than the outlet, a green band marks the place of the transition, which the catalog does not have. It draws the parts of the same installation plan as the parts list and the section drawing: one object for each piece, a roof brace included, and a click on a part names it with its line and SKU. The camera can be turned, moved and zoomed with the mouse, fingers, keys or buttons, turned to a side with the orientation cube, and the view can go full screen. A part chosen in the picture, in the list under it or in the parts list of the card is lit in all of them; the camera can come close to it or show it alone. Layers (chimney, fixings and covers, appliance, wall or brickwork, floors, roof, space for cleaning) can be switched off; which layer a part belongs to is written in `data/geometry.json` with its shape. The bottom unit can be shown in plan, and the space left in front of the cleaning door is marked.

**Section** cuts the model with a plane that can be moved: front to back, from the side, or level. The cut shows the surfaces inside, not filled cut faces.

**Dimensions** draws the heights, the distances between supports, the length of each section in place, the diameters and the offsets. They are worked out from where the parts of the installation plan stand (`src/geometry.js`), so a new part brings its own, and `"support": true` in `data/geometry.json` puts a part into the chain of supports. Each figure says where it comes from: ✎ entered by the user, ∑ calculated from other values of the model, including project assumptions, ≈ an explicit assumption of this demo; a figure that is not known is listed as such. A distance too short to tell apart at the current zoom, or one with no room for its label, is left unlabelled and counted under the picture, and all of them are in a list.

`data/geometry.json`, `data/environment.json` and `src/geometry.js` hold the shapes and the origin of every figure, and `docs/view3d.js` turns them into a scene. None of the sizes is a manufacturer's. With a top outlet the flue stands on the appliance adapter, with a condensate collector and a capped inspection tee above it. An open fireplace has its outlet on top only; neither the fireplace nor its smoke hood is modelled, a plain box stands in for them, and the flue starts at an assumed height above the floor. Where one number would not fit every diameter, the size follows the casing: the cleaning door is narrower on a thin flue, and the plate under the flue and the roof flashing grow with a wide one. The joint with the side branch of the tee is drawn conditionally: the branch is drawn as part of the horizontal pipe, so the tee on its own shows an opening and no stub. Not modelled: the ceramic system and the black twin-wall system, where the liquid goes past the drain spout (no vessel or hose, and no check that one fits), how the cleaning door opens, and how a bracket or the brace is fixed to the roof.

**On the facade** the appliance and the floor are indoors and the chimney is outdoors: the pipe goes through an opening in the wall into the tee, a top outlet turns towards the wall with two 45° elbows drawn as smooth bends (their real radius and shape are not known), the wall plate covers the opening, the console and the brackets are fixed to the outer face, the cleaning door looks away from the wall, and a roof brace goes back to the top of the wall. The wall is 300 mm thick by assumption, and the clearance in its opening is an assumption of the demo system: it does not confirm that the passage meets a manufacturer's requirements or building rules. The sleeve in the opening is not in the catalog and is not drawn, the ground is not drawn because its level is not asked, and the roof edge is schematic, without the overhang of the eaves.

**PP Condens** is drawn white with one wall, in the same room, floors and roof as the insulated chimney; its wall thickness is derived from the assumed outer diameter, and the shape of its sockets is not known.

**Inside an old masonry chimney** (a PP pipe or a stainless liner) the brickwork is drawn see-through round the pipe. Its channel has the size you entered, is taken as centred on the pipe and follows the offsets as the section drawing does; the brickwork is 120 mm thick by assumption. It starts at the floor where a cleaning section hangs below the tee, and at the outlet otherwise. Frames on its front face mark where an opening with a soot door is needed, which is site work. The lower support and the top plate of a liner are drawn schematically, with no figure of a real product. The connecting pipe of a liner is not in the catalog, so it is drawn see-through and is not a part. Where the run from a back outlet is so short that the appliance would stand inside the brickwork, there is no 3D view and the page says why.

**With offsets** each part stands on its own line: the flue moves away from the wall through a 45° elbow, a slanted length and a second elbow, and after two offsets comes back to where it started. The brackets beyond an offset have longer arms, the openings in the floors and the roof follow the flue, and the door above the first offset has its own marked space. The shift is what the catalog pipes give, not the exact figure asked for.

![The 3D view: the whole chimney, its foot with the space for cleaning, the cut through the tee, and the view from above](docs/img/view3d-views.png)

![A wall bracket chosen: its line is marked in the parts list of the card and in the list under the 3D picture, the three brackets are tinted in the picture, and the roof layer is switched off](docs/img/view3d.png)

![The 3D view from the front with dimensions: the whole height, the distances between supports and the length of each section, each marked as calculated or assumed](docs/img/view3d-dimensions.png)

The view uses [three.js](https://threejs.org) 0.149.0 (MIT licence), kept in `docs/vendor/` with its licence file and loaded only when the view is opened, so the page still works straight from the file system.

## How it works

```
data/systems.json   what each system can do (fuels, temperature, diameters, limits)
data/rules.json     appliances, thresholds and the text of every rule
data/catalog.json   473 generated parts with SKU, EAN-13, price, weight
data/i18n/          interface texts and translations (en.json, ru.json)
        │
        ▼
src/engine.js       rules → matching systems → parts list → ranking
src/validate.js     16 checks over the catalog
src/localize.js     applies a translation to the rule and system texts
src/geometry.js     the installation plan as shapes and positions (3D view)
        │
        ▼
docs/               the web page (plain HTML, CSS and JS, no framework; three.js for 3D)
```

**Installation plan.** For every kit the engine also says where each part of the list stands: the pieces the flue gas passes through, from the appliance outlet to the cap (including the horizontal pipe and the bend towards a facade), each bracket, plate and support, and the floors, the roof and the wall. The drawing takes every place from this plan and has no geometry of its own. `test/layout.test.js` checks the plan over a wide range of requests: no gap in the gas path, nothing in the list left unplaced, no bracket on the cleaning door, the tee, an offset or inside a floor, every bracket made for the distance the flue has from the wall, offsets at 45° between the floors and under the roof, and no pipe joint inside a floor, roof or wall passage unless the kit says so. `test/drawing.test.js` runs the page script and checks that the drawing shows every part of the plan once and moves when the plan does. The floor heights are not asked, so they are assumed to be evenly spaced below the roof.

**Offsets: what is assumed.** The catalog states no size for an elbow, so this demo assumes that a 45° elbow takes 212 mm along the pipe it is joined to and moves the flue 88 mm sideways; two of them make a 90° bend of 300 × 300 mm. These are not a manufacturer's dimensions. An offset is an elbow, a slanted length made of catalog pipes (pipes are not cut) and a second elbow, so it rises by 424 mm plus the height of the slanted length, and shifts by 176 mm plus the same. The shift asked for (200 to 600 mm, 300 by default) is therefore met only as closely as the pipe lengths allow, and the kit says what it got. The first offset moves the flue away from the wall behind it, a second one brings it back. With one offset the flue above stays further out, and its brackets are chosen for that larger gap. An offset stands wholly between the floor passages and below the roof covering (under the eaves on a facade), and a request for which no such place exists is refused.

The engine and the validator are plain JavaScript with no dependencies. They run in Node and in the browser, so the tests and the page use the same code.

### The rules

| Rule | Checks |
|---|---|
| R01 | The system is approved for the job (new build, or lining an existing chimney) |
| R02 | It can be installed in the chosen place (inside or on the facade) |
| R03 | It is rated for the fuel |
| R04 | Condensing boilers: wet-class flue that can take acid condensate |
| R05 | Fan-assisted condensing boilers: positive-pressure class (P1 or H1) |
| R06 | Temperature class covers what the appliance needs (T400 for solid fuel, T250 for non-condensing gas and oil, T120 for condensing boilers) |
| R07 | Soot-fire resistance (class G), required for wood stoves and open fires |
| R08 | A diameter exists that is not narrower than the outlet or the legal minimum for the appliance, and at most 30 mm wider than the outlet. Without a choice the smallest is used; with a choice, that size or nothing |
| R09 | For a liner in an existing chimney: pipe plus casing plus clearance fits the narrowest side of the existing channel (rectangular, square or round) |
| R10 | The system supports the requested offsets (at most two; one offset is two 45° elbows; none for the ceramic block chimney), and there is height for them below the roof: 3 m for one, 4.5 m for two. R12 also refuses a kit whose offsets find no place between the floors and under the roof |
| R11 | The system is rated for the requested height |
| R12 | The catalog actually contains every part needed for this diameter, and the horizontal run can be made from the pipe lengths |
| R13 | For information only: compares the distance this demo takes for the system (not a maker's declaration) with the Latvian reference for this kind of element: 100 mm for a chimney system, 300 mm for a connecting flue pipe (LBN 231-15, point 54). The wall gap you enter is not used (R19 does that), and the rule does not check that an installation complies. A liner takes its distance from the host chimney, so the rule skips it |
| R14 | Warning only: a solid-fuel flue narrower than the Latvian Ø150 mm minimum (point 40), which happens with pellet stoves |
| R19 | Warning only: the wall gap is smaller than the distance to combustible material taken for the system, and the wall is combustible or not stated. For a wall given as non-combustible the page says the distance was not applied, which is not a statement that the arrangement is safe |
| R17 | Inside, for a new flue with a given number of floors: each floor takes at least 2 m of height below the roof (a design choice) |
| R18 | Optional roof input: inside, the flue must end above the roof covering, and it may stand at most 3 m above it, or more where the ridge rule needs it (the limit of 3 m is a design choice) |
| R15 | The parts needed reach no higher than the system's maximum, because a kit can be taller than the request: up to 200 mm, or, where the pipes of a system cannot make that, by less than its shortest pipe (the ceramic chimney comes in 250 and 500 mm, so 5300 mm gives 5520 mm). The page shows the height reached |
| R16 | Optional roof input. The top of the flue is at least as high as the Latvian minimum for the roof: 0.5 m above the ridge within 1.5 m of it, level with the ridge from 1.5 to 3 m, no lower than a 10° line beyond 3 m (point 61), and always 0.5 m above the roof covering, flat roofs included (point 62). A warning, not a ruling out |

Besides the rules, a solid-fuel flue lower than 5 m gets a message about point 63 of the Latvian norm (total height from the ash-pit grate to the outlet). This matters for pellet stoves, whose own minimum is lower. The point measures from the grate and the form from the appliance outlet, so the message asks for a check with the stove maker and the fire service and does not reject anything.

Every rule, appliance and parameter has one of four statuses: **sourced** (the value is in a public document), **interpreted** (a source exists but the value rests on how I read it), **assumption** (my estimate), or **design choice** (a modelling decision). They are listed in `RULES_REVIEW.md`.

The roof section of the form is optional and closed by default. If it is left empty, every result carries a notice that states the ridge rule (points 61 and 62) without checking it. If the roof type and three measurements are given (distance to the ridge, height of the ridge, height of the covering at the flue, all measured up from the appliance outlet), the notice is replaced by rule R16, which compares the finished height of the kit with the minimum. The edges of the three bands are tested on the numbers of the regulation, and the 10,000 generated requests carry random roofs, some of them impossible ones, which are left out with a message.

**The liner has two modes.** The liner is rigid: single-wall stainless sections that fit into one another. It is declared twice: for hot flue gas with natural draught (`T600 N1 W V2 L50040 G`, soot-fire resistant) and for condensing appliances with positive pressure up to 200 Pa (`T200 P1 W V2 L50040 O`, no soot-fire class). No single mode does both. The configurator models them as two systems that share one set of catalog parts, so a wood stove can only get the first and a condensing boiler only the second.

The thresholds and the wording of each rule are in `data/rules.json`, so someone who knows the products can change them without touching code. The checks themselves are in `src/engine.js`.

### Building the parts list

Pipes cannot be cut, so the engine picks pieces of 1000, 500 and 250 mm (and 1250 mm for the two twin-wall systems) so the run is at least as tall as requested. Each joint overlaps, so a 1000 mm pipe adds 950 mm of height. Among the combinations that stay within 200 mm of the target, it takes the one with the fewest pieces. If the result is taller than requested, the card says by how much.

Supports follow two limits taken from manufacturer manuals: at most 2 m between supports, and at most 1.5 m of flue standing free above the last support. Two manuals disagree on the spacing: Schiedel allows 3 m with standard wall bands, and a Latvian manufacturer states 2.0 m for its own system, from its test reports. Spacing is a tested property of each product, so the model takes the smaller number. The engine spaces the wall brackets evenly under those limits, and the drawing shows them where they go. Flashing follows from the system's data and the chosen place, the condensate collector from the connection and the system.

### The catalog check

The configurator trusts the catalog, so the catalog gets checked. The validator runs 16 checks: required fields, duplicate SKUs and EANs, EAN-13 check digits, prices and weights (a real number above zero, text does not count), unknown systems, diameters a system does not offer, temperature ratings that disagree with the system, missing parts for a diameter, implausible lengths, two rows that describe the same part (under different SKUs, or with no SKU at all; a repeated SKU is its own check) (the engine takes the first it finds, so the order of the rows would set the price), pipe and diameter price order, and stray whitespace. Two checks are for parts that come in variants: each variant row needs a usable range (E11), and the ranges of one part must cover the whole measurement with no gap and no overlap (E12). A flashing is made for a roof pitch from 0 to 50 degrees in four steps, and a wall bracket for a gap to the wall from 50 to 800 mm in five. If the 5 to 20 degree flashing is missing for one diameter, E12 says so, even though the system has other flashings. A range inside an earlier one is an overlap and nothing more: 5 to 45 followed by 10 to 20 does not invent a gap between 20 and 45.

The two validators take the same input: text, a number or null, and a missing field counts as null. A number written as text ("1000", "600") is not a number in either. Values SQLite cannot hold (NaN, infinity, true, a list, an object) are refused by the SQL loader with a message that names the row and the field; the JavaScript validator reports them as wrong types.

`data/catalog.dirty.json` is the clean catalog with 16 defects injected, one per check. It is a test fixture. The tests use it to prove that every check finds what it should, and the Catalog check tab offers it as an optional demo, for anyone who wants to see the check at work. Nobody has to: the configurator uses the clean catalog unless you switch. For a wood stove with a 150 mm outlet and a 6000 mm flue:

- With the clean catalog, two systems fit: the insulated twin-wall at €817.30 and the ceramic block at €1,207.00.
- With the defective catalog, the ceramic system disappears (a rain cap is missing for Ø160 mm, so rule R12 rejects it) and the twin-wall drops to €747.70, because a wall bracket was entered at price 0.

- In both cases the twin-wall system carries an amber "check before you rely on this" note. That is on purpose: the demo takes 75 mm for this system (an interpreted value, not a maker's declaration), the Latvian reference is 100 mm for a chimney system (rule R13), and a warning does not remove a system. This comparison does not use the wall gap entered in the form and does not decide whether an installation complies.

The second one is the dangerous kind: nothing breaks, the quote is just wrong. That is why the check exists.

```
npm run validate         # clean catalog, exit code 0
npm run validate:dirty   # 13 errors and 3 warnings, exit code 1 (usable in CI)
```

### The database

`db/schema.sql` and `db/checks.sql` hold the same catalog check in SQL, for SQLite.

- The product model (systems, fuels, diameters, pipe lengths, places) is a set of normal tables, with keys and constraints.
- The catalog goes into `part_staging` exactly as delivered. That table has no types and no constraints on purpose: a constraint would refuse a bad row at load time, and then no check could report it. The checks are queries.
- Each of the 16 checks is a view. `v_finding` puts them together, with a template key and the values as JSON, the same keys the JavaScript validator uses.
- `v_clean_catalog` is the view the configurator should read. It leaves out every row that an error points at, and holds back a whole system and diameter when the surviving rows no longer fill every part it needs. A wrong bracket price therefore cannot leave a kit without brackets. Warnings do not remove a row.
- A variant that fails a check holds the whole set back too, since some roof pitch or wall gap would be left without a part. The ranges live in `variant_axis`, filled from `data/systems.json`.
- `v_required_part` says which part types a system needs, and where: a flashing only inside and not for a liner (the existing chimney has its own roof passage), wall brackets for the places where the system uses them. It is derived from the product model, so there is no second list to keep in step.

The tests check that SQL and JavaScript give the same findings (code, severity, SKU, template and values) on the clean and on the defective catalog. A seeded test also writes defective values of every kind (a number as text, blank, zero, out of range) into about a hundred and fifty fields and requires the two to agree each time; a number written as text counts as no number in both. They also plant single defects with one `UPDATE` or `DELETE` on a fresh database and check that exactly the right check fires. This is where the defects live now; the page offers the defective catalog only as an optional demo.

## Run it

You need Node 18 or newer for the page, the engine and the tests. The SQL part uses `node:sqlite` and needs Node 22.13 or newer. Without it, the SQL tests are skipped and everything else still runs. There are no packages to install (the one library, three.js for the 3D view, is in the repository).

```
npm run all     # regenerate the catalog, check the files, run the tests, rebuild docs/
```

`.github/workflows/ci.yml` runs the same steps on every push, and fails if a generated file differs from the committed one, which shows that the build is reproducible.

Then open `docs/index.html` in a browser. It works straight from the file system. The same folder is what GitHub Pages serves (main branch, `/docs`).

Individual steps:

```
npm run generate   # data/catalog.json and data/catalog.dirty.json
npm test           # all tests (node:test); the SQL tests need Node 22.13+
npm run db         # build dist/flue.sqlite from data/ and run the 16 checks in SQL
npm run db:export  # also write the rows of the clean view to dist/catalog.from-sql.json
npm run check      # fails on invisible characters and lookalike letters pasted into the files
npm run build      # docs/data.js and the copies of src/*.js in docs/
```

`docs/data.js`, `docs/engine.js`, `docs/validate.js`, `docs/localize.js` and `docs/geometry.js` are generated. Edit the sources in `data/` and `src/`.

### Tests on generated inputs

Besides the tests with a fixed answer, `test/property.test.js` generates 10,000 random requests (the seed is fixed, so a failure can be repeated) and checks what must be true for every kit: each system is either offered or ruled out, exactly once; the parts reach at least the requested height and no more than the system allows; line totals and the kit total add up; quantities are whole numbers; brackets stand where the support plan says and are not further apart than allowed; no text has an unfilled placeholder. A second test compares the pipe selection (`pickPipes`) with trying every combination of pieces on 400 small cases, which shows that the dynamic programming really finds the fewest pieces. A deliberately broken selection rule makes that test fail.

### Languages

The base data is English. A translation is an overlay (`data/i18n/ru.json`) keyed by id, so it can only change texts, never a decision. Tests check that the Russian engine gives the same result as the English one for every combination in a grid of inputs, that every English text has a Russian counterpart, and that Russian texts use no placeholder the English text does not have. Brand names stay as they are. To add a language, copy `ru.json`, translate it, and list the code in `docs/app.js`.

## Where the values come from

Designations such as `T600 N1 D V3 L50050 G75` follow the EN 1856-1 pattern: temperature class, pressure class (N negative, P and H positive), dry or wet (D, W), corrosion class (V1 to V3), material and thickness (L50050 is 316L, 0.50 mm), and soot-fire resistance with the clearance to combustibles in mm (G resistant, O not). Real declarations write the corrosion class as `Vm`, meaning "by material type and thickness", and the liner code has two parts: `L20` is 1.4301 (304), `L50` is 1.4404 (316L), followed by a thickness range such as `050-60`. The designation of the plastic system, `T120 H1 W2 O20`, follows EN 14471 (plastic flues, condensate classes W1 to W3), not EN 1856-1, which only knows W and D. The products are fictional, but every part of each designation has a real counterpart in the documents below.

**Latvian rules (LBN 231-15, text in force from 4 July 2026, [likumi.lv](https://likumi.lv/ta/id/274815-noteikumi-par-latvijas-buvnormativu-lbn-231-15-dzivojamo-un-publisko-eku-apkure-un-ventilacija-))**
- Height of the flue top over the roof ridge: within 1.5 m of the ridge, 0.5 m above it; from 1.5 to 3 m, no lower than the ridge; beyond 3 m, no lower than a line sloping down from the ridge at 10° (point 61). Always at least 0.5 m above the roof covering (point 62). Total height from the ash-pit grate at least 5 m (point 63).
- Distance to combustible structures for appliances up to 120 kW, from the outer surface: 100 mm from brick and metal chimneys, 300 mm from flue pipes, 200 mm from cleaning hatches and other elements (point 54).
- Fireplace flue at least 300 cm², or 175 cm² when the opening is at most 250 cm² (point 45). The configurator does not apply that exception: its smallest fireplace flue is Ø200 mm. Cleaning hatches no smaller than the flue are required except in short straight chimneys up to 7 m (point 53); a chimney cleaned from the top needs safe access from the roof (point 54).
- Flue cross-section for solid-fuel stoves: at least 175 cm² and Ø150 mm. For gas and liquid-fuel appliances: at least 50 cm² and Ø80 mm. Cabinet Regulation No. 310 of 16 June 2015, building standard LBN 231-15, section 40, as quoted in an [LV portāls e-consultation](https://lvportals.lv/e-konsultacijas/19291-vai-likums-nosaka-kadiem-jabut-dzivojamas-ekas-skursteniem-2020). That article is informative, not binding.

**Appliance requirements**
- Solid fuel: class T400 N2 D3 G; flue at least 4.5 m high; changes of direction at most four, each at most 45°, a 90° bend counts as two; flue Ø200 mm for open fires up to 500 × 550 mm, Ø125 to 150 mm for stoves. [UK Approved Document J](https://assets.publishing.service.gov.uk/media/6336e58be90e0772dc9651a2/ADJ_2022.pdf) (1.27, 1.29, 1.48, 1.49, 2.8, Table 2).
- Non-condensing gas and oil: class T250, dry. Condensing boilers: flue gas about 32 to 95 °C at rated load, wet operation, plastic accepted where the boiler maker allows it. [Trade Calculator](https://tradecalculator.co.uk/reference/boiler-flue-temperature-ranges/), summarising Approved Document J and manufacturer data.
- Minimum height of 4.5 m also quoted by [Glowing Embers](https://www.glowing-embers.co.uk/blog/flue-heights/) and [Homebuilding](https://www.homebuilding.co.uk/advice/building-regulations-chimneys-stoves-and-fireplaces).

**Materials and classes**
- Inner liner 316, 316L or 316 Ti, outer wall 304 in double-wall systems. [IMOA](https://www.imoa.info/molybdenum-uses/molybdenum-grade-stainless-steels/architecture/ductwork-flue-systems.php)
- Solid fuel needs G, T400 is accepted, and G(50) is typical for multi-fuel systems. [Heating & Ventilating](https://www.heatingandventilating.net/chimney-and-flues-system-chimneys-keeping-in-tune-with-euro-standards)

**Manufacturer documents used as models**
- Twin-wall system: supports at most 2 m apart (Schiedel allows 3 m with standard wall bands and 4 m with structural bands; a Latvian manufacturer's manual states 2.0 m; the model takes 2 m), at most 1.5 m free above the last support (3 m with extended or locking bands), at most four changes of direction of 45°, internal diameters 80 to 300 mm. Clearance to combustibles is modelled at 75 mm: the Latvian manual lists `G75` for its system with 25 mm of insulation in the classification table but `G50` in the declaration footer, so 75 mm is the safer of the two and is marked as interpreted. Schiedel ICS installation manuals: [UK](https://schiedel.com/downloads/en-GB/Installation%20%26%20assembly%20instructions/ICS-instructions-UK.pdf), [Latvian](https://schiedel.com/downloads/lv-LV/Uzst%C4%81d%C4%ABanas%20%26%20mont%C4%81as%20instrukcijas/lat-montazas-instrukcija-ics-2021.pdf) and the [ICS 5000](https://www.schiedel.com/downloads/en/Installation%20%26%20assembly%20instructions/ics-5000-instructions-07-09-21.pdf) manual. The fictional system is modelled with 24 mm of insulation between two 0.5 mm walls, so that the outer diameter is the flue plus 50 mm.
- Cleaning and drainage at the base: the [Schiedel ICS installation instructions](https://schiedel.com/downloads/en-GB/Installation%20%26%20assembly%20instructions/ICS-instructions-UK.pdf) describe a drain section at the base, a drain for condensing systems, and an inspection pipe, elbow or tee with a cap as an access point unless cleaning can be done through the appliance. A separate section under the tee, with its door and drain, is this model's simplification, and so is the in-line collector of a top outlet.
- Sectional liner: single-wall 316L in rigid sections with socket joints. Two modes (see above), `T600 N1 W V2 L50040 G` and `T200 P1 W V2 L50040 O` declared for one product family in the [Dinak declaration of performance](https://dinak.com/default/asset/1536/download). `L50040` is a 0.4 mm wall, which that declaration gives for 316L from Ø80 to 300 mm; the catalog weights follow it. The liner is held at the top of the chimney, and a tee at the bottom stands on a solid base ([Selkirk rigid liner instructions](https://www.selkirkcorp.com/literature/Rigid_Stainless_Steel_Liner_Instructions_-_SRL.pdf)). Using the catalog's lower support bracket as that base is a rule of this model, not of the source. Nominal sizes 80, 100, 125, 155, 180 and 200 mm. An earlier version of this model treated the liner as flexible. Three limits come from that version's source, the [Schiedel flexible liner manual](https://www.schiedel.com/downloads/en-GB/Installation%20%26%20assembly%20instructions/flex-instructions-UK.pdf), and are kept here as assumptions for rigid sections: the top clamp carries up to 20 m, a lower support bracket is added above 15 m or with a tee at the base, and there are at most four changes of direction of 45°. The 20 m is not a figure for rigid liners: the Selkirk instructions above allow 18 m for their product.
- Ceramic system: `T600 N1 G`, all fuels, diameters 160, 180 and 200 mm, clearance 40 mm from the outside of the masonry, at least 100 mm of cladding, own foundation, at most two offsets (this model does not build an offset in the block chimney). The [Schiedel ceramic brochure](https://www.schiedel.com/downloads/en-GB/Flyers%20%26%20brochures/ceramic-UK.pdf) also lists a base stone with a drain and a soot door, and shows a free-standing stove joined through a tee liner by a connecting flue pipe.
- Polypropylene: class T120 and `T120 H1 W2 O20`, condensing gas boilers and oil boilers with at most 0.2% sulphur, sizes 60, 80, 100 and 125 mm, up to 5000 Pa, supports at most 2 m apart, at most 1.5 m free above the roof, offsets up to 45°, 20 mm clearance to combustibles (the O20 of its designation), for use inside the building only: it is single-wall and white, and the catalog has no black UV-stabilised parts for the facade. [Regulus](https://www.regulus.cz/en/pp-flue-pipes-for-condensing-boilers), [Jeremias](https://jeremias.de/fileadmin/user_upload/en_data/downloads/systemsteckbriefe/Jeremias_ENG_Shortsystemoverviews_EW-PPS.pdf), [Centrotherm InnoFlue guide](https://res.cloudinary.com/dzhpkjoqj/_MISCVENDORS/Centrotherm_InnoFlue_Installation_Guide).

**Manufacturer installation manuals, Latvia (2023).** Two manuals from a Latvian chimney maker, one for an insulated twin-wall system (EN 1856-1) and one for a single-wall system and liners (EN 1856-2), with the maker's flue and part diagrams. They repeat the Latvian rules above (ridge height, 5 m, cleaning hatch no smaller than the flue and not needed in straight flues up to 7 m) and add manufacturer values: bracket spacing at most 2.0 m from the maker's test reports, at most 1500 mm of flue free above the roof (above that a rigid roof brace kit), 100 mm of insulation in openings through floors and roofs, clearance 100 mm for the insulated T450 and T600 systems, clearance 500 mm for the single-wall T600 system, cleaning at least twice a year (stricter than the yearly minimum of the Latvian fire rules), spacer rings every 3 m in a liner, horizontal runs at most 2000 mm with a slope of at least 20 mm per metre. Their product families split the two modes between lines: one line is certified in a wet, positive-pressure mode (`T200 P1 W O`), another in a dry, natural-draught, soot-fire mode (`T450` or `T600 N1 D G`), and no single line covers both (the liner in this project follows the Dinak declaration, where one family covers both). These are installation instructions, not the declaration of performance, so a real configurator should cite the declaration itself. I do not name the maker here: the values are public facts, and this project uses a fictional brand.

**Assumptions** (flagged in `RULES_REVIEW.md`): everything about pellet stoves, minimum heights for gas and oil boilers, the maximum height of the twin-wall, black, PP and ceramic systems, joint overlaps, the extra casing width, and the 10 mm shaft clearance. **Interpreted:** the 5 m minimum height for solid fuel (point 63 does not name the fuel, but measures from the ash-pit grate), the 75 mm twin-wall clearance, the 2 m support spacing, and the Latvian clearance warning (R13). **Design choices:** the step-up limit of 30 mm and the 200 mm height tolerance.

**Limits of what I found.** The Latvian rules above are quoted from the consolidated text on likumi.lv in force from 4 July 2026. A notified 2026 draft amendment would renumber point 54 as point 53, so check the official text before relying on a point number. The exception in point 48 ("unless the manufacturer states otherwise") belongs to a different table, the fire-safety distances inside masonry, so I do not treat a manufacturer's clearance as replacing the 100/300/200 mm distances of point 54. The tool shows a warning and leaves the question to the manufacturer and the fire service. Roof geometry is modelled only as far as the ridge rule needs it: a distance, two heights and a flat or pitched type, without the pitch angle, dormers or neighbouring buildings. The regulatory sources for heights and designations are otherwise mostly British, used here as a public reference. And a real configurator would read each product's declaration of performance instead of a generic class.

**What the model does not do yet.** The drawing is schematic: joints, fixings and part widths are simplified, and only the heights of the pipes follow one scale. There is no flue-draught calculation: the diameter is the smallest the form allows, or the one chosen, and the tool does not check that it gives enough draught. The 30 mm step-up from the outlet is a design choice, not a standard. Access for cleaning is described, not checked: the tool does not ask how high the appliance outlet is, how much room there is in front of a door, or which face of a chimney can be reached. A rectangular channel is judged by its narrower side, and fitting a pipe across its diagonal is not counted. Offsets rest on the assumed elbow sizes above. No extra support is added at the elbows themselves, the roof brace and a liner's brickwork are not checked against the shift, and a facade offset only goes away from the wall, not along it. The existing chimney itself is not checked: a liner kit has no roof flashing because the chimney has its own, but its top, the roof joint and its tightness against rain have to be checked and repaired on site, and the kit's note says so. For a PP pipe in an existing chimney the model assumes that the masonry carries it, so the set has no brackets, plates or supports; that is a simplification for the demo, and a manufacturer's kit for a shaft may list its own supports and bands. Brackets are counted by the spacing rule, up to the roof covering when a roof is entered and along the whole flue when it is not. The model does not know where the walls and rafters are, so the drawing places each bracket on what it can: on the wall or on a rafter under the sloping roof. The minimum heights for offsets and floors (rules R10 and R17) are rough limits applied before the layout. Every system records its standard and its element type (`chimney`, `liner` or `connecting_pipe`), and the clearance warning (R13) picks its reference from the element type. The catalog still has only system chimneys and liners, so the connecting pipe (EN 1856-2, single wall) is covered by a test and not by a product. Also missing from the parts list: spacer rings in a liner, a closing plate at the bottom of the lined channel, the insulated opening where a flue crosses a floor or the roof, the chimney damper adapter. Flashings come in four pitch steps and brackets in five gap steps, as in a manufacturer's scheme, but the real wall supports are adjustable and come in more sizes than the five steps here, and no other part has variants. The hatch tee and the inspection tee have a construction height that is invented for this demo (350 mm and 300 mm), as has the condensate collector (150 mm); a real catalog states it per product. The collector's gutter is not sized, and whether soot may drop past it into the appliance depends on the appliance. The slope of the horizontal pipe is in the heights, but its horizontal reach is taken as the pipe length (the difference is under 1 mm over 2 m), and the small angle between the pipe and the elbows or the tee branch is left to the play in the sockets. The connecting pipe of a ceramic chimney or a liner is not in the catalog and is not sloped. The loads on the joints and supports are not calculated. A back outlet has no elbow. A flue with offsets still gets only one foot tee, plus one extra inspection tee above the first offset (none above the second), whatever the fuel. The ceramic chimney with a back outlet has no separate tee: its base element takes the connection and has its own cleanout door. A liner and the ceramic chimney have no horizontal pipe, because the catalog has no connecting pipe for them; the page says so. There is no top insert for the liner (the part that keeps water out of its top), and the rain cap is not it. PP condensing flues are inside only, and there is no condensing oil boiler among the appliances, so the oil side of the PP system is not reachable from the form. The 1250 mm pipe exists for the two twin-wall systems only, and the "inside" and "outside" kits differ by the roof flashing, rain collar and supports (inside) and by one plate at the wall (outside), with one bracket spacing for both. Plates and supports are counted from the number of floors the person gives, one floor if left empty; the parts and their counts follow the manufacturer's installation diagrams. The gas condensing boiler is accepted with Ø60 mm although the Latvian general minimum for gas is Ø80 mm: point 44 sends gas flues to the gas rules and the manufacturer, and the model follows the appliance data. One value is for information only: the 175 cm² fireplace exception for small openings. Whether the ceramic maker asks for more than the base cleanout door on a tall chimney was not checked against its manual, so the model treats that door as the cleaning access and adds a second one only for offsets.

## Data notes

- The catalog is generated by `scripts/generate-catalog.js` from `data/systems.json`. It is deterministic, so the same input always gives the same 473 rows. Flashings and brackets get one row per variant, with `range_min` and `range_max` and a price factor per step (the usual variant has factor 1). SKUs end with the start of the range, for example `TT-FLASH-100-P20` for a roof of 20 to 35 degrees and `TT-BRACKET-100-R50` for a gap of 50 to 150 mm.
- EANs use the GS1 prefix 200, which is reserved for internal use, so they can never match a real product.
- `RULES_REVIEW.md` lists every technical value in one table for a domain expert to check. It is generated by `scripts/make-review-sheet.js`.

## What I would do next

- Extend the 3D view to the ceramic system.
- Let the configurator read `v_clean_catalog` directly (for example through SQLite compiled to WebAssembly in the browser). Today the page reads the exported JSON, and CI checks that the export equals the committed catalog.
- Move the rules and the appliances into the database as well. Only the product model and the catalog are tables for now.
- Add Latvian. The architecture is ready (one more overlay file), but a translation I cannot check myself should be reviewed by a native speaker.
- Replace the single height number with a short route (floors, roof pitch) and derive the height.

## Disclaimer

Demo with a fictional brand and generated products. The technical values are simplified, partly based on public sources and partly assumptions. Do not use this to choose a real flue system. For a real installation, follow the manufacturer's instructions and local regulations, and ask a qualified installer.

## License

MIT, see `LICENSE`.
