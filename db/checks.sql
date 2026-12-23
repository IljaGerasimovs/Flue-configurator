-- The 16 catalog checks as queries over part_staging, and the clean view built from them.
-- Every check is a view that returns findings with the same columns:
--   code, severity, row_id, sku, system_id, key, vars
-- "key" names the message template and "vars" holds its values as JSON, so a page can show
-- the finding in any language. The same keys are used by src/validate.js.

-- ---------------------------------------------------------------- helpers

CREATE VIEW v_own_system AS
  SELECT * FROM system WHERE catalog_system IS NULL;

-- Which part types each system needs for every diameter it offers.
-- "location" is NULL when the part is needed wherever the system is installed.
-- A system and the modes that share its parts decide together whether a drain is needed.
CREATE VIEW v_required_part AS
  SELECT id AS system_id, 'START' AS part_type, NULL AS location FROM v_own_system
  UNION ALL SELECT id, 'PIPE',  NULL FROM v_own_system
  UNION ALL SELECT id, 'BASE',  NULL FROM v_own_system WHERE is_liner = 0
  UNION ALL SELECT id, 'CAP',   NULL FROM v_own_system
  UNION ALL SELECT l.system_id, 'FLASH', 'inside'
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id WHERE l.location = 'inside' AND s.is_liner = 0
  UNION ALL SELECT l.system_id, 'BRACKET', l.location
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id WHERE l.bracket_spacing_mm IS NOT NULL
  UNION ALL SELECT l.system_id, 'BRACE', l.location
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id
              WHERE s.max_free_above_roof_mm IS NOT NULL
  UNION ALL SELECT l.system_id, 'PLATE', l.location
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id WHERE s.crossings = 1
  UNION ALL SELECT l.system_id, 'JOIST', 'inside'
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id WHERE s.crossings = 1 AND l.location = 'inside'
  UNION ALL SELECT l.system_id, 'COLLAR', 'inside'
              FROM system_location l JOIN v_own_system s ON s.id = l.system_id WHERE s.crossings = 1 AND l.location = 'inside'
  UNION ALL SELECT id, 'TEE', NULL FROM v_own_system WHERE side_tee = 1
  UNION ALL SELECT id, 'CLEAN', NULL FROM v_own_system WHERE side_tee = 1
  UNION ALL SELECT id, 'ELBOW45', NULL FROM v_own_system WHERE max_offset_pairs > 0
  UNION ALL SELECT s.id, 'DRAIN', NULL FROM v_own_system s
              WHERE s.condensing_ok = 1 OR EXISTS (SELECT 1 FROM system m WHERE m.catalog_system = s.id AND m.condensing_ok = 1)
  UNION ALL SELECT id, 'SUPPORT', NULL FROM v_own_system WHERE lower_support_above_mm IS NOT NULL
  UNION ALL SELECT id, 'INSPECT', NULL FROM v_own_system
  UNION ALL SELECT id, 'CLAMP', NULL FROM v_own_system WHERE top_clamp = 1;

-- Whitespace: the same characters as JavaScript's trim() and \s, kept in the table `whitespace` (schema.sql) and used in
-- every trim() below. W03 also turns them into plain spaces before it looks for two in a row.

-- Every field of every row, one line each, so that field checks are written once.
CREATE VIEW v_field_value AS
            SELECT row_id, 'sku' AS field, sku AS value FROM part_staging
  UNION ALL SELECT row_id, 'ean',         ean         FROM part_staging
  UNION ALL SELECT row_id, 'system_id',   system_id   FROM part_staging
  UNION ALL SELECT row_id, 'part_type',   part_type   FROM part_staging
  UNION ALL SELECT row_id, 'name',        name        FROM part_staging
  UNION ALL SELECT row_id, 'diameter_mm', diameter_mm FROM part_staging
  UNION ALL SELECT row_id, 'price_eur',   price_eur   FROM part_staging
  UNION ALL SELECT row_id, 'max_temp_c',  max_temp_c  FROM part_staging
  UNION ALL SELECT row_id, 'weight_kg',   weight_kg   FROM part_staging
  UNION ALL SELECT row_id, 'material',    material    FROM part_staging;

