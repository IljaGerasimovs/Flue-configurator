-- Flue configurator: database schema (SQLite).
--
-- Two kinds of tables:
--   * the product model (system, system_fuel, ...): small, hand-checked, so it has normal constraints;
--   * part_staging: the catalog exactly as delivered. It has NO types and NO constraints on purpose.
--     A constraint would refuse a bad row at load time, and then the checks in checks.sql could never
--     see it. The checks are queries, they report what is wrong, and v_clean_catalog keeps the rest.

PRAGMA foreign_keys = ON;

CREATE TABLE system (
  id                     TEXT PRIMARY KEY,
  catalog_system         TEXT REFERENCES system (id),   -- a mode shares the parts of another system
  name                   TEXT NOT NULL,
  max_flue_temp_c        INTEGER NOT NULL,
  max_offset_pairs       INTEGER NOT NULL CHECK (max_offset_pairs >= 0),
  lower_support_above_mm INTEGER,                       -- NULL: no lower support bracket needed
  side_tee INTEGER NOT NULL DEFAULT 0,                    -- 1: a tee joins an appliance outlet at the back or side to the flue
  start_has_hatch INTEGER NOT NULL DEFAULT 0,             -- 1: the start piece has a cleanout door and a drain of its own
  crossings INTEGER NOT NULL DEFAULT 0,                  -- 1: needs plates where it crosses a wall or floor, and rafter and joist supports and a rain collar inside
  top_clamp INTEGER NOT NULL DEFAULT 0,                  -- 1: hung from a clamp plate at the top, which is its own part
  is_liner INTEGER NOT NULL DEFAULT 0,                   -- 1: a liner in an existing chimney, which has its own roof passage, so no roof flashing
  max_free_above_roof_mm INTEGER,                       -- NULL: no rigid roof brace kit; else needed above this height over the roof
  condensing_ok          INTEGER NOT NULL CHECK (condensing_ok IN (0, 1))
);

CREATE TABLE system_fuel (
  system_id TEXT NOT NULL REFERENCES system (id),
  fuel      TEXT NOT NULL CHECK (fuel IN ('solid', 'gas', 'oil')),
  PRIMARY KEY (system_id, fuel)
);

CREATE TABLE system_location (
  system_id          TEXT NOT NULL REFERENCES system (id),
  location           TEXT NOT NULL CHECK (location IN ('inside', 'outside')),
  bracket_spacing_mm INTEGER,                           -- NULL: this system uses no wall brackets here
  PRIMARY KEY (system_id, location)
);

CREATE TABLE system_diameter (
  system_id   TEXT NOT NULL REFERENCES system (id),
  diameter_mm INTEGER NOT NULL,
  PRIMARY KEY (system_id, diameter_mm)
);

CREATE TABLE system_pipe_length (
  system_id TEXT NOT NULL REFERENCES system (id),
  length_mm INTEGER NOT NULL,
  PRIMARY KEY (system_id, length_mm)
);

-- Parts that come in variants, each variant covering a range of one measurement (a roof pitch in degrees,
-- a gap to the wall in millimetres). The variants of a part must cover min_value to max_value exactly.
CREATE TABLE variant_axis (
  part_type TEXT PRIMARY KEY,
  param     TEXT NOT NULL,
  unit      TEXT NOT NULL,
  min_value REAL NOT NULL,
  max_value REAL NOT NULL CHECK (max_value > min_value)
);

-- Values the checks use. They are data, so a domain expert can read and change them.
CREATE TABLE check_param (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO check_param VALUES ('length_min_mm', 50), ('length_max_mm', 3000);

CREATE TABLE required_field (field TEXT PRIMARY KEY);
INSERT INTO required_field VALUES
  ('sku'), ('ean'), ('system_id'), ('part_type'), ('name'), ('diameter_mm'), ('price_eur'), ('max_temp_c'), ('weight_kg');

CREATE TABLE length_required_type (part_type TEXT PRIMARY KEY);
INSERT INTO length_required_type VALUES ('PIPE'), ('START'), ('CAP'), ('TEE'), ('INSPECT'), ('CLEAN'), ('DRAIN');

CREATE TABLE check_def (
  code        TEXT PRIMARY KEY,
  severity    TEXT NOT NULL CHECK (severity IN ('error', 'warning')),
  description TEXT NOT NULL
);
INSERT INTO check_def VALUES
  ('E01', 'error',   'Required field is empty or missing'),
  ('E02', 'error',   'Duplicate SKU'),
  ('E03', 'error',   'EAN-13 is malformed or has a wrong check digit'),
  ('E04', 'error',   'Price or weight is not a positive number'),
  ('E05', 'error',   'Item points to a system that does not exist, or to a mode that has no parts of its own'),
  ('E06', 'error',   'Diameter is not offered by the item''s system'),
  ('E07', 'error',   'Item temperature rating disagrees with its system'),
  ('E08', 'error',   'Coverage gap: a part the system needs for a diameter does not exist'),
  ('E09', 'error',   'Length is not a whole number of millimetres in the plausible range'),
  ('E10', 'error',   'Same EAN on different SKUs'),
  ('E11', 'error',   'Variant range missing, empty or outside the measurement it covers'),
  ('E12', 'error',   'Variant ranges of a part leave a gap or overlap'),
  ('E13', 'error',   'Two rows describe the same part'),
  ('W01', 'warning', 'A longer pipe costs less than a shorter one'),
  ('W02', 'warning', 'A larger diameter costs less than a smaller one'),
  ('W03', 'warning', 'Extra spaces in a text field');

-- What counts as whitespace in a text field. The same characters as JavaScript's trim() and \s: tab, line breaks, space,
-- no-break space, the Unicode spaces and the byte order mark. SQLite's trim() only knows the space unless it is told.
CREATE TABLE whitespace (chars TEXT NOT NULL);
INSERT INTO whitespace VALUES (char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279));

-- The catalog as delivered. No types, no constraints, no keys beyond the load order.
CREATE TABLE part_staging (
  row_id INTEGER PRIMARY KEY,
  sku, ean, system_id, part_type, name, diameter_mm, length_mm, material, max_temp_c, weight_kg, price_eur,
  range_min, range_max
);
