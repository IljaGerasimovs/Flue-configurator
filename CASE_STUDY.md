# Case study: Flue configurator

A portfolio project about product data: a chimney-selection configurator and the catalog check that keeps its data trustworthy. A demo prototype on a synthetic catalog, not a tool for real chimney orders.

## The problem

A chimney is not one product but a kit: a start piece, pipes, brackets, a flashing, a cap, sometimes an inspection tee or a condensate drain. Which kit is allowed depends on the appliance, the fuel, the height, the roof and the local norm. On the e-commerce site where I worked, a three-question quiz led visitors to seven pre-written cards and a contact form. It never touched the product catalog, so it could not say which parts were needed or what the kit cost.

## What I built

- **A rule engine** that takes the installation (appliance, task, outlet and flue diameter, height, offsets, existing channel, roof, connection) and returns the systems that fit, each with the reasons, and the systems ruled out with the rule that stopped them. 16 rules; each one can explain itself in plain language.
- **A bill of materials** per system: the parts, counts and total price, built from the catalog and checked against the target height (within 200 mm, or by less than the shortest pipe where the pipes cannot do better).
- **A numbered drawing** of the chosen kit that matches the parts list, with the roof, wall brackets, tee and cap.
- **A catalog check** with 16 rules (empty fields, duplicate SKUs and EANs, EAN-13 check digit, prices, ratings, missing parts for a diameter, gaps and overlaps in variant ranges, duplicate parts, price order). It runs in JavaScript and as SQL views over SQLite, and the two must give identical findings.
- **English and Russian** interface with every rule message translated, checked by a parity test.

## Decisions worth mentioning

- **Rules are data, not code.** Systems, rules, messages and part types live in JSON; the engine only evaluates them. A new system is a new entry plus catalog rows, and the validator tells you what is missing.
- **The validator is part of the product.** The configurator trusts the catalog, so a missing rain cap for one diameter silently removes a system. The test catalog with 16 planted defects shows the effect: the cheapest kit drops from €817.30 to €747.70 and the ceramic system disappears.
- **Two implementations, one result.** The SQL checks mirror the JavaScript ones. A seeded test writes defective values (a number as text, blank, zero, out of range) into about 150 fields and requires both to agree. It found real differences the planted-defect tests had missed: SQLite treated the text "1000" as equal to the number 1000, JavaScript did not.
- **Review, then verify.** I had the model reviewed by two AI reviewers over several rounds. Each claim was checked against the standard and the code before any change; some were wrong and are recorded as rejected, and the limits that remain are listed in the README.

## Numbers

444 parts in 6 systems, 16 rules, 16 catalog checks, an automated test suite, including a property test over 10,000 generated requests, GitHub Actions on every push, a static front end with no framework and no runtime dependencies, built by a script and deployed to GitHub Pages.

## Honest limits

The catalog is generated. The rules follow the Latvian chimney norm (LBN 231-15) and manufacturer manuals where I found a source and are marked as assumptions where I did not. There is no flue-draught calculation, no dimensional model of elbow geometry or correction of the vertical height for offsets, and no real product data; the README lists what the model does not do.