-- EAN-13: 13 digits, and the check digit is (10 - (sum of digits 1..12 weighted 1,3,1,3,...) mod 10) mod 10.
CREATE VIEW v_ean_status AS
  SELECT row_id, ean,
    CASE
      WHEN typeof(ean) <> 'text' OR length(ean) <> 13 OR ean GLOB '*[^0-9]*' THEN 0
      ELSE (10 - ((
              CAST(substr(ean, 1, 1) AS INTEGER)  + 3 * CAST(substr(ean, 2, 1) AS INTEGER)
            + CAST(substr(ean, 3, 1) AS INTEGER)  + 3 * CAST(substr(ean, 4, 1) AS INTEGER)
            + CAST(substr(ean, 5, 1) AS INTEGER)  + 3 * CAST(substr(ean, 6, 1) AS INTEGER)
            + CAST(substr(ean, 7, 1) AS INTEGER)  + 3 * CAST(substr(ean, 8, 1) AS INTEGER)
            + CAST(substr(ean, 9, 1) AS INTEGER)  + 3 * CAST(substr(ean, 10, 1) AS INTEGER)
            + CAST(substr(ean, 11, 1) AS INTEGER) + 3 * CAST(substr(ean, 12, 1) AS INTEGER)) % 10)) % 10
           = CAST(substr(ean, 13, 1) AS INTEGER)
    END AS ok
  FROM part_staging;

-- Every part a system needs, per diameter: one "slot" each. A pipe needs one slot per length it comes in.
CREATE VIEW v_required_slot AS
  SELECT s.id AS system_id, s.name AS system_name, d.diameter_mm, r.part_type, NULL AS length_mm
  FROM v_own_system s
  JOIN system_diameter d ON d.system_id = s.id
  JOIN (SELECT DISTINCT system_id, part_type FROM v_required_part WHERE part_type <> 'PIPE') r ON r.system_id = s.id
  UNION ALL
  SELECT s.id, s.name, d.diameter_mm, 'PIPE', l.length_mm
  FROM v_own_system s
  JOIN system_diameter d ON d.system_id = s.id
  JOIN system_pipe_length l ON l.system_id = s.id
  WHERE EXISTS (SELECT 1 FROM v_required_part r WHERE r.system_id = s.id AND r.part_type = 'PIPE');

-- Coverage gaps: slots that no row fills. This is check E08.
CREATE VIEW v_coverage_gap AS
  SELECT x.* FROM v_required_slot x
  WHERE NOT EXISTS (SELECT 1 FROM part_staging p
                    WHERE p.system_id = x.system_id AND p.part_type = x.part_type
                      AND typeof(p.diameter_mm) IN ('integer', 'real') AND p.diameter_mm = x.diameter_mm
                      AND (x.length_mm IS NULL OR (typeof(p.length_mm) IN ('integer', 'real') AND p.length_mm = x.length_mm)));

-- The rows of parts with variants whose range is usable, for every slot that needs them.
-- Usable: two numbers, from < up to, inside the measurement the part covers.
CREATE VIEW v_range_row AS
  SELECT p.row_id, x.system_id, x.system_name, x.diameter_mm, x.part_type, a.unit,
         a.min_value AS axis_min, a.max_value AS axis_max, p.range_min AS lo, p.range_max AS hi
  FROM v_required_slot x
  JOIN variant_axis a ON a.part_type = x.part_type
  JOIN part_staging p ON p.system_id = x.system_id AND p.part_type = x.part_type
                     AND typeof(p.diameter_mm) IN ('integer', 'real') AND p.diameter_mm = x.diameter_mm
  WHERE typeof(p.range_min) IN ('integer', 'real') AND typeof(p.range_max) IN ('integer', 'real')
    AND p.range_min < p.range_max AND p.range_min >= a.min_value AND p.range_max <= a.max_value;

