-- News: FIA documents, AI-read car upgrades and grid penalties, tagged headlines (Phase 6).
-- Every row carries the time it became public (UTC), so backtests only use what was known.

-- Empty bronze tables if a source hasn't landed anything yet (Auto Loader appends to them
-- later), so this build never fails on a missing table.
CREATE TABLE IF NOT EXISTS ${catalog}.bronze.fia_documents (
  season STRING, event STRING, fetched_utc STRING, doc_no STRING, title STRING, url STRING,
  published STRING, published_tz STRING, _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.ai_upgrades (
  season STRING, event STRING, doc_id STRING, url STRING, title STRING, published STRING,
  published_tz STRING, extract_version STRING, model STRING, constructor_id STRING,
  team_as_written STRING, n_parts STRING, number STRING, component STRING, area STRING,
  reason STRING, reason_detail STRING, summary STRING,
  _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.ai_penalties (
  season STRING, event STRING, doc_id STRING, url STRING, title STRING, published STRING,
  published_tz STRING, extract_version STRING, model STRING, driver_id STRING, kind STRING,
  grid_places STRING, applies_to STRING, reason STRING, decision_quote STRING,
  _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.ai_news_tags (
  source STRING, source_file STRING, season STRING, round STRING, url STRING, title STRING,
  seen_utc STRING, site STRING, kind STRING, driver_id STRING, constructor_id STRING,
  extract_version STRING, model STRING, _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE OR REPLACE TABLE ${catalog}.silver.fia_documents
COMMENT 'FIA F1 documents (2019+): title, link, publish time (UTC), matched to a championship round'
AS
WITH d AS (
  SELECT
    int(season) AS season, event AS fia_event, int(doc_no) AS doc_no, title, url,
    -- fia.com shows Paris time labelled "CET" (CEST in summer is shown the same way)
    to_utc_timestamp(try_to_timestamp(published, 'dd.MM.yy HH:mm'), 'Europe/Paris') AS published_utc,
    left(sha1(url), 16) AS doc_id
  FROM ${catalog}.bronze.fia_documents
  QUALIFY row_number() OVER (PARTITION BY url ORDER BY fetched_utc) = 1
),
by_name AS (
  SELECT d.url, e.round
  FROM d JOIN ${catalog}.silver.events e
    ON e.season = d.season
   AND lower(regexp_replace(e.event_name, '[^A-Za-z]', '')) = lower(regexp_replace(d.fia_event, '[^A-Za-z]', ''))
),
by_date AS (
  -- name differs (sponsors, "Mexico City" vs "Mexican"...): the first race from 2 days
  -- before publication on (post-race documents come out on Sunday evening / Monday)
  SELECT d.url, e.round
  FROM d JOIN ${catalog}.silver.events e
    ON e.season = d.season AND e.race_date >= date(d.published_utc) - 2
  QUALIFY row_number() OVER (PARTITION BY d.url ORDER BY e.race_date) = 1
)
SELECT
  d.season, coalesce(n.round, t.round) AS round, d.fia_event, d.doc_no, d.title, d.url, d.doc_id,
  d.published_utc, n.round IS NOT NULL AS round_by_name
FROM d
LEFT JOIN by_name n USING (url)
LEFT JOIN by_date t USING (url);

CREATE OR REPLACE TABLE ${catalog}.silver.car_upgrades
COMMENT 'New car parts per team and round, read by AI from the FIA Car Presentation Submissions (2024+). n_parts = 0: the team declared no updates'
AS
WITH a AS (
  SELECT *
  FROM ${catalog}.bronze.ai_upgrades
  QUALIFY dense_rank() OVER (PARTITION BY doc_id ORDER BY extract_version DESC, _ingested_at DESC) = 1
)
SELECT
  f.season, f.round, a.constructor_id, a.team_as_written, int(a.n_parts) AS n_parts,
  int(a.number) AS part_no, a.component, a.area, a.reason, a.reason_detail, a.summary,
  f.published_utc, f.url, a.extract_version, a.model
FROM a JOIN ${catalog}.silver.fia_documents f USING (doc_id);

CREATE OR REPLACE TABLE ${catalog}.silver.grid_penalties
COMMENT 'Grid penalties read by AI from stewards decisions, with the race start they apply to (the next one after publication). places: 99 = back of the grid / pit lane'
AS
WITH a AS (
  SELECT *
  FROM ${catalog}.bronze.ai_penalties
  WHERE kind IN ('grid_places', 'back_of_grid', 'pit_lane_start')
    AND applies_to IN ('next_race_start', 'next_sprint_start')
  QUALIFY dense_rank() OVER (PARTITION BY doc_id ORDER BY extract_version DESC, _ingested_at DESC) = 1
),
p AS (
  SELECT
    a.driver_id, a.kind,
    CASE WHEN a.kind = 'grid_places' THEN int(a.grid_places) ELSE 99 END AS places,
    CASE WHEN a.applies_to = 'next_sprint_start' THEN 'S' ELSE 'R' END AS target_session,
    a.reason, a.decision_quote, f.season AS decided_season, f.round AS decided_round,
    f.title, f.url, f.published_utc, a.extract_version, a.model
  FROM a JOIN ${catalog}.silver.fia_documents f USING (doc_id)
  WHERE a.driver_id <> 'unknown'
)
SELECT
  s.season, s.round, p.target_session, p.driver_id, p.kind, p.places, p.reason,
  p.decision_quote, p.decided_season, p.decided_round, p.title, p.url, p.published_utc,
  s.start_utc AS target_start_utc, p.extract_version, p.model
FROM p JOIN ${catalog}.silver.sessions s
  ON s.session_code = p.target_session AND s.start_utc > p.published_utc
QUALIFY row_number() OVER (PARTITION BY p.url, p.driver_id ORDER BY s.start_utc) = 1;

CREATE OR REPLACE TABLE ${catalog}.silver.news_headlines
COMMENT 'Headlines the AI tagged (injury/illness, driver change, car upgrade, grid penalty, reliability problem, team change), one row per headline (earliest copy), matched to the next race'
AS
WITH a AS (
  SELECT
    source, site, url, title, kind, nullif(driver_id, '') AS driver_id,
    nullif(constructor_id, '') AS constructor_id, int(season) AS season, int(round) AS round,
    coalesce(
      try_to_timestamp(seen_utc, "yyyyMMdd'T'HHmmss'Z'"),
      try_cast(seen_utc AS TIMESTAMP)
    ) AS seen_utc,
    extract_version, model
  FROM ${catalog}.bronze.ai_news_tags
  WHERE kind <> 'none' AND title IS NOT NULL
),
first_copy AS (
  SELECT *
  FROM a
  QUALIFY row_number() OVER (
    PARTITION BY lower(regexp_replace(title, '\\s+', ' ')) ORDER BY seen_utc, source
  ) = 1
),
next_race AS (
  -- the first race that starts after the headline: news counts as known before that race
  -- (a headline after a race, e.g. "X a doubt for the next GP", belongs to the next one)
  SELECT h.url, h.title, s.season, s.round
  FROM first_copy h JOIN ${catalog}.silver.sessions s
    ON s.session_code = 'R' AND s.start_utc > h.seen_utc
   AND s.start_utc <= h.seen_utc + INTERVAL 60 DAYS
  QUALIFY row_number() OVER (PARTITION BY h.url, h.title ORDER BY s.start_utc) = 1
)
SELECT
  n.season, n.round, h.kind, h.driver_id, h.constructor_id, h.title, h.url, h.site, h.source,
  h.seen_utc, h.extract_version, h.model
FROM first_copy h
LEFT JOIN next_race n ON n.url <=> h.url AND n.title = h.title;