-- the same rows in order, each with how far the rows before it reach (the largest end so far, not the end of the one
-- right before: a range inside an earlier one must not hide what that earlier one still covers), the start of the one
-- after, and how far all of them reach
CREATE VIEW v_range_edge AS
  SELECT *, MAX(hi) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_hi,
         LEAD(lo) OVER w AS next_lo,
         MAX(hi) OVER (PARTITION BY system_id, diameter_mm, part_type) AS total_hi
  FROM v_range_row
  WINDOW w AS (PARTITION BY system_id, diameter_mm, part_type ORDER BY lo, hi, row_id);

-- ---------------------------------------------------------------- the checks
-- blank = NULL, or text that is empty after trimming spaces, tabs and line breaks

CREATE VIEW f_e01 AS
  SELECT 'E01' AS code, 'error' AS severity, p.row_id, 'empty_field' AS key, json_object('field', v.field) AS vars
  FROM v_field_value v
  JOIN part_staging p ON p.row_id = v.row_id
  WHERE v.field IN (SELECT field FROM required_field)
    AND (v.value IS NULL OR (typeof(v.value) = 'text' AND trim(v.value, (SELECT chars FROM whitespace)) = ''))
  UNION ALL
  SELECT 'E01', 'error', p.row_id, 'empty_length', json_object('type', p.part_type)
  FROM part_staging p
  WHERE p.part_type IN (SELECT part_type FROM length_required_type)
    AND (p.length_mm IS NULL OR (typeof(p.length_mm) = 'text' AND trim(p.length_mm, (SELECT chars FROM whitespace)) = ''));

-- every later row with a SKU that an earlier row already has
CREATE VIEW f_e02 AS
  SELECT 'E02' AS code, 'error' AS severity, p.row_id, 'dup_sku' AS key, '{}' AS vars
  FROM part_staging p
  WHERE p.sku IS NOT NULL AND trim(p.sku, (SELECT chars FROM whitespace)) <> ''
    AND EXISTS (SELECT 1 FROM part_staging q WHERE q.sku = p.sku AND q.row_id < p.row_id);

CREATE VIEW f_e03 AS
  SELECT 'E03' AS code, 'error' AS severity, p.row_id, 'bad_ean' AS key, json_object('ean', p.ean) AS vars
  FROM part_staging p JOIN v_ean_status e ON e.row_id = p.row_id
  WHERE p.ean IS NOT NULL AND trim(p.ean, (SELECT chars FROM whitespace)) <> '' AND e.ok = 0;

-- the first row that has an EAN owns it; a later row with another SKU is the duplicate
CREATE VIEW f_e10 AS
  SELECT 'E10' AS code, 'error' AS severity, p.row_id, 'dup_ean' AS key, json_object('ean', p.ean, 'other', f.sku) AS vars
  FROM part_staging p
  JOIN part_staging f ON f.row_id = (SELECT MIN(q.row_id) FROM part_staging q WHERE q.ean = p.ean)
  WHERE p.ean IS NOT NULL AND trim(p.ean, (SELECT chars FROM whitespace)) <> ''
    AND f.row_id < p.row_id AND f.sku IS NOT p.sku;

CREATE VIEW f_e04 AS
  SELECT 'E04' AS code, 'error' AS severity, p.row_id, 'bad_price' AS key, json_object('price', p.price_eur) AS vars
  FROM part_staging p
  WHERE p.price_eur IS NOT NULL AND trim(p.price_eur, (SELECT chars FROM whitespace)) <> ''
    AND NOT (typeof(p.price_eur) IN ('integer', 'real') AND p.price_eur > 0 AND p.price_eur < 1e999);

-- a weight that is not a positive finite number (a number written as text does not count; 1e999 is infinity in SQLite)
CREATE VIEW f_e04w AS
  SELECT 'E04' AS code, 'error' AS severity, p.row_id, 'bad_weight' AS key, json_object('weight', p.weight_kg) AS vars
  FROM part_staging p
  WHERE p.weight_kg IS NOT NULL AND trim(p.weight_kg, (SELECT chars FROM whitespace)) <> ''
    AND NOT (typeof(p.weight_kg) IN ('integer', 'real') AND p.weight_kg > 0 AND p.weight_kg < 1e999);

-- E13: every later row that describes a part an earlier row already describes (a row that repeats a SKU is E02 instead)
CREATE VIEW f_e13 AS
  SELECT 'E13' AS code, 'error' AS severity, p.row_id, 'same_part' AS key, json_object('other', f.sku) AS vars
  FROM part_staging p
  JOIN part_staging f ON f.row_id = (SELECT MIN(q.row_id) FROM part_staging q
                                     WHERE q.system_id IS p.system_id AND q.part_type IS p.part_type AND q.diameter_mm IS p.diameter_mm
                                       AND q.length_mm IS p.length_mm AND q.range_min IS p.range_min AND q.range_max IS p.range_max)
  WHERE p.system_id IS NOT NULL AND trim(p.system_id, (SELECT chars FROM whitespace)) <> ''
    AND p.part_type IS NOT NULL AND trim(p.part_type, (SELECT chars FROM whitespace)) <> ''
    AND f.row_id < p.row_id
    -- a row that repeats a SKU is already E02; a blank SKU repeats nothing, so two blank-SKU rows of one part are reported
    AND NOT (p.sku IS NOT NULL AND trim(p.sku, (SELECT chars FROM whitespace)) <> ''
             AND EXISTS (SELECT 1 FROM part_staging q WHERE q.sku = p.sku AND q.row_id < p.row_id));

CREATE VIEW f_e05 AS
  SELECT 'E05' AS code, 'error' AS severity, p.row_id,
         CASE WHEN m.id IS NOT NULL THEN 'system_is_mode' ELSE 'no_system' END AS key,
         CASE WHEN m.id IS NOT NULL THEN json_object('system', p.system_id, 'owner', m.catalog_system)
              ELSE json_object('system', p.system_id) END AS vars
  FROM part_staging p
  LEFT JOIN v_own_system s ON s.id = p.system_id
  LEFT JOIN system m ON m.id = p.system_id AND m.catalog_system IS NOT NULL
  WHERE p.system_id IS NOT NULL AND trim(p.system_id, (SELECT chars FROM whitespace)) <> '' AND s.id IS NULL;

CREATE VIEW f_e06 AS
  SELECT 'E06' AS code, 'error' AS severity, p.row_id, 'bad_diameter' AS key, json_object('d', p.diameter_mm, 'system', s.name) AS vars
  FROM part_staging p JOIN v_own_system s ON s.id = p.system_id
  WHERE p.diameter_mm IS NOT NULL AND trim(p.diameter_mm, (SELECT chars FROM whitespace)) <> ''
    AND NOT (typeof(p.diameter_mm) IN ('integer', 'real')
             AND EXISTS (SELECT 1 FROM system_diameter d WHERE d.system_id = s.id AND d.diameter_mm = p.diameter_mm));

CREATE VIEW f_e07 AS
  SELECT 'E07' AS code, 'error' AS severity, p.row_id, 'bad_temp' AS key, json_object('item', p.max_temp_c, 'rated', s.max_flue_temp_c) AS vars
  FROM part_staging p JOIN v_own_system s ON s.id = p.system_id
  WHERE p.max_temp_c IS NOT NULL AND trim(p.max_temp_c, (SELECT chars FROM whitespace)) <> ''
    AND NOT (typeof(p.max_temp_c) IN ('integer', 'real') AND p.max_temp_c = s.max_flue_temp_c);

CREATE VIEW f_e08 AS
  SELECT 'E08' AS code, 'error' AS severity, NULL AS row_id,
         CASE WHEN part_type = 'PIPE' THEN 'gap_pipe' ELSE 'gap_part' END AS key,
         CASE WHEN part_type = 'PIPE' THEN json_object('system', system_name, 'd', diameter_mm, 'len', length_mm)
              ELSE json_object('system', system_name, 'd', diameter_mm, 'type', part_type) END AS vars,
         system_id
  FROM v_coverage_gap;

CREATE VIEW f_e09 AS
  SELECT 'E09' AS code, 'error' AS severity, p.row_id, 'bad_length' AS key,
         json_object('len', p.length_mm,
                     'min', (SELECT value FROM check_param WHERE name = 'length_min_mm'),
                     'max', (SELECT value FROM check_param WHERE name = 'length_max_mm')) AS vars
  FROM part_staging p
  WHERE p.length_mm IS NOT NULL AND trim(p.length_mm, (SELECT chars FROM whitespace)) <> ''
    AND NOT (typeof(p.length_mm) IN ('integer', 'real') AND p.length_mm = CAST(p.length_mm AS INTEGER)
             AND p.length_mm >= (SELECT value FROM check_param WHERE name = 'length_min_mm')
             AND p.length_mm <= (SELECT value FROM check_param WHERE name = 'length_max_mm'));

-- E11: a part with variants needs a usable range
CREATE VIEW f_e11 AS
  SELECT 'E11' AS code, 'error' AS severity, p.row_id, 'range_missing' AS key,
         json_object('type', p.part_type, 'param', a.param) AS vars
  FROM part_staging p JOIN variant_axis a ON a.part_type = p.part_type
  WHERE p.range_min IS NULL OR (typeof(p.range_min) = 'text' AND trim(p.range_min, (SELECT chars FROM whitespace)) = '')
     OR p.range_max IS NULL OR (typeof(p.range_max) = 'text' AND trim(p.range_max, (SELECT chars FROM whitespace)) = '')
  UNION ALL
  SELECT 'E11', 'error', p.row_id, 'range_invalid',
         json_object('min', p.range_min, 'max', p.range_max, 'unit', a.unit, 'axis_min', a.min_value, 'axis_max', a.max_value)
  FROM part_staging p JOIN variant_axis a ON a.part_type = p.part_type
  WHERE NOT (p.range_min IS NULL OR (typeof(p.range_min) = 'text' AND trim(p.range_min, (SELECT chars FROM whitespace)) = '')
          OR p.range_max IS NULL OR (typeof(p.range_max) = 'text' AND trim(p.range_max, (SELECT chars FROM whitespace)) = ''))
    AND NOT (typeof(p.range_min) IN ('integer', 'real') AND typeof(p.range_max) IN ('integer', 'real')
             AND p.range_min < p.range_max AND p.range_min >= a.min_value AND p.range_max <= a.max_value);

-- E12: in rows sorted by range, each one must start where the one before ends, and the first and last
-- must reach the ends of the measurement
CREATE VIEW f_e12 AS
  SELECT 'E12' AS code, 'error' AS severity, NULL AS row_id,
         CASE WHEN kind = 'overlap' THEN 'range_overlap' ELSE 'range_gap' END AS key,
         json_object('system', system_name, 'd', diameter_mm, 'type', part_type, 'from', from_v, 'to', to_v, 'unit', unit) AS vars,
         system_id
  FROM (
    SELECT system_id, system_name, diameter_mm, part_type, unit, 'gap' AS kind, axis_min AS from_v, lo AS to_v
      FROM v_range_edge WHERE prev_hi IS NULL AND lo > axis_min
    UNION ALL
    SELECT system_id, system_name, diameter_mm, part_type, unit, 'gap', prev_hi, lo
      FROM v_range_edge WHERE prev_hi IS NOT NULL AND lo > prev_hi
    UNION ALL
    SELECT system_id, system_name, diameter_mm, part_type, unit, 'overlap', lo, MIN(hi, prev_hi)
      FROM v_range_edge WHERE prev_hi IS NOT NULL AND lo < prev_hi
    UNION ALL
    SELECT system_id, system_name, diameter_mm, part_type, unit, 'gap', total_hi, axis_max
      FROM v_range_edge WHERE next_lo IS NULL AND total_hi < axis_max
  );

-- W01: in one system and diameter, a longer pipe must not cost less than the next shorter one
CREATE VIEW f_w01 AS
  SELECT 'W01' AS code, 'warning' AS severity, row_id, 'pipe_price' AS key,
         json_object('len', length_mm, 'price', price_eur, 'prevlen', prev_len, 'prevprice', prev_price) AS vars
  FROM (
    SELECT p.row_id, p.length_mm, p.price_eur,
           LAG(p.length_mm) OVER w AS prev_len, LAG(p.price_eur) OVER w AS prev_price
    FROM part_staging p
    JOIN v_own_system s ON s.id = p.system_id
    JOIN system_diameter d ON d.system_id = s.id AND typeof(p.diameter_mm) IN ('integer', 'real') AND d.diameter_mm = p.diameter_mm
    WHERE p.part_type = 'PIPE' AND typeof(p.price_eur) IN ('integer', 'real') AND p.price_eur > 0 AND p.price_eur < 1e999
      AND typeof(p.length_mm) IN ('integer', 'real') AND p.length_mm = CAST(p.length_mm AS INTEGER)
      AND p.length_mm >= (SELECT value FROM check_param WHERE name = 'length_min_mm')
      AND p.length_mm <= (SELECT value FROM check_param WHERE name = 'length_max_mm')
    WINDOW w AS (PARTITION BY p.system_id, p.diameter_mm ORDER BY p.length_mm, p.row_id)
  )
  WHERE prev_price IS NOT NULL AND price_eur < prev_price;

-- W02: for the same part (and length), a larger diameter must not cost less than the next smaller one
CREATE VIEW f_w02 AS
  SELECT 'W02' AS code, 'warning' AS severity, row_id, 'diameter_price' AS key,
         json_object('d', diameter_mm, 'price', price_eur, 'prevd', prev_d, 'prevprice', prev_price) AS vars
  FROM (
    SELECT p.row_id, p.diameter_mm, p.price_eur,
           LAG(p.diameter_mm) OVER w AS prev_d, LAG(p.price_eur) OVER w AS prev_price
    FROM part_staging p
    JOIN v_own_system s ON s.id = p.system_id
    WHERE typeof(p.price_eur) IN ('integer', 'real') AND p.price_eur > 0 AND p.price_eur < 1e999
      AND typeof(p.diameter_mm) IN ('integer', 'real') AND abs(p.diameter_mm) < 1e999
      AND (p.length_mm IS NULL OR (typeof(p.length_mm) IN ('integer', 'real') AND p.length_mm = CAST(p.length_mm AS INTEGER)
           AND p.length_mm >= (SELECT value FROM check_param WHERE name = 'length_min_mm')
           AND p.length_mm <= (SELECT value FROM check_param WHERE name = 'length_max_mm')))
      AND (p.range_min IS NULL OR typeof(p.range_min) IN ('integer', 'real'))
    WINDOW w AS (PARTITION BY p.system_id, p.part_type, COALESCE(p.length_mm, ''), COALESCE(p.range_min, '') ORDER BY p.diameter_mm, p.row_id)
  )
  WHERE prev_d IS NOT NULL AND diameter_mm > prev_d AND price_eur < prev_price;

CREATE VIEW f_w03 AS
  SELECT 'W03' AS code, 'warning' AS severity, v.row_id, 'spaces' AS key, json_object('field', v.field) AS vars
  FROM v_field_value v
  WHERE v.field IN ('sku', 'name', 'material') AND typeof(v.value) = 'text'
    AND (v.value <> trim(v.value, (SELECT chars FROM whitespace))
         OR instr(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(v.value, char(9), ' '), char(10), ' '), char(11), ' '), char(12), ' '), char(13), ' '), char(160), ' '), char(5760), ' '), char(8192), ' '), char(8193), ' '), char(8194), ' '), char(8195), ' '), char(8196), ' '), char(8197), ' '), char(8198), ' '), char(8199), ' '), char(8200), ' '), char(8201), ' '), char(8202), ' '), char(8232), ' '), char(8233), ' '), char(8239), ' '), char(8287), ' '), char(12288), ' '), char(65279), ' '), '  ') > 0);

-- ---------------------------------------------------------------- all findings together

CREATE VIEW v_finding AS
  SELECT f.code, f.severity, f.row_id, COALESCE(p.sku, '') AS sku, COALESCE(p.system_id, '') AS system_id, f.key, f.vars
  FROM (
              SELECT code, severity, row_id, key, vars FROM f_e01
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e02
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e03
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e04
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e04w
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e05
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e06
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e07
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e09
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e10
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e11
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_e13
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_w01
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_w02
    UNION ALL SELECT code, severity, row_id, key, vars FROM f_w03
  ) f
  LEFT JOIN part_staging p ON p.row_id = f.row_id
  UNION ALL
  SELECT code, severity, NULL, '', system_id, key, vars FROM f_e08
  UNION ALL
  SELECT code, severity, NULL, '', system_id, key, vars FROM f_e12;

-- ---------------------------------------------------------------- the clean catalog
-- A row is kept when no error points at it. A system and diameter is then kept only if the rows that
-- survive still fill every slot, so a bad bracket price cannot leave a kit without brackets.
-- A part with variants needs more: if one of its variants was left out, or its ranges leave a gap,
-- the set is held back too, because some roof pitch or wall gap would no longer have a part.
-- Warnings do not remove a row. This is the view the configurator should read.

CREATE VIEW v_row_ok AS
  SELECT * FROM part_staging
  WHERE row_id NOT IN (SELECT row_id FROM v_finding WHERE severity = 'error' AND row_id IS NOT NULL);

CREATE VIEW v_clean_gap AS
  SELECT x.* FROM v_required_slot x
  WHERE NOT EXISTS (SELECT 1 FROM v_row_ok p
                    WHERE p.system_id = x.system_id AND p.diameter_mm = x.diameter_mm AND p.part_type = x.part_type
                      AND (x.length_mm IS NULL OR p.length_mm = x.length_mm));

CREATE VIEW v_clean_catalog AS
  SELECT p.row_id,
         p.sku, p.ean, p.system_id, p.part_type, p.name, p.diameter_mm, p.length_mm,
         p.material, p.max_temp_c, p.weight_kg, p.price_eur, p.range_min, p.range_max
  FROM v_row_ok p
  WHERE NOT EXISTS (SELECT 1 FROM v_clean_gap g WHERE g.system_id = p.system_id AND g.diameter_mm = p.diameter_mm)
    AND NOT EXISTS (SELECT 1 FROM v_finding f
                    WHERE f.code = 'E12' AND f.system_id = p.system_id AND json_extract(f.vars, '$.d') = p.diameter_mm)
    AND NOT EXISTS (SELECT 1 FROM part_staging q JOIN variant_axis a ON a.part_type = q.part_type
                    WHERE q.system_id = p.system_id AND q.diameter_mm = p.diameter_mm
                      AND q.row_id NOT IN (SELECT row_id FROM v_row_ok));

-- A short summary for people: how many findings per check.
CREATE VIEW v_check_summary AS
  SELECT c.code, c.severity, c.description, COUNT(f.code) AS findings
  FROM check_def c LEFT JOIN v_finding f ON f.code = c.code
  GROUP BY c.code, c.severity, c.description
  ORDER BY c.code;
